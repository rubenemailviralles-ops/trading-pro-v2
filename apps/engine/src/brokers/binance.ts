import { AppError, UncertainError, request, toStep, type Fetch } from "../http";
import { hmacHex } from "./sign";
import type { Broker, LegFillResult, LegRequest, OpenFill, OpenRequest, Ref, TradeStatus } from "./broker";

interface Rules { tick: number; step: number; minQty: number; minNotional: number }
interface Algo { algoId: number | string; actualPrice?: string }

/**
 * Binance USD-M futures, one-way mode. Since December 2025 conditional orders go through the algo
 * order endpoints, not /fapi/v1/order. Binance has no bracket order, so the stop is sent straight
 * after the entry; if it is refused, the entry is closed at once rather than left unprotected.
 */
export class BinanceBroker implements Broker {
  private rules = new Map<string, Rules>();
  private base: string;
  constructor(private c: { env: "practice" | "live"; keyId: string; secret: string }, private f: Fetch = fetch, urls = { live: "https://fapi.binance.com", demo: "https://demo-fapi.binance.com" }) {
    this.base = c.env === "live" ? urls.live : urls.demo;
  }
  /** Phone clocks drift, and Binance refuses a request stamped more than a second ahead. */
  private skew = 0;
  private async signed<T>(method: string, path: string, params: Record<string, string> = {}, again = true): Promise<T> {
    const q = new URLSearchParams({ ...params, recvWindow: "5000", timestamp: String(Math.round(Date.now() + this.skew)) }).toString();
    try { return await request<T>("Binance", `${this.base}${path}?${q}&signature=${await hmacHex(this.c.secret, q)}`, { method, headers: { "X-MBX-APIKEY": this.c.keyId } }, this.f); }
    catch (e) {
      // Refused before Binance looked at it, so sending it again can't repeat an order.
      if (Number((e as { code?: number }).code) !== -1021 || !again) throw e;
      const sent = Date.now(), t = await request<{ serverTime: number }>("Binance", `${this.base}/fapi/v1/time`, {}, this.f);
      this.skew = t.serverTime - (sent + Date.now()) / 2;
      return this.signed(method, path, params, false);
    }
  }
  private async rule(symbol: string): Promise<Rules> {
    let r = this.rules.get(symbol);
    if (!r) {
      const x = await request<{ symbols: { symbol: string; filters: Record<string, string>[] }[] }>("Binance", `${this.base}/fapi/v1/exchangeInfo`, {}, this.f);
      const s = x.symbols.find((y) => y.symbol === symbol);
      if (!s) throw new AppError(`Binance futures has no symbol ${symbol}`);
      const get = (t: string) => s.filters.find((y) => y.filterType === t) ?? {};
      const lot = get("MARKET_LOT_SIZE").stepSize && Number(get("MARKET_LOT_SIZE").stepSize) > 0 ? get("MARKET_LOT_SIZE") : get("LOT_SIZE");
      r = { tick: Number(get("PRICE_FILTER").tickSize), step: Number(lot.stepSize), minQty: Number(lot.minQty), minNotional: Number(get("MIN_NOTIONAL").notional ?? 0) };
      this.rules.set(symbol, r);
    }
    return r;
  }
  private async held(symbol: string): Promise<number> {
    const p = await this.signed<{ positionAmt: string }[]>("GET", "/fapi/v3/positionRisk", { symbol });
    return p.reduce((a, x) => a + Number(x.positionAmt), 0);
  }
  async account() {
    const a = await this.signed<{ totalMarginBalance: string; totalWalletBalance?: string }>("GET", "/fapi/v3/account");
    return { equity: Number(a.totalMarginBalance), currency: "USDT", ...(a.totalWalletBalance && { balance: Number(a.totalWalletBalance) }) };
  }
  async fee(symbol: string) {
    try { const r = Number((await this.signed<{ takerCommissionRate: string }>("GET", "/fapi/v1/commissionRate", { symbol })).takerCommissionRate); return r >= 0 && r < 0.01 ? r * 10_000 : null; } catch { return null; }
  }
  async size(symbol: string, riskMoney: number, stopDistance: number, price: number) {
    const r = await this.rule(symbol), q = Number(toStep(riskMoney / stopDistance, r.step, "floor"));
    return q >= r.minQty && q * price >= r.minNotional ? q : 0;
  }
  private async protect(symbol: string, side: string, qty: string, type: string, trigger: number, id: string): Promise<string> {
    const { tick } = await this.rule(symbol);
    // Quantity with reduceOnly, not closePosition: Binance allows only one closePosition stop, which
    // would force a cancel-then-replace gap every time the stop trails.
    const a = await this.signed<Algo>("POST", "/fapi/v1/algoOrder", {
      algoType: "CONDITIONAL", symbol, side, type, quantity: qty, reduceOnly: "true", triggerPrice: toStep(trigger, tick), workingType: "CONTRACT_PRICE", clientAlgoId: id,
    });
    return String(a.algoId);
  }
  private market(symbol: string, side: string, qty: string, extra: Record<string, string>) {
    return this.signed<{ avgPrice: string; executedQty: string; status: string }>("POST", "/fapi/v1/order", { symbol, side, type: "MARKET", quantity: qty, newOrderRespType: "RESULT", ...extra });
  }
  private async attach(req: OpenRequest, price: number, qty: number): Promise<OpenFill> {
    const { step } = await this.rule(req.symbol), q = toStep(qty, step), out = req.side === "long" ? "SELL" : "BUY";
    const ref: Ref = { symbol: req.symbol, side: req.side, qty: q, at: String(Date.now()), n: "0", cid: req.clientId };
    try {
      ref.stopId = await this.protect(req.symbol, out, q, "STOP_MARKET", req.stop, `${req.clientId}-s0`);
      if (req.target !== null) ref.targetId = await this.protect(req.symbol, out, q, "TAKE_PROFIT_MARKET", req.target, `${req.clientId}-t`);
    } catch (e) {
      try { await this.market(req.symbol, out, q, { reduceOnly: "true" }); if (ref.stopId) await this.cancel(ref.stopId); }
      catch { throw new AppError(`URGENT: Binance refused the stop and the position could not be closed. Close ${req.symbol} by hand now. (${(e as Error).message})`); }
      throw new AppError(`Binance refused the protective orders, so the entry was closed straight away. ${(e as Error).message}`);
    }
    return { ref, price, qty };
  }
  async open(req: OpenRequest): Promise<OpenFill> {
    const { dualSidePosition } = await this.signed<{ dualSidePosition: boolean }>("GET", "/fapi/v1/positionSide/dual");
    if (dualSidePosition) throw new AppError("This Binance account is in hedge mode. Switch it to one-way mode in the futures preferences");
    if (await this.held(req.symbol)) throw new AppError(`The account already holds a ${req.symbol} position. Close it first so the two don't get mixed up`);
    const { step } = await this.rule(req.symbol);
    const o = await this.market(req.symbol, req.side === "long" ? "BUY" : "SELL", toStep(req.qty, step), { newClientOrderId: req.clientId });
    if (!(Number(o.executedQty) > 0)) throw new UncertainError("Binance accepted the entry but has not confirmed a fill");
    return this.attach(req, Number(o.avgPrice), Number(o.executedQty));
  }
  async recover(req: OpenRequest) {
    let o: { avgPrice: string; executedQty: string };
    try { o = await this.signed("GET", "/fapi/v1/order", { symbol: req.symbol, origClientOrderId: req.clientId }); }
    catch (e) { if (Number((e as { code?: number }).code) === -2013) return null; throw e; }
    if (!(Number(o.executedQty) > 0) || !(await this.held(req.symbol))) return null;
    // The stop may or may not have been placed before the failure; clear and place again.
    await this.signed("DELETE", "/fapi/v1/algoOpenOrders", { symbol: req.symbol });
    return this.attach({ ...req, clientId: `${req.clientId.slice(0, 28)}r` }, Number(o.avgPrice), Number(o.executedQty));
  }
  private async cancel(id?: string) { if (id) await this.signed("DELETE", "/fapi/v1/algoOrder", { algoId: id }).catch(() => {}); }
  async moveStop(ref: Ref, stop: number) {
    const n = String(Number(ref.n) + 1);
    // New stop first, then cancel the old one: briefly double protected, never unprotected.
    const stopId = await this.protect(ref.symbol, ref.side === "long" ? "SELL" : "BUY", ref.qty, "STOP_MARKET", stop, `${ref.cid}-s${n}`);
    await this.cancel(ref.stopId);
    return { ...ref, stopId, n };
  }
  /** Replaces the resting stop and target so they cover a new quantity. New orders first, so nothing is ever unprotected. */
  private async resize(ref: Ref, qty: number, stop: number, target: number | null): Promise<Ref> {
    const { step } = await this.rule(ref.symbol), q = toStep(qty, step), out = ref.side === "long" ? "SELL" : "BUY", n = String(Number(ref.n) + 1);
    const next: Ref = { ...ref, qty: q, n, stopId: await this.protect(ref.symbol, out, q, "STOP_MARKET", stop, `${ref.cid}-s${n}`) };
    await this.cancel(ref.stopId);
    if (target !== null) {
      // The stop is what matters. If the target is refused, the old one stays: it can only reduce.
      try { next.targetId = await this.protect(ref.symbol, out, q, "TAKE_PROFIT_MARKET", target, `${ref.cid}-t${n}`); await this.cancel(ref.targetId); } catch { /* keep the old target */ }
    }
    return next;
  }
  async leg(ref: Ref, req: LegRequest): Promise<LegFillResult> {
    const r = await this.rule(ref.symbol), q = toStep(req.qty, r.step, "floor"), take = req.kind === "take", out = ref.side === "long" ? "SELL" : "BUY", side = take ? out : ref.side === "long" ? "BUY" : "SELL";
    if (!(Number(q) >= r.minQty)) return { ref, price: null, qty: 0 };
    const o = await this.market(ref.symbol, side, q, { newClientOrderId: req.clientId, ...(take && { reduceOnly: "true" }) }), done = Number(o.executedQty);
    if (!(done > 0)) throw new UncertainError("Binance accepted the order but has not confirmed a fill");
    try { return { ref: await this.resize(ref, take ? req.before - done : req.before + done, req.stop, req.target), price: Number(o.avgPrice), qty: done }; }
    catch (e) {
      // After a partial profit the old, larger stop still protects everything that is left.
      if (take) return { ref: { ...ref, qty: toStep(req.before - done, r.step) }, price: Number(o.avgPrice), qty: done };
      try { await this.market(ref.symbol, out, q, { reduceOnly: "true" }); }
      catch { throw new AppError(`URGENT: Binance added to ${ref.symbol} but refused the bigger stop and would not undo it. Check the position now. (${(e as Error).message})`); }
      throw new AppError(`Binance refused a stop for the added size, so the add was closed straight away. ${(e as Error).message}`);
    }
  }
  async recoverLeg(ref: Ref, req: LegRequest): Promise<LegFillResult | null> {
    let o: { avgPrice: string; executedQty: string };
    try { o = await this.signed("GET", "/fapi/v1/order", { symbol: ref.symbol, origClientOrderId: req.clientId }); }
    catch (e) { if (Number((e as { code?: number }).code) === -2013) return null; throw e; }
    if (!(Number(o.executedQty) > 0)) return null;
    return { ref: await this.resize(ref, Math.abs(await this.held(ref.symbol)), req.stop, req.target), price: Number(o.avgPrice), qty: Number(o.executedQty) };
  }
  async close(ref: Ref) {
    const { step } = await this.rule(ref.symbol), now = Math.abs(await this.held(ref.symbol));
    if (!now) { const s = await this.status(ref); if (!s.open) return { price: s.price }; }
    const o = await this.market(ref.symbol, ref.side === "long" ? "SELL" : "BUY", toStep(now, step), { reduceOnly: "true" });
    await this.cancel(ref.stopId); await this.cancel(ref.targetId);
    return { price: Number(o.avgPrice) };
  }
  async status(ref: Ref): Promise<TradeStatus> {
    if (await this.held(ref.symbol)) return { open: true };
    let price = 0;
    for (const id of [ref.stopId, ref.targetId]) {
      if (!id || price) continue;
      const a = await this.signed<Algo>("GET", "/fapi/v1/algoOrder", { algoId: id });
      price = Number(a.actualPrice) || 0;
    }
    if (!price) {
      const side = ref.side === "long" ? "SELL" : "BUY";
      const fills = (await this.signed<{ side: string; price: string; time: number }[]>("GET", "/fapi/v1/userTrades", { symbol: ref.symbol, startTime: ref.at })).filter((t) => t.side === side);
      if (!fills.length) throw new AppError(`${ref.symbol} is flat at Binance but no closing trade was found`);
      price = Number(fills[fills.length - 1].price);
    }
    await this.cancel(ref.stopId); await this.cancel(ref.targetId);
    return { open: false, price, time: Date.now() };
  }
}

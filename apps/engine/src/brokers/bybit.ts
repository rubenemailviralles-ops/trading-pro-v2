import { AppError, UncertainError, request, sleep, toStep, type Fetch } from "../http";
import type { Broker, LegFillResult, LegRequest, OpenFill, OpenRequest, OpenTrade, Ref, TradeStatus } from "./broker";
import { hmacHex } from "./sign";

interface Rules { tick: number; step: number; minQty: number; maxQty: number; minNotional: number }
interface Pos { symbol: string; side: "Buy" | "Sell" | ""; size: string; avgPrice: string; positionIdx: number; stopLoss: string; takeProfit: string; unrealisedPnl: string; createdTime: string }
interface Order { orderId: string; orderStatus: string; avgPrice: string; cumExecQty: string; rejectReason?: string }
interface Reply<T> { retCode: number; retMsg: string; result: T; time?: number }
export interface BybitUrls { live: string; demo: string }
export const BYBIT: BybitUrls = { live: "https://api.bybit.com", demo: "https://api-demo.bybit.com" };

/** Bybit answers 200 even when it refuses, with the reason in retCode. */
const WHY: Record<number, string> = {
  10003: "The API key is wrong, or it belongs to the other account type. Demo and real accounts have different keys",
  10004: "The secret key is wrong. Copy it again",
  10005: "This key isn't allowed to do that. Give it read and write access to contract orders and positions",
  10009: "Bybit doesn't offer this in your region",
  10010: "This key only works from another IP address. Remove the IP limit on the key, or make a new one",
  10024: "Bybit's compliance rules block this account from trading it",
  10028: "This needs a Unified Trading Account. Upgrade the account in Bybit first",
  33004: "This API key has expired. Make a new one at Bybit and connect again",
  110007: "Not enough free margin. Raise the leverage for this symbol in Bybit, or risk less per trade",
  110132: "Bybit doesn't offer this product in your region",
};
const DONE = ["Filled", "Cancelled", "Rejected", "PartiallyFilledCanceled", "Deactivated"];

/**
 * Bybit USDT perpetuals on a Unified Trading Account in one-way mode. The stop and target travel inside the
 * entry order and belong to the whole position, so Bybit resizes them itself when part is closed or added.
 */
export class BybitBroker implements Broker {
  private rules = new Map<string, Rules>();
  private base: string;
  /** Phone clocks drift, and Bybit refuses a request stamped more than a second ahead. */
  private skew = 0;
  constructor(private c: { env: "practice" | "live"; keyId: string; secret: string }, private f: Fetch = fetch, urls: BybitUrls = BYBIT, private pollMs = 300) {
    this.base = c.env === "live" ? urls.live : urls.demo;
  }
  private async call<T>(method: "GET" | "POST", path: string, params: Record<string, unknown> = {}, again = true): Promise<T> {
    const body = method === "POST" ? JSON.stringify(params) : new URLSearchParams(params as Record<string, string>).toString();
    const at = String(Math.round(Date.now() + this.skew)), window = "8000";
    const headers = { "X-BAPI-API-KEY": this.c.keyId, "X-BAPI-TIMESTAMP": at, "X-BAPI-RECV-WINDOW": window, "X-BAPI-SIGN": await hmacHex(this.c.secret, at + this.c.keyId + window + body), ...(method === "POST" && { "Content-Type": "application/json" }) };
    const r = await request<Reply<T>>("Bybit", `${this.base}${path}${method === "GET" && body ? `?${body}` : ""}`, { method, headers, ...(method === "POST" && { body }) }, this.f);
    if (r.retCode === 0) return r.result;
    // Refused before Bybit looked at it, so sending it again can't repeat an order.
    if (r.retCode === 10002 && again) { await this.setClock(); return this.call(method, path, params, false); }
    if (r.retCode === 10000 || r.retCode === 10016) throw new UncertainError(`Bybit: ${r.retMsg} (${r.retCode})`);
    throw Object.assign(new AppError(`Bybit: ${WHY[r.retCode] ?? `${r.retMsg} (${r.retCode})`}`, 502), { code: r.retCode });
  }
  private async setClock(): Promise<void> {
    const sent = Date.now(), r = await request<Reply<{ timeNano: string }>>("Bybit", `${this.base}/v5/market/time`, {}, this.f), back = Date.now();
    this.skew = Number(r.time ?? Number(r.result.timeNano) / 1e6) - (sent + back) / 2;
  }
  private async rule(symbol: string): Promise<Rules> {
    let r = this.rules.get(symbol);
    if (!r) {
      const x = await this.call<{ list: { symbol: string; status: string; priceFilter: { tickSize: string }; lotSizeFilter: { qtyStep: string; minOrderQty: string; maxMktOrderQty?: string; minNotionalValue?: string } }[] }>("GET", "/v5/market/instruments-info", { category: "linear", symbol });
      const s = x.list.find((y) => y.symbol === symbol);
      if (!s || s.status !== "Trading") throw new AppError(`Bybit has no USDT perpetual called ${symbol}`);
      const l = s.lotSizeFilter;
      r = { tick: Number(s.priceFilter.tickSize), step: Number(l.qtyStep), minQty: Number(l.minOrderQty), maxQty: Number(l.maxMktOrderQty) || Infinity, minNotional: Number(l.minNotionalValue ?? 0) };
      this.rules.set(symbol, r);
    }
    return r;
  }
  /** Run once when a key is added. Catches keys that can't trade, and keys that can do more than they should. */
  async checkKey(): Promise<{ note: string }> {
    const k = await this.call<{ readOnly: number; permissions: Record<string, string[]>; deadlineDay?: number; ips?: string[] }>("GET", "/v5/user/query-api");
    if (k.permissions.Wallet?.includes("Withdraw")) throw new AppError("This key can withdraw money. Make a new one at Bybit without withdrawal permission");
    // Bybit lists contract trading under one name or the other, depending on the account.
    if (Number(k.readOnly) === 1 || !(k.permissions.ContractTrade?.length || k.permissions.Derivatives?.length)) throw new AppError("This key can't trade. Make one with read and write access to contract orders and positions");
    return { note: Number(k.deadlineDay) > 0 ? `Bybit ends this key in ${k.deadlineDay} days. Make a new one before then` : "" };
  }
  async account() {
    const a = await this.call<{ list: { coin: { coin: string; equity: string; walletBalance: string }[] }[] }>("GET", "/v5/account/wallet-balance", { accountType: "UNIFIED" });
    const u = a.list[0]?.coin.find((x) => x.coin === "USDT");
    // Other coins on the account are left out: their value moves by itself, and risk is worked out in USDT.
    return { equity: Number(u?.equity ?? 0), balance: Number(u?.walletBalance ?? 0), currency: "USDT" };
  }
  /** Bybit's own rate for this account. Demo accounts don't offer it. */
  async fee(symbol: string) {
    try { const r = Number((await this.call<{ list: { takerFeeRate: string }[] }>("GET", "/v5/account/fee-rate", { category: "linear", symbol })).list[0]?.takerFeeRate); return r >= 0 && r < 0.01 ? r * 10_000 : null; } catch { return null; }
  }
  async size(symbol: string, riskMoney: number, stopDistance: number, price: number) {
    const r = await this.rule(symbol), q = Number(toStep(Math.min(riskMoney / stopDistance, r.maxQty), r.step, "floor"));
    return q >= r.minQty && q * price >= r.minNotional ? q : 0;
  }
  private async held(symbol: string): Promise<Pos | null> {
    const p = (await this.call<{ list: Pos[] }>("GET", "/v5/position/list", { category: "linear", symbol })).list;
    if (p.some((x) => x.positionIdx !== 0)) throw new AppError(`${symbol} is in hedge mode at Bybit. Switch it to one-way mode in Bybit's trading preferences`);
    return p.find((x) => Number(x.size) > 0) ?? null;
  }
  /** Bybit's reply to an order only says it was received, so the fill is always looked up. */
  private async find(symbol: string, id: string): Promise<Order | null> {
    for (const path of ["/v5/order/realtime", "/v5/order/history"]) {
      const o = (await this.call<{ list: Order[] }>("GET", path, { category: "linear", symbol, orderLinkId: id })).list[0];
      if (o) return o;
    }
    return null;
  }
  private async settle(symbol: string, id: string): Promise<{ price: number; qty: number }> {
    let o: Order | null = null;
    for (let i = 0; i < 20; i++) {
      o = await this.find(symbol, id).catch((e: Error) => { if (e instanceof UncertainError) return null; throw e; });
      if (o && DONE.includes(o.orderStatus)) break;
      await sleep(this.pollMs);
    }
    if (!o || !DONE.includes(o.orderStatus)) throw new UncertainError("Bybit accepted the order but has not confirmed a fill");
    if (!(Number(o.cumExecQty) > 0)) throw new AppError(`Bybit didn't fill the order${o.rejectReason && o.rejectReason !== "EC_NoError" ? ` (${o.rejectReason.replace(/^EC_/, "")})` : ""}`);
    return { price: Number(o.avgPrice), qty: Number(o.cumExecQty) };
  }
  private async market(symbol: string, side: "Buy" | "Sell", qty: string, id: string, extra: Record<string, unknown> = {}) {
    await this.call("POST", "/v5/order/create", { category: "linear", symbol, side, orderType: "Market", qty, positionIdx: 0, orderLinkId: id, ...extra });
    return this.settle(symbol, id);
  }
  private async exits(symbol: string, stop: number, target?: number | null): Promise<void> {
    const { tick } = await this.rule(symbol);
    try { await this.call("POST", "/v5/position/trading-stop", { category: "linear", symbol, tpslMode: "Full", positionIdx: 0, stopLoss: toStep(stop, tick), ...(target != null && { takeProfit: toStep(target, tick) }) }); }
    catch (e) { if ((e as { code?: number }).code !== 34040) throw e; /* Already at that price. */ }
  }
  private async flatten(ref: Ref, qty: string, id: string) { return this.market(ref.symbol, ref.side === "long" ? "Sell" : "Buy", qty, id, { reduceOnly: true }); }
  /** Trusts nothing: the position must show a stop, or it gets one now, or it is closed. */
  private async protectedFill(req: OpenRequest, f: { price: number; qty: number }): Promise<OpenFill> {
    const ref: Ref = { id: req.symbol, symbol: req.symbol, side: req.side, at: String(Math.round(Date.now() + this.skew)), cid: req.clientId };
    const p = await this.held(req.symbol).catch(() => null);
    if (!p || !(Number(p.stopLoss) > 0)) {
      try { await this.exits(req.symbol, req.stop, req.target); }
      catch (e) {
        // A very tight stop can be hit before this check. Then there is nothing left to protect.
        if (!(await this.held(req.symbol))) return { ref, ...f };
        const { step } = await this.rule(req.symbol);
        try { await this.flatten(ref, toStep(f.qty, step), `${req.clientId}-x`); }
        catch { throw new AppError(`URGENT: Bybit refused the stop and the position could not be closed. Close ${req.symbol} by hand now. (${(e as Error).message})`); }
        throw new AppError(`Bybit refused the stop, so the entry was closed straight away. ${(e as Error).message}`);
      }
    }
    return { ref, ...f };
  }
  async open(req: OpenRequest): Promise<OpenFill> {
    if (await this.held(req.symbol)) throw new AppError(`The account already holds a ${req.symbol} position. Close it first so the two don't get mixed up`);
    const r = await this.rule(req.symbol);
    const f = await this.market(req.symbol, req.side === "long" ? "Buy" : "Sell", toStep(req.qty, r.step), req.clientId, { tpslMode: "Full", stopLoss: toStep(req.stop, r.tick), ...(req.target !== null && { takeProfit: toStep(req.target, r.tick) }) });
    return this.protectedFill(req, f);
  }
  async recover(req: OpenRequest) {
    const o = await this.find(req.symbol, req.clientId);
    if (!o || !(Number(o.cumExecQty) > 0) || !(await this.held(req.symbol))) return null;
    return this.protectedFill(req, { price: Number(o.avgPrice), qty: Number(o.cumExecQty) });
  }
  async moveStop(ref: Ref, stop: number) { await this.exits(ref.symbol, stop); return ref; }
  async leg(ref: Ref, req: LegRequest): Promise<LegFillResult> {
    const r = await this.rule(ref.symbol), take = req.kind === "take", q = toStep(Math.min(req.qty, r.maxQty), r.step, "floor"), buy = (ref.side === "long") !== take;
    if (!(Number(q) >= r.minQty)) return { ref, price: null, qty: 0 };
    const f = await this.market(ref.symbol, buy ? "Buy" : "Sell", q, req.clientId, take ? { reduceOnly: true } : {});
    try { await this.exits(ref.symbol, req.stop, req.target); }
    catch (e) {
      // The position's earlier stop covers whatever is left, so after a partial profit nothing is exposed.
      if (take) return { ref, ...f };
      try { await this.flatten(ref, toStep(f.qty, r.step), `${req.clientId}-x`); }
      catch { throw new AppError(`URGENT: Bybit added to ${ref.symbol} but refused the new stop and would not undo it. Check the position now. (${(e as Error).message})`); }
      throw new AppError(`Bybit refused a stop for the added size, so the add was closed straight away. ${(e as Error).message}`);
    }
    return { ref, ...f };
  }
  async recoverLeg(ref: Ref, req: LegRequest): Promise<LegFillResult | null> {
    const o = await this.find(ref.symbol, req.clientId);
    if (!o || !(Number(o.cumExecQty) > 0)) return null;
    if (await this.held(ref.symbol)) await this.exits(ref.symbol, req.stop, req.target);
    return { ref, price: Number(o.avgPrice), qty: Number(o.cumExecQty) };
  }
  async close(ref: Ref) {
    const p = await this.held(ref.symbol);
    if (!p) { const s = await this.status(ref); if (!s.open) return { price: s.price }; throw new AppError(`${ref.symbol} changed while closing. Try again`); }
    const { step, maxQty } = await this.rule(ref.symbol), side = p.side === "Buy" ? "Sell" : "Buy";
    let left = Number(p.size), sum = 0, done = 0;
    for (let i = 0; left > step / 2 && i < 10; i++) {
      const f = await this.market(ref.symbol, side, toStep(Math.min(left, maxQty), step), `tpc-${Date.now().toString(36)}-${i}`, { reduceOnly: true });
      sum += f.price * f.qty; done += f.qty; left -= f.qty;
    }
    if (left > step / 2) throw new AppError(`Bybit closed only part of ${ref.symbol}. Check the position now`);
    return { price: sum / done };
  }
  async status(ref: Ref): Promise<TradeStatus> {
    const p = await this.held(ref.symbol);
    if (p && (!ref.side || (p.side === "Buy") === (ref.side === "long"))) return { open: true };
    const rows = (await this.call<{ list: { avgExitPrice: string; createdTime: string; updatedTime: string }[] }>("GET", "/v5/position/closed-pnl", { category: "linear", symbol: ref.symbol, limit: "50" })).list
      .filter((x) => Number(x.updatedTime) >= Number(ref.at ?? 0) - 5000).sort((a, b) => Number(b.updatedTime) - Number(a.updatedTime));
    // The record can arrive a moment after the position is gone, so this is asked again on the next look.
    if (!rows.length) throw new AppError(`${ref.symbol} is flat at Bybit but the closing price hasn't arrived yet`);
    return { open: false, price: Number(rows[0].avgExitPrice), time: Number(rows[0].updatedTime) };
  }
  async openTrades(): Promise<OpenTrade[]> {
    const { list } = await this.call<{ list: Pos[] }>("GET", "/v5/position/list", { category: "linear", settleCoin: "USDT", limit: "200" });
    return list.filter((p) => Number(p.size) > 0).map((p) => ({ id: p.symbol, symbol: p.symbol, side: p.side === "Buy" ? "long" : "short", units: Number(p.size), price: Number(p.avgPrice), stop: Number(p.stopLoss) || null, target: Number(p.takeProfit) || null, pnl: Number(p.unrealisedPnl), label: "" }));
  }
}

import { OANDA_URL } from "../data/oanda-prices";
import { AppError, request, toStep, type Fetch } from "../http";
import type { Broker, LegFillResult, LegRequest, OpenTrade, OpenFill, OpenRequest, Ref, TradeStatus } from "./broker";

interface Instrument { displayPrecision: number; tradeUnitsPrecision: number; minimumTradeSize: string }
interface OTrade { id: string; price: string; initialUnits: string; currentUnits?: string; closingTransactionIDs?: string[]; state: string; averageClosePrice?: string; closeTime?: string }

/** OANDA v20. Stop and target are attached to the entry order itself, so there is no unprotected moment. */
export class OandaBroker implements Broker {
  private inst = new Map<string, Instrument>();
  constructor(private c: { env: "practice" | "live"; token: string; accountId: string }, private f: Fetch = fetch) {}
  private api<T>(method: string, path: string, body?: unknown): Promise<T> {
    return request<T>("OANDA", `${OANDA_URL[this.c.env]}/v3/accounts/${encodeURIComponent(this.c.accountId)}${path}`, {
      method, headers: { Authorization: `Bearer ${this.c.token}`, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    }, this.f);
  }
  private async instrument(symbol: string): Promise<Instrument> {
    let i = this.inst.get(symbol);
    if (!i) {
      const r = await this.api<{ instruments: Instrument[] }>("GET", `/instruments?instruments=${encodeURIComponent(symbol)}`);
      i = r.instruments[0];
      if (!i) throw new AppError(`This OANDA account can't trade ${symbol}`);
      this.inst.set(symbol, i);
    }
    return i;
  }
  async account() {
    const { account } = await this.api<{ account: { NAV: string; balance?: string; currency: string } }>("GET", "/summary");
    return { equity: Number(account.NAV), currency: account.currency, ...(account.balance && { balance: Number(account.balance) }) };
  }
  /** A gold trade on a rand account loses dollars, so the quote currency is converted to the account's. */
  async rate(symbol: string) {
    const r = await this.api<{ homeConversions: { currency: string; accountLoss: string }[] }>("GET", `/pricing?instruments=${encodeURIComponent(symbol)}&includeHomeConversions=true`);
    const quote = symbol.split("_")[1], rate = Number(r.homeConversions.find((h) => h.currency === quote)?.accountLoss);
    if (!(rate > 0)) throw new AppError(`OANDA gave no ${quote} conversion rate, so the size can't be calculated`);
    return rate;
  }
  async size(symbol: string, riskMoney: number, stopDistance: number) {
    const i = await this.instrument(symbol), q = Number(toStep(riskMoney / (stopDistance * (await this.rate(symbol))), 10 ** -i.tradeUnitsPrecision, "floor"));
    return q >= Number(i.minimumTradeSize) ? q : 0;
  }
  async open(req: OpenRequest): Promise<OpenFill> {
    const p = (await this.instrument(req.symbol)).displayPrecision;
    const r = await this.api<{
      orderFillTransaction?: { tradeOpened?: { tradeID: string; units: string; price: string } };
      orderCancelTransaction?: { reason: string }; orderRejectTransaction?: { rejectReason: string };
    }>("POST", "/orders", {
      order: {
        type: "MARKET", instrument: req.symbol, units: String(req.side === "long" ? req.qty : -req.qty), timeInForce: "FOK", positionFill: "OPEN_ONLY",
        stopLossOnFill: { price: req.stop.toFixed(p), timeInForce: "GTC" },
        ...(req.target !== null && { takeProfitOnFill: { price: req.target.toFixed(p), timeInForce: "GTC" } }),
        tradeClientExtensions: { id: req.clientId },
      },
    });
    const t = r.orderFillTransaction?.tradeOpened;
    if (!t) {
      const why = r.orderCancelTransaction?.reason ?? r.orderRejectTransaction?.rejectReason ?? "no trade was opened";
      throw new AppError(`OANDA did not open the trade: ${why.toLowerCase().replaceAll("_", " ")}`);
    }
    return { ref: { id: t.tradeID, symbol: req.symbol }, price: Number(t.price), qty: Math.abs(Number(t.units)) };
  }
  private async trade(spec: string): Promise<OTrade | null> {
    try { return (await this.api<{ trade: OTrade }>("GET", `/trades/${encodeURIComponent(spec)}`)).trade; }
    catch (e) { if ((e as { upstream?: number }).upstream === 404) return null; throw e; }
  }
  async recover(req: OpenRequest) {
    const t = await this.trade(`@${req.clientId}`);
    return t ? { ref: { id: t.id, symbol: req.symbol }, price: Number(t.price), qty: Math.abs(Number(t.initialUnits)) } : null;
  }
  async moveStop(ref: Ref, stop: number) {
    const p = (await this.instrument(ref.symbol)).displayPrecision;
    for (const t of await this.held(ref)) await this.api("PUT", `/trades/${t.id}/orders`, { stopLoss: { price: stop.toFixed(p), timeInForce: "GTC" } });
    return ref;
  }
  /** An added entry is a trade of its own at OANDA, so a reference can name several. */
  private async trades(ref: Ref): Promise<OTrade[]> {
    return Promise.all(ref.id.split(",").map(async (id) => { const t = await this.trade(id); if (!t) throw new AppError(`OANDA has no trade ${id}`); return t; }));
  }
  async openTrades(): Promise<OpenTrade[]> {
    const { trades } = await this.api<{ trades: { id: string; instrument: string; price: string; currentUnits: string; unrealizedPL?: string; stopLossOrder?: { price: string }; takeProfitOrder?: { price: string }; clientExtensions?: { id?: string } }[] }>("GET", "/openTrades");
    return trades.map((t) => ({ id: t.id, symbol: t.instrument, side: Number(t.currentUnits) > 0 ? "long" : "short", units: Math.abs(Number(t.currentUnits)), price: Number(t.price), stop: t.stopLossOrder ? Number(t.stopLossOrder.price) : null, target: t.takeProfitOrder ? Number(t.takeProfitOrder.price) : null, pnl: Number(t.unrealizedPL ?? 0), label: t.clientExtensions?.id ?? "" }));
  }
  private async held(ref: Ref) { return (await this.trades(ref)).filter((t) => t.state !== "CLOSED"); }
  private units = (t: OTrade) => Math.abs(Number(t.currentUnits ?? t.initialUnits));
  async leg(ref: Ref, req: LegRequest): Promise<LegFillResult> {
    const i = await this.instrument(ref.symbol), step = 10 ** -i.tradeUnitsPrecision, q = Number(toStep(req.qty, step, "floor"));
    if (!(q >= Number(i.minimumTradeSize))) return { ref, price: null, qty: 0 };
    if (req.kind === "add") {
      const f = await this.open({ symbol: ref.symbol, side: req.side, qty: q, stop: req.stop, target: req.target, clientId: req.clientId });
      return { ref: { ...ref, id: `${ref.id},${f.ref.id}` }, price: f.price, qty: f.qty };
    }
    let left = q, paid = 0;
    for (const t of await this.held(ref)) {
      if (left <= step / 2) break;
      const n = Math.min(left, this.units(t));
      const r = await this.api<{ orderFillTransaction?: { price: string } }>("PUT", `/trades/${t.id}/close`, { units: toStep(n, step) });
      if (!r.orderFillTransaction) throw new AppError("OANDA did not close part of the trade. The market may be closed");
      paid += n * Number(r.orderFillTransaction.price); left -= n;
    }
    return { ref, price: q > left ? paid / (q - left) : null, qty: q - left };
  }
  async recoverLeg(ref: Ref, req: LegRequest): Promise<LegFillResult | null> {
    if (req.kind === "add") { const t = await this.trade(`@${req.clientId}`); return t && { ref: { ...ref, id: `${ref.id},${t.id}` }, price: Number(t.price), qty: Math.abs(Number(t.initialUnits)) }; }
    const gone = req.before - (await this.held(ref)).reduce((a, t) => a + this.units(t), 0);
    return gone > req.before * 1e-6 ? { ref, price: null, qty: gone } : null;
  }
  async close(ref: Ref) {
    let paid = 0, n = 0;
    for (const t of await this.held(ref)) {
      const r = await this.api<{ orderFillTransaction?: { price: string } }>("PUT", `/trades/${t.id}/close`, { units: "ALL" });
      if (!r.orderFillTransaction) throw new AppError("OANDA did not close the trade. The market may be closed");
      paid += this.units(t) * Number(r.orderFillTransaction.price); n += this.units(t);
    }
    if (!n) { const s = await this.status(ref); if (!s.open) return { price: s.price }; throw new AppError("OANDA did not close the trade"); }
    return { price: paid / n };
  }
  async status(ref: Ref): Promise<TradeStatus> {
    const all = await this.trades(ref);
    if (all.some((t) => t.state !== "CLOSED")) return { open: true };
    const last = all.reduce((a, t) => ((Date.parse(t.closeTime ?? "") || 0) >= (Date.parse(a.closeTime ?? "") || 0) ? t : a));
    let price = Number(last.averageClosePrice);
    // After a partial profit the average mixes several exits; the result needs the final one.
    const final = (last.closingTransactionIDs?.length ?? 0) > 1 ? last.closingTransactionIDs!.at(-1) : null;
    if (final) price = Number((await this.api<{ transaction: { price?: string } }>("GET", `/transactions/${final}`)).transaction.price) || price;
    return { open: false, price, time: Date.parse(last.closeTime ?? "") || Date.now() };
  }
}

import { OANDA_URL } from "../data/feeds";
import { AppError, request, toStep, type Fetch } from "../http";
import type { Broker, OpenFill, OpenRequest, Ref, TradeStatus } from "./broker";

interface Instrument { displayPrecision: number; tradeUnitsPrecision: number; minimumTradeSize: string }
interface OTrade { id: string; price: string; initialUnits: string; state: string; averageClosePrice?: string; closeTime?: string }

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
    const { account } = await this.api<{ account: { NAV: string; currency: string } }>("GET", "/summary");
    return { equity: Number(account.NAV), currency: account.currency };
  }
  async size(symbol: string, riskMoney: number, stopDistance: number) {
    const i = await this.instrument(symbol);
    // A gold trade on a rand account loses dollars, so convert the quote currency to the account's.
    const r = await this.api<{ homeConversions: { currency: string; accountLoss: string }[] }>("GET", `/pricing?instruments=${encodeURIComponent(symbol)}&includeHomeConversions=true`);
    const quote = symbol.split("_")[1], rate = Number(r.homeConversions.find((h) => h.currency === quote)?.accountLoss);
    if (!(rate > 0)) throw new AppError(`OANDA gave no ${quote} conversion rate, so the size can't be calculated`);
    const q = Number(toStep(riskMoney / (stopDistance * rate), 10 ** -i.tradeUnitsPrecision, "floor"));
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
    await this.api("PUT", `/trades/${ref.id}/orders`, { stopLoss: { price: stop.toFixed(p), timeInForce: "GTC" } });
    return ref;
  }
  async close(ref: Ref) {
    const r = await this.api<{ orderFillTransaction?: { price: string } }>("PUT", `/trades/${ref.id}/close`, { units: "ALL" });
    if (!r.orderFillTransaction) throw new AppError("OANDA did not close the trade. The market may be closed");
    return { price: Number(r.orderFillTransaction.price) };
  }
  async status(ref: Ref): Promise<TradeStatus> {
    const t = await this.trade(ref.id);
    if (!t) throw new AppError(`OANDA has no trade ${ref.id}`);
    return t.state === "CLOSED" ? { open: false, price: Number(t.averageClosePrice), time: Date.parse(t.closeTime ?? "") || Date.now() } : { open: true };
  }
}

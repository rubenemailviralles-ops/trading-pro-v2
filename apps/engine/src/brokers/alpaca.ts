import { AppError, UncertainError, request, sleep, type Fetch } from "../http";
import type { Broker, OpenFill, OpenRequest, Ref, TradeStatus } from "./broker";

interface Order { id: string; status: string; type: string; qty: string; filled_qty: string; filled_avg_price: string | null; filled_at: string | null; legs?: Order[] | null; replaced_by?: string | null }
const DEAD = ["canceled", "expired", "rejected", "replaced", "done_for_day"];

/** Alpaca US equities. Entry, stop and target go in as one bracket (or OTO when there is no target). */
export class AlpacaBroker implements Broker {
  // Alpaca reserves the shares held by the resting stop, so changing size would mean cancelling it first and being unprotected.
  leg = null;
  recoverLeg = null;
  private base: string;
  constructor(private c: { env: "practice" | "live"; keyId: string; secret: string }, private f: Fetch = fetch, private pollMs = 500) {
    this.base = c.env === "live" ? "https://api.alpaca.markets" : "https://paper-api.alpaca.markets";
  }
  private api<T>(method: string, path: string, body?: unknown): Promise<T> {
    return request<T>("Alpaca", `${this.base}/v2${path}`, {
      method, headers: { "APCA-API-KEY-ID": this.c.keyId, "APCA-API-SECRET-KEY": this.c.secret, "Content-Type": "application/json" }, body: body ? JSON.stringify(body) : undefined,
    }, this.f);
  }
  private price = (x: number) => x.toFixed(x >= 1 ? 2 : 4);
  private async position(symbol: string): Promise<{ qty: string } | null> {
    try { return await this.api("GET", `/positions/${encodeURIComponent(symbol)}`); }
    catch (e) { if ((e as { upstream?: number }).upstream === 404) return null; throw e; }
  }
  async account() {
    const a = await this.api<{ equity: string; currency: string }>("GET", "/account");
    return { equity: Number(a.equity), currency: a.currency };
  }
  /** Bracket orders need whole shares. */
  async size(_s: string, riskMoney: number, stopDistance: number) { return Math.floor(riskMoney / stopDistance); }

  private async settle(id: string): Promise<Order> {
    for (let i = 0; ; i++) {
      const o = await this.api<Order>("GET", `/orders/${id}?nested=true`);
      if (o.status === "filled" || DEAD.includes(o.status) || i >= 30) return o;
      await sleep(this.pollMs);
    }
  }
  private fill(o: Order, symbol: string): OpenFill {
    const stop = o.legs?.find((l) => l.type.startsWith("stop")), target = o.legs?.find((l) => l.type === "limit");
    if (!stop) throw new AppError("Alpaca filled the entry but returned no stop order. Check the account now");
    return { ref: { id: o.id, symbol, stopId: stop.id, ...(target && { targetId: target.id }) }, price: Number(o.filled_avg_price), qty: Number(o.filled_qty) };
  }
  async open(req: OpenRequest): Promise<OpenFill> {
    const clock = await this.api<{ is_open: boolean }>("GET", "/clock");
    if (!clock.is_open) throw new AppError("The US market is closed, so the entry was not sent");
    if (await this.position(req.symbol)) throw new AppError(`The account already holds ${req.symbol}. Close it first so the two don't get mixed up`);
    const o = await this.api<Order>("POST", "/orders", {
      symbol: req.symbol, qty: String(req.qty), side: req.side === "long" ? "buy" : "sell", type: "market", time_in_force: "gtc", client_order_id: req.clientId,
      order_class: req.target === null ? "oto" : "bracket", stop_loss: { stop_price: this.price(req.stop) },
      ...(req.target !== null && { take_profit: { limit_price: this.price(req.target) } }),
    });
    const done = await this.settle(o.id);
    if (done.status === "filled") return this.fill(done, req.symbol);
    if (Number(done.filled_qty) > 0 || !DEAD.includes(done.status)) {
      await this.api("DELETE", `/orders/${o.id}`).catch(() => {});
      throw new UncertainError("Alpaca has not confirmed the entry yet");
    }
    throw new AppError(`Alpaca ${done.status} the entry order`);
  }
  async recover(req: OpenRequest) {
    try {
      const o = await this.api<Order>("GET", `/orders:by_client_order_id?client_order_id=${encodeURIComponent(req.clientId)}`);
      const full = await this.settle(o.id);
      return Number(full.filled_qty) > 0 ? this.fill(full, req.symbol) : null;
    } catch (e) { if ((e as { upstream?: number }).upstream === 404) return null; throw e; }
  }
  async moveStop(ref: Ref, stop: number) {
    const o = await this.api<Order>("PATCH", `/orders/${ref.stopId}`, { stop_price: this.price(stop) });
    return { ...ref, stopId: o.id };
  }
  async close(ref: Ref) {
    // Shares are reserved by the resting exits, so those go first.
    const legs = [ref.stopId, ref.targetId].filter(Boolean);
    for (const id of legs) await this.api("DELETE", `/orders/${id}`).catch(() => {});
    for (const id of legs) await this.settle(id);
    const s = await this.status(ref);
    if (!s.open) return { price: s.price };
    const o = await this.api<Order>("DELETE", `/positions/${encodeURIComponent(ref.symbol)}`);
    const done = await this.settle(o.id);
    if (done.status !== "filled") throw new AppError("Alpaca has not closed the position and its stop is cancelled. Close it at Alpaca now");
    return { price: Number(done.filled_avg_price) };
  }
  async status(ref: Ref): Promise<TradeStatus> {
    if (await this.position(ref.symbol)) return { open: true };
    for (const id of [ref.stopId, ref.targetId]) {
      if (!id) continue;
      const o = await this.api<Order>("GET", `/orders/${id}`);
      if (o.status === "filled") return { open: false, price: Number(o.filled_avg_price), time: Date.parse(o.filled_at ?? "") || Date.now() };
    }
    const recent = await this.api<Order[]>("GET", `/orders?status=closed&symbols=${encodeURIComponent(ref.symbol)}&limit=20&direction=desc`);
    const last = recent.find((o) => o.status === "filled" && o.id !== ref.id);
    if (!last) throw new AppError(`${ref.symbol} is flat at Alpaca but no closing order was found`);
    return { open: false, price: Number(last.filled_avg_price), time: Date.parse(last.filled_at ?? "") || Date.now() };
  }
}

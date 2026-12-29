/** Prices and orders for one cTrader account. */
import { tfToMs, type Bar, type Timeframe } from "@tp/core";
import { AppError, UncertainError, sleep } from "../http";
import type { Broker, LegFillResult, LegRequest, OpenTrade, OpenFill, OpenRequest, Ref, TradeStatus } from "./broker";
import { T, codeOf, type CtraderEnv, type CtraderHub, type Payload, type Quote } from "./ctrader-link";

const SCALE = 100_000, WEEK = 7 * 86_400_000;
interface Light { id: number; name: string; key: string; label: string; base: number; quote: number }
interface Spec extends Light { digits: number; min: number; max: number; step: number }
/** cTrader names can hold spaces and slashes. The app's own symbol names can't. */
export const cleanName = (s: string) => s.trim().replace(/[^A-Za-z0-9._-]+/g, "_").slice(0, 30);
/** Enums arrive as numbers or as names, depending on the server's JSON writer. */
const is = (v: unknown, n: number, name: string) => v === n || v === name || v === String(n);
const PERIOD: Partial<Record<Timeframe, number>> = { "1m": 1, "5m": 5, "15m": 7, "30m": 8, "1h": 9 };

export class CtraderAccount implements Broker {
  private lights: Promise<Light[]> | null = null;
  private specs = new Map<string, Promise<Spec>>();
  private money: { asset: number; currency: string; netted: boolean } | null = null;
  private watching = new Set<number>();
  constructor(private hub: CtraderHub, private c: { env: CtraderEnv; accountId: number; grantId: string }) {}
  private token = () => this.hub.token(this.c.grantId);
  private call(type: number, p: Payload = {}, o?: { until?: (type: number, p: Payload) => boolean; history?: boolean }) { return this.hub.line(this.c.env).call(this.c.accountId, this.token, type, p, o); }

  // ---------- Markets
  private all(): Promise<Light[]> {
    return (this.lights ??= this.call(T.SYMBOLS).then((r) => ((r.symbol ?? []) as Payload[]).filter((s) => s.enabled !== false && s.symbolName).map((s) => ({ id: Number(s.symbolId), name: String(s.symbolName), key: cleanName(String(s.symbolName)), label: String(s.description ?? s.symbolName), base: Number(s.baseAssetId), quote: Number(s.quoteAssetId) })), (e: unknown) => { this.lights = null; throw e; }));
  }
  async symbols(): Promise<{ id: string; label: string }[]> {
    const first = ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "GBPJPY", "EURJPY", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD", "EURGBP", "XAGUSD", "BTCUSD", "ETHUSD"], rank = (k: string) => { const i = first.indexOf(k.toUpperCase()); return i < 0 ? 99 : i; }, seen = new Set<string>();
    return (await this.all()).filter((s) => !seen.has(s.key) && seen.add(s.key)).sort((a, b) => rank(a.key) - rank(b.key)).map((s) => ({ id: s.key, label: s.label }));
  }
  private spec(symbol: string): Promise<Spec> {
    const k = symbol.toUpperCase();
    let p = this.specs.get(k);
    if (!p) {
      p = this.all().then(async (all) => {
        const l = all.find((x) => x.key === symbol) ?? all.find((x) => x.key.toUpperCase() === k);
        if (!l) throw new AppError(`This cTrader account has no market called ${symbol}`);
        const s = ((await this.call(T.SYMBOL_BY_ID, { symbolId: [l.id] })).symbol as Payload[] | undefined)?.[0];
        if (!s) throw new AppError(`cTrader sent no details for ${symbol}`);
        const step = Number(s.stepVolume) || Number(s.minVolume) || 100;
        return { ...l, digits: Number(s.digits), min: Number(s.minVolume) || step, max: Number(s.maxVolume) || Infinity, step };
      }).catch((e: unknown) => { this.specs.delete(k); throw e; });
      this.specs.set(k, p);
    }
    return p;
  }
  private quote(id: number): Promise<Quote> { return this.hub.line(this.c.env).quote(this.c.accountId, this.token, id); }

  // ---------- Prices
  /** Splits a request that is too long for cTrader until every piece is complete. */
  private async trendbars(id: number, period: number, digits: number, from: number, to: number): Promise<Bar[]> {
    if (to <= from) return [];
    const halves = async () => { const mid = from + Math.ceil((to - from) / 120_000) * 60_000; if (mid >= to) return null; return [...(await this.trendbars(id, period, digits, from, mid)), ...(await this.trendbars(id, period, digits, mid, to))]; };
    let r: Payload;
    try { r = await this.call(T.TRENDBARS, { fromTimestamp: from, toTimestamp: to - 1, period, symbolId: id }, { history: true }); }
    catch (e) { const h = codeOf(e) === "INCORRECT_BOUNDARIES" ? await halves() : null; if (h) return h; throw e; }
    if (r.hasMore) { const h = await halves(); if (h) return h; }
    const px = (x: number) => Number((x / SCALE).toFixed(digits));
    return ((r.trendbar ?? []) as Payload[]).map((b) => { const l = Number(b.low), up = (d: unknown) => px(l + Number(d ?? 0)); return { t: Number(b.utcTimestampInMinutes) * 60_000, o: up(b.deltaOpen), h: up(b.deltaHigh), l: px(l), c: up(b.deltaClose), v: Number(b.volume ?? 0) }; }).filter((b) => b.t >= from && b.t < to).sort((a, b) => a.t - b.t);
  }
  /** cTrader starts its 4-hour and daily bars at the broker's own hour, so those are built here from hours, on UTC like every other source. */
  async bars(symbol: string, tf: Timeframe, from: number, to: number): Promise<Bar[]> {
    const s = await this.spec(symbol), p = PERIOD[tf], span = p && p < 6 ? 14 * 86_400_000 : 180 * 86_400_000, out: Bar[] = [];
    const start = p ? from : Math.floor(from / tfToMs(tf)) * tfToMs(tf);
    for (let at = start; at < to; at += span) out.push(...(await this.trendbars(s.id, p ?? 9, s.digits, at, Math.min(to, at + span))));
    if (p) return out;
    const ms = tfToMs(tf), big: Bar[] = [];
    for (const b of out) {
      const t = Math.floor(b.t / ms) * ms, k = big.at(-1);
      if (k?.t === t) { k.h = Math.max(k.h, b.h); k.l = Math.min(k.l, b.l); k.c = b.c; k.v += b.v; } else big.push({ ...b, t });
    }
    return big.filter((b) => b.t >= from);
  }
  private last = new Map<string, { from: number; at: number; bars: Bar[] }>();
  /** For running strategies: history once per bar, and the streamed price in between, which stays inside the 5-a-second history limit. */
  async live(symbol: string, tf: Timeframe, from: number, to: number): Promise<Bar[]> {
    const key = `${symbol}|${tf}`, ms = tfToMs(tf), now = Date.now(), slot = Math.floor(now / ms) * ms, old = this.last.get(key), s = await this.spec(symbol);
    if (!this.watching.has(s.id)) {
      this.watching.add(s.id);
      this.hub.line(this.c.env).onSpot.push((account, id, q) => {
        if (account !== this.c.accountId || id !== s.id || !(q.bid > 0)) return;
        for (const [k, x] of this.last) if (k.startsWith(`${symbol}|`)) { const b = x.bars.at(-1), w = tfToMs(k.slice(symbol.length + 1)), t = Math.floor(q.at / w) * w; if (b?.t === t) { b.h = Math.max(b.h, q.bid); b.l = Math.min(b.l, q.bid); b.c = q.bid; } else if (b && t > b.t) x.bars.push({ t, o: q.bid, h: q.bid, l: q.bid, c: q.bid, v: 0 }); }
      });
    }
    // Refetch when a bar has closed, when more history is needed, and once a minute in case a tick was missed.
    const silent = !this.hub.line(this.c.env).quotes.has(`${this.c.accountId}:${s.id}`);
    if (!old || from < old.from || old.at < slot || now - old.at > (silent ? 15_000 : 60_000)) {
      const q = await this.quote(s.id).catch((e: unknown) => { if (e instanceof UncertainError) throw e; return null; });
      // The bar that has just ended needs a moment to settle at the server.
      const bars = await this.bars(symbol, tf, from, to), b = bars.at(-1);
      if (q && b && q.at >= slot && b.t < slot) bars.push({ t: slot, o: q.bid, h: q.bid, l: q.bid, c: q.bid, v: 0 });
      // A bar seen tick by tick but not yet in the history is still being written. Ask again at the next look.
      const late = !!old?.bars.some((x) => x.t === slot - ms) && !bars.some((x) => x.t === slot - ms);
      this.last.set(key, { from, at: late ? 0 : now, bars });
      return bars.map((x) => ({ ...x }));
    }
    return old.bars.filter((b) => b.t >= from && b.t < to).map((x) => ({ ...x }));
  }

  // ---------- Account
  private async info() {
    const t = (await this.call(T.TRADER)).trader as Payload;
    if (!this.money) {
      const assets = ((await this.call(T.ASSETS)).asset ?? []) as Payload[], id = Number(t.depositAssetId), a = assets.find((x) => Number(x.assetId) === id);
      this.money = { asset: id, currency: String(a?.displayName ?? a?.name ?? ""), netted: is(t.accountType, 1, "NETTED") };
    }
    return { balance: Number(t.balance) / 10 ** Number(t.moneyDigits ?? 2), ...this.money };
  }
  async account() {
    const [{ balance, currency }, p] = await Promise.all([this.info(), this.call(T.PNL)]);
    const open = ((p.positionUnrealizedPnL ?? []) as Payload[]).reduce((a, x) => a + Number(x.netUnrealizedPnL), 0) / 10 ** Number(p.moneyDigits ?? 2);
    if (!Number.isFinite(balance + open)) throw new AppError("cTrader sent a balance that can't be read", 502);
    return { equity: balance + open, balance, currency };
  }
  /** What one unit of the market's quote currency is worth in the account's currency. */
  private async convert(quoteAsset: number): Promise<number> {
    const { asset } = this.money ?? (await this.info());
    if (quoteAsset === asset) return 1;
    let at = quoteAsset, rate = 1;
    for (const s of ((await this.call(T.CONVERSION, { firstAssetId: quoteAsset, lastAssetId: asset })).symbol ?? []) as Payload[]) {
      const q = await this.quote(Number(s.symbolId)), base = Number(s.baseAssetId), quote = Number(s.quoteAssetId);
      // The dearer side of the spread each time, so a loss is never understated.
      if (base === at) { rate *= q.ask; at = quote; } else if (quote === at) { rate /= q.bid; at = base; } else break;
    }
    if (at !== asset || !(rate > 0)) throw new AppError("cTrader gave no conversion to the account's currency, so the size can't be calculated");
    return rate;
  }
  async rate(symbol: string) { return this.convert((await this.spec(symbol)).quote); }
  async size(symbol: string, riskMoney: number, stopDistance: number) {
    const s = await this.spec(symbol), units = riskMoney / (stopDistance * (await this.convert(s.quote))), v = Math.min(s.max, Math.floor((units * 100) / s.step + 1e-9) * s.step);
    return v >= s.min ? v / 100 : 0;
  }

  // ---------- Trades
  private async positions(): Promise<Payload[]> { return (((await this.call(T.RECONCILE)).position ?? []) as Payload[]).filter((p) => is(p.positionStatus, 1, "POSITION_STATUS_OPEN")); }
  private async position(id: string): Promise<Payload | null> { return (await this.positions()).find((p) => String(p.positionId) === id) ?? null; }
  async openTrades(): Promise<OpenTrade[]> {
    const [ps, names, r] = await Promise.all([this.positions(), this.all(), this.call(T.PNL)]), pnl = new Map(((r.positionUnrealizedPnL ?? []) as Payload[]).map((x) => [String(x.positionId), Number(x.netUnrealizedPnL) / 10 ** Number(r.moneyDigits ?? 2)]));
    return ps.map((p) => ({ id: String(p.positionId), symbol: names.find((s) => s.id === Number(p.tradeData?.symbolId))?.key ?? "?", side: is(p.tradeData?.tradeSide, 1, "BUY") ? "long" : "short", units: this.held(p), price: Number(p.price), stop: p.stopLoss ? Number(p.stopLoss) : null, target: p.takeProfit ? Number(p.takeProfit) : null, pnl: pnl.get(String(p.positionId)) ?? 0, label: String(p.tradeData?.label ?? "") }));
  }
  /** An order is done when it is filled, refused or cancelled. Acceptance alone means nothing. */
  private async order(type: number, p: Payload, mine: (e: Payload) => boolean): Promise<Payload> {
    let part: Payload | null = null;
    const e = await this.call(type, p, { until: (t, x) => {
      if (t !== T.EXECUTION || !mine(x)) return false;
      if (is(x.executionType, 11, "ORDER_PARTIAL_FILL")) { part = x; return false; }
      return [[3, "ORDER_FILLED"], [5, "ORDER_CANCELLED"], [6, "ORDER_EXPIRED"], [7, "ORDER_REJECTED"]].some(([n, s]) => is(x.executionType, n as number, s as string));
    } });
    if (is(e.executionType, 3, "ORDER_FILLED")) return e;
    // Filled in part and then cancelled: a real position exists for the part.
    if (part) return part;
    throw new AppError(`cTrader did not carry out the order: ${String(e.errorCode ?? e.deal?.rejectReason ?? "it was rejected").toLowerCase().replaceAll("_", " ")}`);
  }
  private fixed = (x: number, digits: number) => Number(x.toFixed(digits));
  private async protect(id: string, stop: number, target: number | null, digits: number): Promise<void> {
    await this.call(T.AMEND_SLTP, { positionId: Number(id), stopLoss: this.fixed(stop, digits), ...(target !== null && { takeProfit: this.fixed(target, digits) }) }, { until: (t, x) => t === T.EXECUTION && String(x.position?.positionId ?? x.order?.positionId ?? id) === id });
  }
  private held = (p: Payload) => Number(p.tradeData?.volume ?? 0) / 100;

  /**
   * Market orders on cTrader can only carry a stop measured from the fill. So the order leaves with one the
   * planned distance away, and once filled it is set to the exact price. If that is refused, the trade is closed.
   */
  async open(req: OpenRequest): Promise<OpenFill> {
    const s = await this.spec(req.symbol), long = req.side === "long";
    if ((this.money ?? (await this.info())).netted && (await this.positions()).some((p) => Number(p.tradeData?.symbolId) === s.id)) throw new AppError(`This account already holds ${req.symbol}, and it merges trades in the same market`);
    const q = await this.quote(s.id), gap = long ? q.ask - req.stop : req.stop - q.bid, tick = 10 ** Math.max(0, 5 - s.digits);
    if (!(gap > 0)) throw new AppError("Price is already past the stop");
    const e = await this.order(T.NEW_ORDER, { symbolId: s.id, orderType: 1, tradeSide: long ? 1 : 2, volume: Math.round(req.qty * 100), relativeStopLoss: Math.max(1, Math.round((gap * SCALE) / tick)) * tick, label: req.clientId, clientOrderId: req.clientId, comment: "Trading Pro" },
      (x) => x.order?.clientOrderId === req.clientId || x.order?.tradeData?.label === req.clientId || x.position?.tradeData?.label === req.clientId);
    const id = String(e.position?.positionId ?? e.deal?.positionId);
    return this.settle(id, req, s, e);
  }
  private async settle(id: string, req: OpenRequest, s: Spec, e?: Payload): Promise<OpenFill> {
    const ref = { id, symbol: req.symbol };
    const near = (a: unknown, b: number | null) => (b === null ? !a : Math.abs(Number(a ?? 0) - b) < 10 ** -s.digits / 2);
    try {
      const now = await this.position(id);
      if (now && !(near(now.stopLoss, req.stop) && near(now.takeProfit, req.target))) await this.protect(id, req.stop, req.target, s.digits);
    }
    catch (x) {
      // A lost reply is looked up again by the caller, and the position still has the stop it was opened with.
      if (x instanceof UncertainError) throw x;
      const st = await this.status(ref);
      if (st.open) { await this.close(ref); throw new AppError(`The exact stop was refused, so the trade was closed at once. ${(x as Error).message}`); }
    }
    const p = await this.position(id), price = Number(p?.price ?? e?.deal?.executionPrice ?? e?.position?.price), qty = p ? this.held(p) : Number(e?.deal?.filledVolume ?? 0) / 100;
    if (!(price > 0 && qty > 0)) throw new UncertainError("cTrader has not reported the fill yet");
    return { ref, price, qty };
  }
  async recover(req: OpenRequest): Promise<OpenFill | null> {
    const s = await this.spec(req.symbol), p = (await this.positions()).find((x) => x.tradeData?.label === req.clientId);
    if (p) return this.settle(String(p.positionId), req, s);
    const now = Date.now(), d = (((await this.call(T.DEALS, { fromTimestamp: now - WEEK + 60_000, toTimestamp: now, maxRows: 500 }, { history: true })).deal ?? []) as Payload[]).find((x) => x.label === req.clientId && !x.closePositionDetail && Number(x.filledVolume) > 0);
    // Opened and already stopped out. The next status check books the result.
    return d ? { ref: { id: String(d.positionId), symbol: req.symbol }, price: Number(d.executionPrice), qty: Number(d.filledVolume) / 100 } : null;
  }
  async moveStop(ref: Ref, stop: number) {
    const s = await this.spec(ref.symbol), p = await this.position(ref.id);
    if (!p) throw new AppError("That trade is no longer open at cTrader");
    // Leaving the target out would remove it.
    await this.protect(ref.id, stop, p.takeProfit ? Number(p.takeProfit) : null, s.digits);
    return ref;
  }
  private async reduce(ref: Ref, volume: number): Promise<{ price: number; qty: number }> {
    const e = await this.order(T.CLOSE, { positionId: Number(ref.id), volume }, (x) => String(x.position?.positionId ?? x.deal?.positionId) === ref.id && !!x.deal?.closePositionDetail);
    return { price: Number(e.deal.executionPrice), qty: Number(e.deal.filledVolume) / 100 };
  }
  async leg(ref: Ref, req: LegRequest): Promise<LegFillResult> {
    const s = await this.spec(ref.symbol), v = Math.floor((req.qty * 100) / s.step + 1e-9) * s.step;
    if (v < s.min) return { ref, price: null, qty: 0 };
    if (req.kind === "take") {
      const p = await this.position(ref.id);
      if (!p) throw new AppError("That trade is no longer open at cTrader");
      if (Number(p.tradeData.volume) - v < s.min) return { ref, price: null, qty: 0 };
      return { ref, ...(await this.reduce(ref, v)) };
    }
    const e = await this.order(T.NEW_ORDER, { symbolId: s.id, orderType: 1, tradeSide: req.side === "long" ? 1 : 2, volume: v, positionId: Number(ref.id), label: req.clientId, clientOrderId: req.clientId, comment: "Trading Pro" }, (x) => x.order?.clientOrderId === req.clientId || x.order?.tradeData?.label === req.clientId);
    const got = { ref, price: Number(e.deal?.executionPrice), qty: Number(e.deal?.filledVolume ?? v) / 100 };
    // The stop belongs to the whole position, so it already covers the addition. Read it back rather than assume.
    const p = await this.position(ref.id);
    if (!p) { const own = String(e.position?.positionId ?? e.deal?.positionId); if (own !== ref.id && own !== "undefined") await this.close({ ...ref, id: own }); throw new AppError("The addition did not join the open trade, so it was closed"); }
    if (Math.abs(this.held(p) - req.before - got.qty) > 0.005) { const own = String(e.position?.positionId ?? e.deal?.positionId); if (own !== ref.id) { await this.close({ ...ref, id: own }); throw new AppError("cTrader opened the addition as a separate trade, so it was closed"); } }
    if (!p.stopLoss) await this.protect(ref.id, req.stop, req.target, s.digits);
    return got;
  }
  async recoverLeg(ref: Ref, req: LegRequest): Promise<LegFillResult | null> {
    const p = await this.position(ref.id), now = p ? this.held(p) : 0, moved = req.kind === "add" ? now - req.before : req.before - now;
    if (!p || moved <= req.before * 1e-6) return null;
    const d = (await this.deals(ref.id)).filter((x) => !!x.closePositionDetail === (req.kind === "take")).at(-1);
    return { ref, price: d ? Number(d.executionPrice) : null, qty: moved };
  }
  private async deals(id: string): Promise<Payload[]> { return (((await this.call(T.DEALS_OF, { positionId: Number(id) })).deal ?? []) as Payload[]).filter((d) => Number(d.filledVolume) > 0).sort((a, b) => Number(a.executionTimestamp) - Number(b.executionTimestamp)); }
  async close(ref: Ref) {
    let paid = 0, n = 0;
    for (let i = 0; i < 4; i++) {
      const p = await this.position(ref.id);
      if (!p) break;
      const r = await this.reduce(ref, Number(p.tradeData.volume));
      paid += r.price * r.qty; n += r.qty;
    }
    if (n) return { price: paid / n };
    const s = await this.status(ref);
    if (s.open) throw new AppError("cTrader did not close the trade");
    return { price: s.price };
  }
  async status(ref: Ref): Promise<TradeStatus> {
    if (await this.position(ref.id)) return { open: true };
    for (let i = 0; i < 3; i++) {
      const d = (await this.deals(ref.id)).filter((x) => x.closePositionDetail).at(-1);
      if (d) return { open: false, price: Number(d.executionPrice), time: Number(d.executionTimestamp) };
      await sleep(300);
    }
    throw new UncertainError("cTrader no longer lists this trade and has not reported how it closed");
  }
}

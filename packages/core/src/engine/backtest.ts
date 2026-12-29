import type { CompiledStrategy, Evaluated } from "../lang/compile";
import { sessionBucket, type SessionBucket } from "../time";
import type { BarSeries, Side } from "../types";
import { checkRange, entrySignal, onBarClose, openPosition, resultR, sign, toR, type ExitReason, type LegFill, type LegPrice, type Position } from "./position";
import { stopCost } from "./sizing";

export interface Costs {
  /** Commission per side, in basis points of notional. */
  commissionBps: number;
  /** Slippage plus half-spread per market or stop fill, in basis points of price. */
  slippageBps: number;
}
export interface BacktestOptions { costs: Costs; startEquity: number }
export const DEFAULT_OPTIONS: BacktestOptions = { costs: { commissionBps: 2, slippageBps: 1 }, startEquity: 10_000 };

export interface Trade {
  id: number;
  side: Side;
  entryIdx: number;
  exitIdx: number;
  entryTime: number;
  exitTime: number;
  entry: number;
  exit: number;
  initialStop: number;
  target: number | null;
  risk: number;
  /** Net result after commission and slippage, where -1 is the full amount risked, costs included. This is the number every statistic uses. */
  r: number;
  /** R given up to commission. */
  feesR: number;
  /** Best and worst open result, in R. MAE is zero or negative. */
  mfeR: number;
  maeR: number;
  mfePrice: number;
  mfeIdx: number;
  bars: number;
  reason: ExitReason;
  /** Stop and target were both inside the exit bar; the stop was assumed. */
  ambiguous: boolean;
  session: SessionBucket;
  stopPath: { idx: number; stop: number }[];
  /** Partial profits and added entries, in order. */
  fills?: LegFill[];
  /** Share of the full planned size that went in at the first entry. Absent when it was all of it. */
  unit?: number;
}

export interface BacktestResult {
  trades: Trade[];
  riskPct: number;
  startEquity: number;
  bars: number;
  from: number;
  to: number;
  /** Signals that could not become trades, with the reason and count. */
  skipped: { why: string; count: number }[];
  ms: number;
}

/** Shared by backtest and live so a trade record means the same thing in both. */
export function makeTrade(
  p: Position, id: number, exitIdx: number, exitTime: number, exit: number, reason: ExitReason, ambiguous: boolean, costs: Costs,
): Trade {
  const c = p.scale, fees = ((c ? c.turn + c.size * exit : p.entry + exit) * costs.commissionBps) / 10_000;
  const all = stopCost(p, costs).total, feesR = fees / all;
  return {
    id, side: p.side, entryIdx: p.entryIdx, exitIdx, entryTime: p.entryTime, exitTime, entry: p.entry, exit,
    initialStop: p.initialStop, target: p.target, risk: p.risk, r: (resultR(p, exit) * p.risk) / all - feesR, feesR,
    mfeR: c ? c.hi : Math.max(0, toR(p, p.mfePrice)), maeR: c ? c.lo : Math.min(0, toR(p, p.maePrice)),
    mfePrice: p.mfePrice, mfeIdx: p.mfeIdx, bars: exitIdx - p.entryIdx + 1, reason, ambiguous,
    session: sessionBucket(p.entryTime), stopPath: p.stopPath, ...(c && { fills: c.fills, unit: c.unit }),
  };
}

/** Starting-point trading costs by market. Real costs depend on the broker, so the UI lets users change them. */
export function defaultCosts(source: string, symbol: string): Costs {
  if (source === "alpaca") return { commissionBps: 0, slippageBps: 1.5 };
  if (source === "bybit") return { commissionBps: 5.5, slippageBps: 1 };
  if (source === "binance" || /BTC|ETH|SOL|USDT/.test(symbol)) return { commissionBps: 4, slippageBps: 1 };
  if (/XAU|XAG|GOLD/.test(symbol)) return { commissionBps: 0.2, slippageBps: 0.6 };
  if (/NAS|US30|SPX|US500|DE30/.test(symbol)) return { commissionBps: 0, slippageBps: 0.5 };
  return { commissionBps: 0.3, slippageBps: 0.4 };
}

const DAY = 86_400_000;

/**
 * One market stepping through its bars. `open` and `finish` are separate so several markets can share an
 * account: at each moment all of them settle exits first, then entries, and only then does the bar play out.
 */
export class Stepper {
  readonly trades: Trade[] = [];
  readonly skipped = new Map<string, number>();
  pos: Position | null = null;
  private ev: Evaluated;
  private entry: { side: Side; i: number } | null = null;
  private exitNext: ExitReason | null = null;
  private day = -1;
  private today = 0;
  private slip: number;
  private isEntryBar = false;
  private priceOf: LegPrice;
  constructor(private st: CompiledStrategy, readonly s: BarSeries, private costs: Costs) {
    this.ev = st.evaluate(s); this.slip = costs.slippageBps / 10_000;
    // Partials and adds are sent as market orders when price gets there, so they pay slippage.
    this.priceOf = (leg, level) => level * (1 + sign(this.pos!.side) * (leg.kind === "add" ? 1 : -1) * this.slip);
  }
  private skip(why: string) { this.skipped.set(why, (this.skipped.get(why) ?? 0) + 1); }
  private close(i: number, raw: number, reason: ExitReason, ambiguous: boolean, slips: boolean) {
    const p = this.pos!, price = slips ? raw * (1 - sign(p.side) * this.slip) : raw;
    this.trades.push(makeTrade(p, this.trades.length + 1, i, this.s.t[i], price, reason, ambiguous, this.costs));
    this.pos = null;
  }
  /** Rule exits decided on the previous close fill at this open. */
  exitAtOpen(i: number) { if (this.pos && this.exitNext) this.close(i, this.s.o[i], this.exitNext, false, true); this.exitNext = null; }
  /** Entries decided on the previous close fill at this open, if the account has room. */
  enterAtOpen(i: number, room = true) {
    this.isEntryBar = false;
    if (!this.entry) return;
    const { side, i: sig } = this.entry, { s } = this;
    this.entry = null;
    if (!room) { this.skip("Other markets already held the most trades allowed"); return; }
    const r = openPosition(this.ev, side, sig, s.o[i] * (1 + sign(side) * this.slip), s.t[i], i);
    if (!r.ok) { this.skip(r.why); return; }
    this.pos = r.pos; this.isEntryBar = true;
    const d = Math.floor(s.t[i] / DAY);
    if (d !== this.day) { this.day = d; this.today = 0; }
    this.today++;
  }
  /** Price moves through the bar, then it closes and the rules decide what happens at the next open. */
  finish(i: number) {
    const { s, ev } = this, { ast } = this.st;
    if (this.pos) {
      const x = checkRange(this.pos, s.o[i], s.h[i], s.l[i], i, this.isEntryBar, this.priceOf, s.t[i]);
      if (x) this.close(i, x.price, x.reason, x.ambiguous, x.slips);
    }
    if (this.pos) this.exitNext = onBarClose(this.pos, ev, i, i, ast).exit;
    if (i === s.length - 1) { if (this.pos) this.close(i, s.c[i], "end", false, true); return; }
    // Session and news exits are known in advance, so they fill at this close and never carry across a gap.
    if (this.pos && (this.exitNext === "session" || this.exitNext === "news")) { this.close(i, s.c[i], this.exitNext, false, true); this.exitNext = null; }
    if (!this.pos) {
      const side = entrySignal(ev, i);
      if (side) {
        if (ast.maxTradesPerDay && Math.floor(s.t[i + 1] / DAY) === this.day && this.today >= ast.maxTradesPerDay) this.skip("Daily trade limit reached");
        else this.entry = { side, i };
      }
    }
  }
}
const reasons = (m: Map<string, number>) => [...m].map(([why, count]) => ({ why, count })).sort((a, b) => b.count - a.count);

export function runBacktest(st: CompiledStrategy, s: BarSeries, opt: BacktestOptions = DEFAULT_OPTIONS): BacktestResult {
  const t0 = performance.now(), m = new Stepper(st, s, opt.costs);
  for (let i = 0; i < s.length; i++) { m.exitAtOpen(i); m.enterAtOpen(i); m.finish(i); }
  return { trades: m.trades, riskPct: st.ast.riskPct, startEquity: opt.startEquity, bars: s.length, from: s.t[0] ?? 0, to: s.t[s.length - 1] ?? 0, skipped: reasons(m.skipped), ms: performance.now() - t0 };
}

export interface MarketTrade extends Trade { symbol: string }
export interface TogetherResult extends Omit<BacktestResult, "trades"> { trades: MarketTrade[]; perMarket: { symbol: string; trades: number; totalR: number; missed: number }[]; /** Most trades open at once. */ peak: number }
/**
 * The same rules on several markets sharing one account, with a cap on how many trades may be open together.
 * Bars are matched by time, so markets with different hours or gaps line up as they did in reality.
 */
export function runTogether(st: CompiledStrategy, markets: { s: BarSeries; costs: Costs }[], maxOpen: number, startEquity: number): TogetherResult {
  const t0 = performance.now(), ms = markets.map((m) => new Stepper(st, m.s, m.costs)), at = ms.map(() => 0), now: number[] = [];
  let peak = 0;
  for (;;) {
    let t = Infinity;
    for (let k = 0; k < ms.length; k++) if (at[k] < ms[k].s.length && ms[k].s.t[at[k]] < t) t = ms[k].s.t[at[k]];
    if (t === Infinity) break;
    now.length = 0;
    for (let k = 0; k < ms.length; k++) if (at[k] < ms[k].s.length && ms[k].s.t[at[k]] === t) now.push(k);
    for (const k of now) ms[k].exitAtOpen(at[k]);
    let open = 0;
    for (const m of ms) if (m.pos) open++;
    for (const k of now) { const had = ms[k].pos; ms[k].enterAtOpen(at[k], open < maxOpen); if (!had && ms[k].pos) open++; }
    if (open > peak) peak = open;
    for (const k of now) ms[k].finish(at[k]++);
  }
  const FULL = "Other markets already held the most trades allowed", skipped = new Map<string, number>();
  for (const m of ms) for (const [w, n] of m.skipped) skipped.set(w, (skipped.get(w) ?? 0) + n);
  const trades = ms.flatMap((m) => m.trades.map((x): MarketTrade => ({ ...x, symbol: m.s.symbol }))).sort((a, b) => a.exitTime - b.exitTime || a.entryTime - b.entryTime).map((x, i) => ({ ...x, id: i + 1 }));
  return {
    trades, peak, riskPct: st.ast.riskPct, startEquity, bars: ms.reduce((a, m) => a + m.s.length, 0), from: Math.min(...ms.map((m) => m.s.t[0])), to: Math.max(...ms.map((m) => m.s.t[m.s.length - 1])),
    perMarket: ms.map((m) => ({ symbol: m.s.symbol, trades: m.trades.length, totalR: m.trades.reduce((a, x) => a + x.r, 0), missed: m.skipped.get(FULL) ?? 0 })), skipped: reasons(skipped), ms: performance.now() - t0,
  };
}

import type { CompiledStrategy } from "../lang/compile";
import { sessionBucket, type SessionBucket } from "../time";
import type { BarSeries, Side } from "../types";
import { checkRange, entrySignal, onBarClose, openPosition, sign, toR, type ExitReason, type Position } from "./position";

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
  /** Net result in R after commission and slippage. This is the number every statistic uses. */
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
  p: Position, id: number, exitIdx: number, exitTime: number, exit: number, reason: ExitReason, ambiguous: boolean, commissionBps: number,
): Trade {
  const fees = ((p.entry + exit) * commissionBps) / 10_000;
  const feesR = fees / p.risk;
  return {
    id, side: p.side, entryIdx: p.entryIdx, exitIdx, entryTime: p.entryTime, exitTime, entry: p.entry, exit,
    initialStop: p.initialStop, target: p.target, risk: p.risk, r: toR(p, exit) - feesR, feesR,
    mfeR: Math.max(0, toR(p, p.mfePrice)), maeR: Math.min(0, toR(p, p.maePrice)),
    mfePrice: p.mfePrice, mfeIdx: p.mfeIdx, bars: exitIdx - p.entryIdx + 1, reason, ambiguous,
    session: sessionBucket(p.entryTime), stopPath: p.stopPath,
  };
}

/** Starting-point trading costs by market. Real costs depend on the broker, so the UI lets users change them. */
export function defaultCosts(source: string, symbol: string): Costs {
  if (source === "alpaca") return { commissionBps: 0, slippageBps: 1.5 };
  if (source === "binance" || /BTC|ETH|SOL|USDT/.test(symbol)) return { commissionBps: 4, slippageBps: 1 };
  if (/XAU|XAG|GOLD/.test(symbol)) return { commissionBps: 0.2, slippageBps: 0.6 };
  if (/NAS|US30|SPX|US500|DE30/.test(symbol)) return { commissionBps: 0, slippageBps: 0.5 };
  return { commissionBps: 0.3, slippageBps: 0.4 };
}

const DAY = 86_400_000;

export function runBacktest(st: CompiledStrategy, s: BarSeries, opt: BacktestOptions = DEFAULT_OPTIONS): BacktestResult {
  const t0 = performance.now();
  const ev = st.evaluate(s);
  const { ast } = st;
  const slip = opt.costs.slippageBps / 10_000;
  const trades: Trade[] = [];
  const skipped = new Map<string, number>();
  let pos: Position | null = null;
  let entry: { side: Side; i: number } | null = null;
  let exitNext: ExitReason | null = null;
  let day = -1, today = 0;

  const close = (p: Position, i: number, time: number, raw: number, reason: ExitReason, ambiguous: boolean, slips: boolean) => {
    const price = slips ? raw * (1 - sign(p.side) * slip) : raw;
    trades.push(makeTrade(p, trades.length + 1, i, time, price, reason, ambiguous, opt.costs.commissionBps));
    pos = null;
  };

  for (let i = 0; i < s.length; i++) {
    // 1. Orders decided on the previous close fill at this open.
    if (pos && exitNext) close(pos, i, s.t[i], s.o[i], exitNext, false, true);
    exitNext = null;
    let isEntryBar = false;
    if (entry) {
      const { side, i: sig } = entry;
      entry = null;
      const r = openPosition(ev, side, sig, s.o[i] * (1 + sign(side) * slip), s.t[i], i);
      if (r.ok) {
        pos = r.pos; isEntryBar = true;
        const d = Math.floor(s.t[i] / DAY);
        if (d !== day) { day = d; today = 0; }
        today++;
      } else skipped.set(r.why, (skipped.get(r.why) ?? 0) + 1);
    }

    // 2. Price moves through the bar.
    if (pos) {
      const x = checkRange(pos, s.o[i], s.h[i], s.l[i], i, isEntryBar);
      if (x) close(pos, i, s.t[i], x.price, x.reason, x.ambiguous, x.slips);
    }

    // 3. The bar closes.
    if (pos) exitNext = onBarClose(pos, ev, i, i, ast).exit;
    if (i === s.length - 1) break;
    // A session exit is known in advance, so it fills at this close and never carries across a gap.
    if (pos && exitNext === "session") { close(pos, i, s.t[i], s.c[i], "session", false, true); exitNext = null; }
    if (!pos) {
      const side = entrySignal(ev, i);
      if (side) {
        const d = Math.floor(s.t[i + 1] / DAY);
        if (ast.maxTradesPerDay && d === day && today >= ast.maxTradesPerDay) skipped.set("Daily trade limit reached", (skipped.get("Daily trade limit reached") ?? 0) + 1);
        else entry = { side, i };
      }
    }
  }
  if (pos) close(pos, s.length - 1, s.t[s.length - 1], s.c[s.length - 1], "end", false, true);

  return {
    trades, riskPct: ast.riskPct, startEquity: opt.startEquity, bars: s.length, from: s.t[0] ?? 0, to: s.t[s.length - 1] ?? 0,
    skipped: [...skipped].map(([why, count]) => ({ why, count })).sort((a, b) => b.count - a.count),
    ms: performance.now() - t0,
  };
}

/** All statistics are pure functions of a list of trades, so any filter is just "pass fewer trades". */
import type { Trade } from "../engine/backtest";
import { SESSION_BUCKETS, localClock, type SessionBucket } from "../time";
import type { Side } from "../types";

export interface Metrics {
  trades: number; wins: number; losses: number;
  totalR: number; avgR: number; medianR: number; stdR: number;
  winRate: number; profitFactor: number; avgWin: number; avgLoss: number; payoff: number;
  bestR: number; worstR: number;
  maxDrawdownR: number; maxDrawdownPct: number; longestDrawdownMs: number;
  recoveryFactor: number; sqn: number; sharpe: number; sortino: number;
  /** Yearly return divided by the deepest drawdown, both compounded and in %. */
  calmar: number;
  returnPct: number; endEquity: number;
  maxWinStreak: number; maxLossStreak: number;
  avgBars: number; avgBarsWin: number; avgBarsLoss: number;
  tradesPerWeek: number;
  /** Share of the best open profit that winners actually kept. */
  mfeCapture: number;
  /** Average best open profit reached by trades that ended as losers. */
  avgMfeLosers: number;
  feesR: number; ambiguous: number;
}

const sum = (a: number[]) => a.reduce((x, y) => x + y, 0);
const mean = (a: number[]) => (a.length ? sum(a) / a.length : 0);
export function quantile(sorted: number[], q: number): number {
  if (!sorted.length) return 0;
  const p = (sorted.length - 1) * q, lo = Math.floor(p);
  return sorted[lo] + (sorted[Math.min(lo + 1, sorted.length - 1)] - sorted[lo]) * (p - lo);
}
const sd = (a: number[]) => { if (a.length < 2) return 0; const m = mean(a); return Math.sqrt(sum(a.map((x) => (x - m) ** 2)) / (a.length - 1)); };

export interface EquityPoint { t: number; r: number; equity: number; ddR: number; ddPct: number; trade: Trade }

/** Equity compounds: each trade risks riskPct of the balance at that moment. */
export function equityCurve(trades: Trade[], riskPct: number, startEquity: number): EquityPoint[] {
  let r = 0, eq = startEquity, peakR = 0, peakEq = startEquity;
  return trades.map((trade) => {
    r += trade.r;
    eq = Math.max(0, eq * (1 + (riskPct / 100) * trade.r));
    peakR = Math.max(peakR, r); peakEq = Math.max(peakEq, eq);
    return { t: trade.exitTime, r, equity: eq, ddR: r - peakR, ddPct: (eq / peakEq - 1) * 100, trade };
  });
}

export function computeMetrics(trades: Trade[], riskPct: number, startEquity: number): Metrics {
  const rs = trades.map((t) => t.r);
  const win = trades.filter((t) => t.r > 0), loss = trades.filter((t) => t.r <= 0);
  const gw = sum(win.map((t) => t.r)), gl = -sum(loss.map((t) => t.r));
  const curve = equityCurve(trades, riskPct, startEquity);
  const totalR = sum(rs), avgR = mean(rs), stdR = sd(rs);
  const maxDd = curve.reduce((m, p) => Math.min(m, p.ddR), 0);

  let longest = 0, peakAt = trades[0]?.entryTime ?? 0, ws = 0, ls = 0, mw = 0, ml = 0;
  for (const p of curve) {
    if (p.ddR === 0) peakAt = p.t; else longest = Math.max(longest, p.t - peakAt);
    if (p.trade.r > 0) { ws++; ls = 0; mw = Math.max(mw, ws); } else { ls++; ws = 0; ml = Math.max(ml, ls); }
  }
  // Annualised from daily R, counting weekdays without trades as zero.
  const daily = new Map<number, number>();
  for (const t of trades) { const d = Math.floor(t.exitTime / 86_400_000); daily.set(d, (daily.get(d) ?? 0) + t.r); }
  const span = trades.length ? trades[trades.length - 1].exitTime - trades[0].entryTime : 0;
  const series = [...daily.values()];
  const weekdays = Math.max(series.length, Math.round((span / 86_400_000) * (5 / 7)));
  while (series.length < weekdays) series.push(0);
  const dsd = sd(series);
  const down = Math.sqrt(sum(series.map((x) => Math.min(0, x) ** 2)) / Math.max(1, series.length));
  const ddPct = -curve.reduce((m, p) => Math.min(m, p.ddPct), 0), years = span / (365.25 * 86_400_000), grow = (curve.at(-1)?.equity ?? startEquity) / startEquity;
  const kept = win.filter((t) => t.mfeR > 0).map((t) => Math.min(1, t.r / t.mfeR));

  return {
    trades: trades.length, wins: win.length, losses: loss.length, totalR, avgR, medianR: quantile([...rs].sort((a, b) => a - b), 0.5), stdR,
    winRate: trades.length ? win.length / trades.length : 0,
    profitFactor: gl > 0 ? gw / gl : gw > 0 ? Infinity : 0,
    avgWin: mean(win.map((t) => t.r)), avgLoss: mean(loss.map((t) => t.r)),
    payoff: gl > 0 && win.length ? gw / win.length / (gl / loss.length) : win.length ? Infinity : 0,
    bestR: rs.reduce((a, b) => Math.max(a, b), rs.length ? -Infinity : 0), worstR: rs.reduce((a, b) => Math.min(a, b), rs.length ? Infinity : 0),
    maxDrawdownR: -maxDd, maxDrawdownPct: -curve.reduce((m, p) => Math.min(m, p.ddPct), 0), longestDrawdownMs: longest,
    recoveryFactor: maxDd < 0 ? totalR / -maxDd : totalR > 0 ? Infinity : 0,
    // SQN is capped at 100 trades, following Van Tharp, so long tests don't inflate it.
    sqn: stdR > 0 ? (avgR / stdR) * Math.sqrt(Math.min(100, trades.length)) : 0,
    sharpe: dsd > 0 ? (mean(series) / dsd) * Math.sqrt(252) : 0,
    sortino: down > 0 ? (mean(series) / down) * Math.sqrt(252) : 0,
    calmar: ddPct > 0 && years > 0.08 ? ((Math.pow(grow, 1 / years) - 1) * 100) / ddPct : 0,
    endEquity: curve.at(-1)?.equity ?? startEquity, returnPct: ((curve.at(-1)?.equity ?? startEquity) / startEquity - 1) * 100,
    maxWinStreak: mw, maxLossStreak: ml,
    avgBars: mean(trades.map((t) => t.bars)), avgBarsWin: mean(win.map((t) => t.bars)), avgBarsLoss: mean(loss.map((t) => t.bars)),
    tradesPerWeek: span > 0 ? trades.length / Math.max(1, span / 604_800_000) : trades.length,
    mfeCapture: mean(kept), avgMfeLosers: mean(loss.map((t) => t.mfeR)),
    feesR: sum(trades.map((t) => t.feesR)), ambiguous: trades.filter((t) => t.ambiguous).length,
  };
}

export interface TradeFilter {
  /** Local calendar days in the chosen zone, inclusive, YYYY-MM-DD. */
  from?: string; to?: string;
  sessions?: SessionBucket[]; side?: Side; dows?: number[];
}
export function filterTrades(trades: Trade[], f: TradeFilter, tz: string): Trade[] {
  const clock = localClock(tz);
  return trades.filter((t) => {
    if (f.side && t.side !== f.side) return false;
    if (f.sessions?.length && !f.sessions.includes(t.session)) return false;
    if (!f.from && !f.to && !f.dows?.length) return true;
    const { day, dow } = clock(t.entryTime);
    return !(f.from && day < f.from) && !(f.to && day > f.to) && !(f.dows?.length && !f.dows.includes(dow));
  });
}

export interface Bucket { key: string; trades: number; totalR: number; avgR: number; winRate: number; profitFactor: number }
function bucket(key: string, ts: Trade[]): Bucket {
  const w = ts.filter((t) => t.r > 0), gw = sum(w.map((t) => t.r)), total = sum(ts.map((t) => t.r)), gl = gw - total;
  return { key, trades: ts.length, totalR: total, avgR: ts.length ? total / ts.length : 0, winRate: ts.length ? w.length / ts.length : 0, profitFactor: gl > 1e-12 ? gw / gl : gw > 0 ? Infinity : 0 };
}
function group(trades: Trade[], key: (t: Trade) => string): Map<string, Trade[]> {
  const m = new Map<string, Trade[]>();
  for (const t of trades) { const k = key(t), a = m.get(k); if (a) a.push(t); else m.set(k, [t]); }
  return m;
}
export function bySession(trades: Trade[]): Bucket[] {
  const g = group(trades, (t) => t.session);
  return SESSION_BUCKETS.map((s) => bucket(s, g.get(s) ?? []));
}
export function byHour(trades: Trade[], tz: string): Bucket[] {
  const c = localClock(tz), g = group(trades, (t) => String(c(t.entryTime).hour));
  return Array.from({ length: 24 }, (_, h) => bucket(String(h), g.get(String(h)) ?? []));
}
/** Monday first. */
export function byWeekday(trades: Trade[], tz: string): Bucket[] {
  const c = localClock(tz), g = group(trades, (t) => String(c(t.entryTime).dow));
  return [1, 2, 3, 4, 5, 6, 0].map((d) => bucket(String(d), g.get(String(d)) ?? []));
}
/** Keyed "dow-hour". */
export function heatmap(trades: Trade[], tz: string): Map<string, Bucket> {
  const c = localClock(tz);
  return new Map([...group(trades, (t) => { const k = c(t.entryTime); return `${k.dow}-${k.hour}`; })].map(([k, v]) => [k, bucket(k, v)]));
}
/** Results by the local day each trade was entered, so calendar, heatmap and date filters agree. */
export function byDay(trades: Trade[], tz: string): Map<string, Bucket> {
  const c = localClock(tz);
  return new Map([...group(trades, (t) => c(t.entryTime).day)].map(([k, v]) => [k, bucket(k, v)]));
}
export function byMonth(trades: Trade[], tz: string): Bucket[] {
  const c = localClock(tz);
  return [...group(trades, (t) => c(t.entryTime).day.slice(0, 7))].map(([k, v]) => bucket(k, v)).sort((a, b) => a.key.localeCompare(b.key));
}
export function histogram(trades: Trade[], width = 0.5, max = 6): { from: number; count: number }[] {
  const lo = -3, n = Math.round((max - lo) / width);
  const out = Array.from({ length: n }, (_, i) => ({ from: lo + i * width, count: 0 }));
  for (const t of trades) out[Math.min(n - 1, Math.max(0, Math.floor((t.r - lo) / width)))].count++;
  return out;
}

export interface MonteCarlo { runs: number; drawdownR: { p50: number; p95: number; p99: number }; totalR: { p5: number; p50: number; p95: number }; lossChance: number;
  /** Percentiles of cumulative R at evenly spaced trade counts. */
  fan: { at: number[]; p5: number[]; p25: number[]; p50: number[]; p75: number[]; p95: number[] } }
/**
 * Resamples trades with replacement: how bad could the drawdown have been with the same edge in a
 * different order? Seeded, so the same trades always give the same answer.
 */
export function monteCarlo(trades: Trade[], runs = 1000, seed = 7): MonteCarlo | null {
  const n = trades.length;
  if (n < 20) return null;
  const r = Float64Array.from(trades, (t) => t.r);
  let s = seed >>> 0;
  const rnd = () => { s = (s + 0x6d2b79f5) >>> 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; };
  const dds: number[] = [], tot: number[] = [], cuts = Math.min(60, n), at = Array.from({ length: cuts }, (_, k) => Math.round(((k + 1) * n) / cuts));
  const paths = at.map(() => new Float64Array(runs));
  for (let k = 0; k < runs; k++) {
    let eq = 0, peak = 0, dd = 0, c = 0;
    for (let i = 0; i < n; i++) { eq += r[(rnd() * n) | 0]; if (eq > peak) peak = eq; else if (peak - eq > dd) dd = peak - eq; if (i + 1 === at[c]) paths[c++][k] = eq; }
    dds.push(dd); tot.push(eq);
  }
  dds.sort((a, b) => a - b); tot.sort((a, b) => a - b);
  const col = (q: number) => paths.map((p) => quantile(p as unknown as number[], q));
  for (const p of paths) p.sort();
  return {
    fan: { at, p5: col(0.05), p25: col(0.25), p50: col(0.5), p75: col(0.75), p95: col(0.95) },
    runs, drawdownR: { p50: quantile(dds, 0.5), p95: quantile(dds, 0.95), p99: quantile(dds, 0.99) },
    totalR: { p5: quantile(tot, 0.05), p50: quantile(tot, 0.5), p95: quantile(tot, 0.95) },
    lossChance: tot.filter((x) => x < 0).length / runs,
  };
}

/** Shared data types. Bars are stored column-wise so indicators and the backtester run over flat memory. */

export interface BarSeries {
  symbol: string;
  tf: Timeframe;
  /** Bar OPEN time, ms since epoch, UTC. */
  t: Float64Array;
  o: Float64Array;
  h: Float64Array;
  l: Float64Array;
  c: Float64Array;
  v: Float64Array;
  length: number;
}

export interface Bar { t: number; o: number; h: number; l: number; c: number; v: number }

export const TIMEFRAMES = ["1m", "5m", "15m", "30m", "1h", "4h", "1d"] as const;
export type Timeframe = (typeof TIMEFRAMES)[number];

const UNIT: Record<string, number> = { m: 60_000, h: 3_600_000, d: 86_400_000, w: 604_800_000 };

/** "15m" -> 900000. Accepts any <n><m|h|d|w>, so scripts can reference e.g. 2h. */
export function tfToMs(tf: string): number {
  const m = /^(\d+)([mhdw])$/.exec(tf);
  if (!m || Number(m[1]) === 0) throw new Error(`Unknown timeframe "${tf}"`);
  return Number(m[1]) * UNIT[m[2]];
}

export function seriesFromBars(symbol: string, tf: Timeframe, bars: readonly Bar[]): BarSeries {
  const n = bars.length;
  const s: BarSeries = {
    symbol, tf, length: n,
    t: new Float64Array(n), o: new Float64Array(n), h: new Float64Array(n),
    l: new Float64Array(n), c: new Float64Array(n), v: new Float64Array(n),
  };
  for (let i = 0; i < n; i++) {
    const b = bars[i];
    s.t[i] = b.t; s.o[i] = b.o; s.h[i] = b.h; s.l[i] = b.l; s.c[i] = b.c; s.v[i] = b.v;
  }
  return s;
}

export function sliceSeries(s: BarSeries, from: number, to: number): BarSeries {
  const c = (a: Float64Array) => a.slice(from, to);
  const t = c(s.t);
  return { symbol: s.symbol, tf: s.tf, length: t.length, t, o: c(s.o), h: c(s.h), l: c(s.l), c: c(s.c), v: c(s.v) };
}

export type Side = "long" | "short";

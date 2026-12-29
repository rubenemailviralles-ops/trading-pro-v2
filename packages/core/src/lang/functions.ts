/** Every name the strategy language knows. Parser checks, editor completion, docs and evaluation all read this table. */
import * as I from "../indicators";
import { tfToMs, type BarSeries } from "../types";
import type { Zone } from "../time";

export type Arg = "src" | "len" | "num" | "cond" | "clock" | "zone";
/** Where a value belongs on the chart: over price, or in a pane of its own. */
export type Scale = "price" | "volume" | "range" | "cond" | { pane: string; levels?: number[] };
export type Val = Float64Array | number;

export interface FnDef {
  args: Arg[];
  /** Defaults for trailing arguments. */
  defaults?: (number | string)[];
  scale: Scale | "same";
  doc: string;
  run: (s: BarSeries, a: (Float64Array | number | string)[]) => Float64Array;
}

const f = (x: unknown) => x as Float64Array;
const n = (x: unknown) => x as number;

export const SOURCES: Record<string, { scale: Scale; doc: string; run: (s: BarSeries) => Float64Array }> = {
  open: { scale: "price", doc: "Bar open", run: (s) => s.o },
  high: { scale: "price", doc: "Bar high", run: (s) => s.h },
  low: { scale: "price", doc: "Bar low", run: (s) => s.l },
  close: { scale: "price", doc: "Bar close", run: (s) => s.c },
  volume: { scale: "volume", doc: "Bar volume", run: (s) => s.v },
  hl2: { scale: "price", doc: "(high + low) / 2", run: (s) => s.h.map((h, i) => (h + s.l[i]) / 2) },
  hlc3: { scale: "price", doc: "(high + low + close) / 3", run: (s) => s.h.map((h, i) => (h + s.l[i] + s.c[i]) / 3) },
};

const osc = (pane: string, ...levels: number[]): Scale => ({ pane, levels });
const ma = (name: string, run: (x: Float64Array, len: number) => Float64Array): FnDef => ({
  args: ["src", "len"], scale: "same", doc: `${name} moving average`, run: (_s, a) => run(f(a[0]), n(a[1])),
});

export const FUNCTIONS: Record<string, FnDef> = {
  sma: ma("Simple", I.sma),
  ema: ma("Exponential", I.ema),
  wma: ma("Weighted", I.wma),
  rma: ma("Wilder", I.rma),
  rsi: { args: ["src", "len"], defaults: [14], scale: osc("RSI", 30, 70), doc: "Relative strength index, 0 to 100", run: (_s, a) => I.rsi(f(a[0]), n(a[1])) },
  atr: { args: ["len"], defaults: [14], scale: "range", doc: "Average true range, in price units", run: (s, a) => I.atr(s, n(a[0])) },
  highest: { args: ["src", "len"], scale: "same", doc: "Highest value over the last n bars, current bar included", run: (_s, a) => I.highest(f(a[0]), n(a[1])) },
  lowest: { args: ["src", "len"], scale: "same", doc: "Lowest value over the last n bars, current bar included", run: (_s, a) => I.lowest(f(a[0]), n(a[1])) },
  stdev: { args: ["src", "len"], scale: "range", doc: "Standard deviation", run: (_s, a) => I.stdev(f(a[0]), n(a[1])) },
  change: { args: ["src", "len"], defaults: [1], scale: "range", doc: "Value now minus n bars ago", run: (_s, a) => I.change(f(a[0]), n(a[1])) },
  roc: { args: ["src", "len"], defaults: [10], scale: osc("ROC", 0), doc: "Percent change over n bars", run: (_s, a) => I.roc(f(a[0]), n(a[1])) },
  macd: { args: ["src", "len", "len"], defaults: [12, 26], scale: osc("MACD", 0), doc: "MACD line", run: (_s, a) => I.macd(f(a[0]), n(a[1]), n(a[2]), 9).line },
  macd_signal: { args: ["src", "len", "len", "len"], defaults: [12, 26, 9], scale: osc("MACD", 0), doc: "MACD signal line", run: (_s, a) => I.macd(f(a[0]), n(a[1]), n(a[2]), n(a[3])).signal },
  macd_hist: { args: ["src", "len", "len", "len"], defaults: [12, 26, 9], scale: osc("MACD", 0), doc: "MACD histogram", run: (_s, a) => I.macd(f(a[0]), n(a[1]), n(a[2]), n(a[3])).hist },
  bb_upper: { args: ["src", "len", "num"], defaults: [20, 2], scale: "same", doc: "Upper Bollinger band", run: (_s, a) => I.bollinger(f(a[0]), n(a[1]), n(a[2])).upper },
  bb_lower: { args: ["src", "len", "num"], defaults: [20, 2], scale: "same", doc: "Lower Bollinger band", run: (_s, a) => I.bollinger(f(a[0]), n(a[1]), n(a[2])).lower },
  stoch_k: { args: ["len", "len"], defaults: [14, 3], scale: osc("Stochastic", 20, 80), doc: "Stochastic %K, smoothed", run: (s, a) => I.stochK(s, n(a[0]), n(a[1])) },
  stoch_d: { args: ["len", "len", "len"], defaults: [14, 3, 3], scale: osc("Stochastic", 20, 80), doc: "Stochastic %D", run: (s, a) => I.sma(I.stochK(s, n(a[0]), n(a[1])), n(a[2])) },
  adx: { args: ["len"], defaults: [14], scale: osc("ADX", 25), doc: "Trend strength, 0 to 100", run: (s, a) => I.dmi(s, n(a[0])).adx },
  plus_di: { args: ["len"], defaults: [14], scale: osc("ADX", 25), doc: "Positive directional index", run: (s, a) => I.dmi(s, n(a[0])).plus },
  minus_di: { args: ["len"], defaults: [14], scale: osc("ADX", 25), doc: "Negative directional index", run: (s, a) => I.dmi(s, n(a[0])).minus },
  supertrend: { args: ["num", "len"], defaults: [3, 10], scale: "price", doc: "Supertrend line", run: (s, a) => I.supertrend(s, n(a[0]), n(a[1])).line },
  supertrend_dir: { args: ["num", "len"], defaults: [3, 10], scale: osc("Supertrend direction", 0), doc: "1 in an uptrend, -1 in a downtrend", run: (s, a) => I.supertrend(s, n(a[0]), n(a[1])).dir },
  vwap: { args: [], scale: "price", doc: "Daily VWAP, resets at 00:00 UTC", run: (s) => I.vwap(s) },
  prev_day_high: { args: [], scale: "price", doc: "Previous UTC day's high", run: (s) => I.dayLevels(s).high },
  prev_day_low: { args: [], scale: "price", doc: "Previous UTC day's low", run: (s) => I.dayLevels(s).low },
  prev_day_close: { args: [], scale: "price", doc: "Previous UTC day's close", run: (s) => I.dayLevels(s).close },
  day_open: { args: [], scale: "price", doc: "Current UTC day's open", run: (s) => I.dayLevels(s).open },
  range_high: { args: ["clock", "clock", "zone"], defaults: ["utc"], scale: "price", doc: "High of a finished daily time window", run: (s, a) => I.windowRange(s, tfToMs(s.tf), n(a[0]), n(a[1]), a[2] as Zone).high },
  range_low: { args: ["clock", "clock", "zone"], defaults: ["utc"], scale: "price", doc: "Low of a finished daily time window", run: (s, a) => I.windowRange(s, tfToMs(s.tf), n(a[0]), n(a[1]), a[2] as Zone).low },
  abs: { args: ["src"], scale: "same", doc: "Absolute value", run: (_s, a) => f(a[0]).map(Math.abs) },
  min: { args: ["src", "src"], scale: "same", doc: "Smaller of two values", run: (_s, a) => f(a[0]).map((v, i) => Math.min(v, f(a[1])[i])) },
  max: { args: ["src", "src"], scale: "same", doc: "Larger of two values", run: (_s, a) => f(a[0]).map((v, i) => Math.max(v, f(a[1])[i])) },
  rising: { args: ["src", "len"], defaults: [1], scale: "cond", doc: "True when the value rose on each of the last n bars", run: (_s, a) => streak(f(a[0]), n(a[1]), 1) },
  falling: { args: ["src", "len"], defaults: [1], scale: "cond", doc: "True when the value fell on each of the last n bars", run: (_s, a) => streak(f(a[0]), n(a[1]), -1) },
  within: { args: ["cond", "len"], scale: "cond", doc: "True when the condition held on any of the last n bars", run: (_s, a) => {
    const x = f(a[0]), len = n(a[1]);
    let last = -Infinity;
    return x.map((v, i) => { if (v === 1) last = i; return i - last < len ? 1 : 0; });
  } },
};

function streak(x: Float64Array, len: number, sign: number): Float64Array {
  let run = 0;
  return x.map((v, i) => { run = i > 0 && sign * (v - x[i - 1]) > 0 ? run + 1 : 0; return run >= len ? 1 : 0; });
}

/** Every name the strategy language knows. Parser checks, editor completion, docs and evaluation all read this table. */
import * as I from "../indicators";
import * as X from "../indicators/more";
import * as M from "../indicators/smart";
import { MACROS } from "./macros";
import { tfToMs, type BarSeries } from "../types";
import type { Zone } from "../time";

/** back: whole number from 0. val: any number. time: "2026-01-31 14:30" in UTC, held as milliseconds. */
export type Arg = "src" | "len" | "num" | "cond" | "clock" | "zone" | "back" | "val" | "time";
/** Where a value belongs on the chart: over price, or in a pane of its own. */
export type Scale = "price" | "volume" | "range" | "cond" | { pane: string; levels?: number[] };
export type Val = Float64Array | number;

export interface FnDef {
  args: Arg[];
  /** Defaults for trailing arguments. */
  defaults?: (number | string)[];
  scale: Scale | "same";
  doc: string;
  /** Basic functions run code. The others are text in the same language (macros.ts). */
  run?: (s: BarSeries, a: (Float64Array | number | string)[]) => Float64Array;
  text?: (a: (string | number)[]) => string;
  /** Has its own idea of time, so "on 4h" makes no sense around it. */
  noOn?: boolean;
  /** Bars of history it needs. Without this, eight times its lengths. */
  mem?: (a: number[]) => number;
}

const f = (x: unknown) => x as Float64Array;
const n = (x: unknown) => x as number;

export const SOURCES: Record<string, { scale: Scale; doc: string; run: (s: BarSeries) => Float64Array; text?: string }> = {
  open: { scale: "price", doc: "Bar open", run: (s) => s.o },
  high: { scale: "price", doc: "Bar high", run: (s) => s.h },
  low: { scale: "price", doc: "Bar low", run: (s) => s.l },
  close: { scale: "price", doc: "Bar close", run: (s) => s.c },
  volume: { scale: "volume", doc: "Bar volume", run: (s) => s.v },
  hl2: { scale: "price", doc: "(high + low) / 2", run: (s) => s.h.map((h, i) => (h + s.l[i]) / 2) },
  ohlc4: { scale: "price", doc: "(open + high + low + close) / 4", text: "(open + high + low + close) / 4", run: (s) => s.o.map((o, i) => (o + s.h[i] + s.l[i] + s.c[i]) / 4) },
  hlcc4: { scale: "price", doc: "(high + low + close + close) / 4", text: "(high + low + close + close) / 4", run: (s) => s.h.map((h, i) => (h + s.l[i] + 2 * s.c[i]) / 4) },
  hlc3: { scale: "price", doc: "(high + low + close) / 3", run: (s) => s.h.map((h, i) => (h + s.l[i] + s.c[i]) / 3) },
};

const win = (l: number[]) => l[0] + 1, swing = (l: number[]) => 40 + 8 * (l.at(-1)! + l.at(-2)!);
const osc = (pane: string, ...levels: number[]): Scale => ({ pane, levels });
const ma = (name: string, run: (x: Float64Array, len: number) => Float64Array): FnDef => ({
  args: ["src", "len"], scale: "same", doc: `${name} moving average`, run: (_s, a) => run(f(a[0]), n(a[1])),
});

export const FUNCTIONS: Record<string, FnDef> = {
  sma: { ...ma("Simple", I.sma), mem: win },
  ema: ma("Exponential", I.ema),
  wma: { ...ma("Weighted", I.wma), mem: win },
  rma: ma("Wilder", I.rma),
  rsi: { args: ["src", "len"], defaults: [14], scale: osc("RSI", 30, 70), doc: "Relative strength index, 0 to 100", run: (_s, a) => I.rsi(f(a[0]), n(a[1])) },
  atr: { args: ["len"], defaults: [14], scale: "range", doc: "Average true range, in price units", run: (s, a) => I.atr(s, n(a[0])) },
  highest: { mem: win, args: ["src", "len"], scale: "same", doc: "Highest value over the last n bars, current bar included", run: (_s, a) => I.highest(f(a[0]), n(a[1])) },
  lowest: { mem: win, args: ["src", "len"], scale: "same", doc: "Lowest value over the last n bars, current bar included", run: (_s, a) => I.lowest(f(a[0]), n(a[1])) },
  stdev: { mem: win, args: ["src", "len"], scale: "range", doc: "Standard deviation", run: (_s, a) => I.stdev(f(a[0]), n(a[1])) },
  change: { mem: win, args: ["src", "len"], defaults: [1], scale: "range", doc: "Value now minus n bars ago", run: (_s, a) => I.change(f(a[0]), n(a[1])) },
  roc: { mem: win, args: ["src", "len"], defaults: [10], scale: osc("ROC", 0), doc: "Percent change over n bars", run: (_s, a) => I.roc(f(a[0]), n(a[1])) },
  macd: { args: ["src", "len", "len"], defaults: [12, 26], scale: osc("MACD", 0), doc: "MACD line", run: (_s, a) => I.macd(f(a[0]), n(a[1]), n(a[2]), 9).line },
  macd_signal: { args: ["src", "len", "len", "len"], defaults: [12, 26, 9], scale: osc("MACD", 0), doc: "MACD signal line", run: (_s, a) => I.macd(f(a[0]), n(a[1]), n(a[2]), n(a[3])).signal },
  macd_hist: { args: ["src", "len", "len", "len"], defaults: [12, 26, 9], scale: osc("MACD", 0), doc: "MACD histogram", run: (_s, a) => I.macd(f(a[0]), n(a[1]), n(a[2]), n(a[3])).hist },
  bb_upper: { mem: win, args: ["src", "len", "num"], defaults: [20, 2], scale: "same", doc: "Upper Bollinger band", run: (_s, a) => I.bollinger(f(a[0]), n(a[1]), n(a[2])).upper },
  bb_lower: { mem: win, args: ["src", "len", "num"], defaults: [20, 2], scale: "same", doc: "Lower Bollinger band", run: (_s, a) => I.bollinger(f(a[0]), n(a[1]), n(a[2])).lower },
  stoch_k: { args: ["len", "len"], defaults: [14, 3], scale: osc("Stochastic", 20, 80), doc: "Stochastic %K, smoothed", run: (s, a) => I.stochK(s, n(a[0]), n(a[1])) },
  stoch_d: { args: ["len", "len", "len"], defaults: [14, 3, 3], scale: osc("Stochastic", 20, 80), doc: "Stochastic %D", run: (s, a) => I.sma(I.stochK(s, n(a[0]), n(a[1])), n(a[2])) },
  adx: { mem: (l) => 14 * l[0] + 60, args: ["len"], defaults: [14], scale: osc("ADX", 25), doc: "Trend strength, 0 to 100", run: (s, a) => I.dmi(s, n(a[0])).adx },
  plus_di: { args: ["len"], defaults: [14], scale: osc("ADX", 25), doc: "Positive directional index", run: (s, a) => I.dmi(s, n(a[0])).plus },
  minus_di: { args: ["len"], defaults: [14], scale: osc("ADX", 25), doc: "Negative directional index", run: (s, a) => I.dmi(s, n(a[0])).minus },
  supertrend: { args: ["num", "len"], defaults: [3, 10], scale: "price", doc: "Supertrend line", run: (s, a) => I.supertrend(s, n(a[0]), n(a[1])).line },
  supertrend_dir: { args: ["num", "len"], defaults: [3, 10], scale: osc("Supertrend direction", 0), doc: "1 in an uptrend, -1 in a downtrend", run: (s, a) => I.supertrend(s, n(a[0]), n(a[1])).dir },
  vwap: { args: [], scale: "price", doc: "Daily VWAP, resets at 00:00 UTC", run: (s) => I.vwap(s) },
  prev_day_high: { args: [], scale: "price", doc: "Previous UTC day's high", run: (s) => I.dayLevels(s).high },
  prev_day_low: { args: [], scale: "price", doc: "Previous UTC day's low", run: (s) => I.dayLevels(s).low },
  prev_day_close: { args: [], scale: "price", doc: "Previous UTC day's close", run: (s) => I.dayLevels(s).close },
  day_open: { args: [], scale: "price", doc: "Current UTC day's open", run: (s) => I.dayLevels(s).open },
  range_high: { noOn: true, args: ["clock", "clock", "zone"], defaults: ["utc"], scale: "price", doc: "High of a finished daily time window", run: (s, a) => I.windowRange(s, tfToMs(s.tf), n(a[0]), n(a[1]), a[2] as Zone).high },
  range_low: { noOn: true, args: ["clock", "clock", "zone"], defaults: ["utc"], scale: "price", doc: "Low of a finished daily time window", run: (s, a) => I.windowRange(s, tfToMs(s.tf), n(a[0]), n(a[1]), a[2] as Zone).low },
  abs: { args: ["src"], scale: "same", doc: "Absolute value", run: (_s, a) => f(a[0]).map(Math.abs) },
  min: { args: ["src", "src"], scale: "same", doc: "Smaller of two values", run: (_s, a) => f(a[0]).map((v, i) => Math.min(v, f(a[1])[i])) },
  max: { args: ["src", "src"], scale: "same", doc: "Larger of two values", run: (_s, a) => f(a[0]).map((v, i) => Math.max(v, f(a[1])[i])) },
  rising: { mem: win, args: ["src", "len"], defaults: [1], scale: "cond", doc: "True when the value rose on each of the last n bars", run: (_s, a) => streak(f(a[0]), n(a[1]), 1) },
  falling: { mem: win, args: ["src", "len"], defaults: [1], scale: "cond", doc: "True when the value fell on each of the last n bars", run: (_s, a) => streak(f(a[0]), n(a[1]), -1) },
  within: { mem: win, args: ["cond", "len"], scale: "cond", doc: "True when the condition held on any of the last n bars", run: (_s, a) => {
    const x = f(a[0]), len = n(a[1]);
    let last = -Infinity;
    return x.map((v, i) => { if (v === 1) last = i; return i - last < len ? 1 : 0; });
  } },
  // ---------- Building blocks for the indicators in macros.ts, usable on their own too
  iff: { args: ["cond", "src", "src"], scale: "same", doc: "First value while the condition holds, otherwise the second", run: (_s, a) => f(a[1]).map((v, i) => (f(a[0])[i] === 1 ? v : f(a[2])[i])) },
  cum: { args: ["src"], scale: "volume", doc: "Running total since the first bar", run: (_s, a) => X.cum(f(a[0])) },
  day_sum: { args: ["src"], scale: "volume", doc: "Running total since 00:00 UTC", noOn: true, mem: () => 0, run: (s, a) => X.daySum(s, f(a[0])) },
  sqrt: { args: ["src"], scale: "range", doc: "Square root", run: (_s, a) => f(a[0]).map(Math.sqrt) },
  log: { args: ["src"], scale: "range", doc: "Natural logarithm", run: (_s, a) => f(a[0]).map((v) => (v > 0 ? Math.log(v) : NaN)) },
  exp: { args: ["src"], scale: "range", doc: "e to the power of the value", run: (_s, a) => f(a[0]).map(Math.exp) },
  atan: { args: ["src"], scale: "range", doc: "Arc tangent, in radians", run: (_s, a) => f(a[0]).map(Math.atan) },
  bar_number: { args: [], scale: "range", doc: "Counts bars", run: (s) => Float64Array.from({ length: s.length }, (_, i) => i) },
  meandev: { args: ["src", "len"], scale: "range", doc: "Mean absolute deviation", mem: win, run: (_s, a) => X.meandev(f(a[0]), n(a[1])) },
  linreg: { args: ["src", "len", "back"], defaults: [0], scale: "same", doc: "Linear regression line, read n bars back", mem: win, run: (_s, a) => X.linreg(f(a[0]), n(a[1]), n(a[2])) },
  correlation: { args: ["src", "src", "len"], defaults: [20], scale: osc("Correlation", 0), doc: "Correlation of two values, -1 to 1", mem: win, run: (_s, a) => X.correlation(f(a[0]), f(a[1]), n(a[2])) },
  percentrank: { args: ["src", "len"], defaults: [100], scale: osc("Percent rank", 50), doc: "Share of the last n values that were not higher, 0 to 100", mem: win, run: (_s, a) => X.percentrank(f(a[0]), n(a[1])) },
  percentile: { args: ["src", "len", "num"], defaults: [50], scale: "same", doc: "Value below which this % of the last n bars lie", mem: win, run: (_s, a) => X.percentile(f(a[0]), n(a[1]), n(a[2])) },
  updown: { args: ["src"], scale: osc("Up/down length", 0), doc: "Bars in a row that rose (above 0) or fell (below 0)", mem: () => 100, run: (_s, a) => X.updown(f(a[0])) },
  high_age: { args: ["src", "len"], scale: osc("Bars since high"), doc: "Bars since the highest of the last n", mem: win, run: (_s, a) => X.age(f(a[0]), n(a[1]), 1) },
  low_age: { args: ["src", "len"], scale: osc("Bars since low"), doc: "Bars since the lowest of the last n", mem: win, run: (_s, a) => X.age(f(a[0]), n(a[1]), -1) },
  same_time_avg: { args: ["src", "len"], defaults: [10], scale: "same", doc: "Average at this time of day over the last n days", noOn: true, mem: () => 0, run: (s, a) => X.sameTime(s, f(a[0]), n(a[1])) },
  alma: { args: ["src", "len", "num", "num"], defaults: [0.85, 6], scale: "same", doc: "Arnaud Legoux moving average: length, offset, sigma", mem: win, run: (_s, a) => X.alma(f(a[0]), n(a[1]), n(a[2]), n(a[3])) },
  hamming: { args: ["src", "len"], scale: "same", doc: "Hamming moving average", mem: win, run: (_s, a) => X.hamming(f(a[0]), n(a[1])) },
  kama: { args: ["src", "len", "len", "len"], defaults: [10, 2, 30], scale: "same", doc: "Kaufman's adaptive moving average: length, fast, slow", mem: (l) => 200 + 10 * (l[0] + l[2]), run: (_s, a) => X.kama(f(a[0]), n(a[1]), n(a[2]), n(a[3])) },
  mcginley: { args: ["src", "len"], defaults: [14], scale: "same", doc: "McGinley Dynamic", mem: (l) => 200 + 12 * l[0], run: (_s, a) => X.mcginley(f(a[0]), n(a[1])) },
  rci: { args: ["src", "len"], defaults: [10], scale: osc("Rank correlation", -80, 80), doc: "Rank correlation index, -100 to 100", mem: win, run: (_s, a) => X.rci(f(a[0]), n(a[1])) },
  fisher: { args: ["len"], defaults: [9], scale: osc("Fisher", 0), doc: "Fisher transform", mem: (l) => 200 + l[0], run: (s, a) => X.fisher(s, n(a[0])) },
  psar: { args: ["num", "num", "num"], defaults: [0.02, 0.02, 0.2], scale: "price", doc: "Parabolic SAR: start, step, maximum", mem: () => 600, run: (s, a) => X.psar(s, n(a[0]), n(a[1]), n(a[2])) },
  volatility_stop: { args: ["len", "num"], defaults: [20, 2], scale: "price", doc: "Volatility stop: ATR length, multiplier", mem: (l) => 600 + 8 * l[0], run: (s, a) => X.vstop(s, n(a[0]), n(a[1])) },
  swing_high: { args: ["len", "len"], defaults: [5, 5], scale: "price", doc: "Last swing high: bars before it, bars after it. Known once the bars after it have closed", mem: swing, run: (s, a) => X.pivot(s.h, n(a[0]), n(a[1]), 1) },
  swing_low: { args: ["len", "len"], defaults: [5, 5], scale: "price", doc: "Last swing low: bars before it, bars after it. Known once the bars after it have closed", mem: swing, run: (s, a) => X.pivot(s.l, n(a[0]), n(a[1]), -1) },
  auto_resistance: { args: ["len", "len"], defaults: [10, 10], scale: "price", doc: "Trend line through the last two swing highs, redrawn as new ones form", mem: (l) => 3 * swing(l), run: (s, a) => X.trendline(s.h, n(a[0]), n(a[1]), 1) },
  auto_support: { args: ["len", "len"], defaults: [10, 10], scale: "price", doc: "Trend line through the last two swing lows, redrawn as new ones form", mem: (l) => 3 * swing(l), run: (s, a) => X.trendline(s.l, n(a[0]), n(a[1]), -1) },
  zigzag_high: { args: ["num"], defaults: [5], scale: "price", doc: "Latest swing high of at least n %", mem: () => 3000, run: (s, a) => X.zigzag(s, n(a[0]), 1) },
  zigzag_low: { args: ["num"], defaults: [5], scale: "price", doc: "Latest swing low of at least n %", mem: () => 3000, run: (s, a) => X.zigzag(s, n(a[0]), -1) },
  zigzag_dir: { args: ["num"], defaults: [5], scale: osc("Zigzag direction", 0), doc: "1 while the zigzag points up, -1 while it points down", mem: () => 3000, run: (s, a) => X.zigzag(s, n(a[0]), 0) },
  bull_divergence: { args: ["src", "len", "len"], defaults: [5, 5], scale: "cond", doc: "Price made a lower low but this oscillator a higher one, for example bull_divergence(rsi(14))", mem: (l) => 80 + 3 * swing(l), run: (s, a) => X.divergence(s, f(a[0]), n(a[1]), n(a[2]), -1) },
  bear_divergence: { args: ["src", "len", "len"], defaults: [5, 5], scale: "cond", doc: "Price made a higher high but this oscillator a lower one", mem: (l) => 80 + 3 * swing(l), run: (s, a) => X.divergence(s, f(a[0]), n(a[1]), n(a[2]), 1) },
  // ---------- Price action
  bull_fvg_top: { args: ["num"], defaults: [0.1], scale: "price", doc: "Top of the newest open bullish fair value gap. Setting: smallest gap as a share of ATR", mem: () => 300, run: (s, a) => M.gaps(s, n(a[0]), 0) },
  bull_fvg_bottom: { args: ["num"], defaults: [0.1], scale: "price", doc: "Bottom of the newest open bullish fair value gap", mem: () => 300, run: (s, a) => M.gaps(s, n(a[0]), 1) },
  bear_fvg_top: { args: ["num"], defaults: [0.1], scale: "price", doc: "Top of the newest open bearish fair value gap", mem: () => 300, run: (s, a) => M.gaps(s, n(a[0]), 2) },
  bear_fvg_bottom: { args: ["num"], defaults: [0.1], scale: "price", doc: "Bottom of the newest open bearish fair value gap", mem: () => 300, run: (s, a) => M.gaps(s, n(a[0]), 3) },
  new_bull_fvg: { args: ["num"], defaults: [0.1], scale: "cond", doc: "A bullish fair value gap formed on this bar", mem: () => 300, run: (s, a) => M.gaps(s, n(a[0]), 4) },
  new_bear_fvg: { args: ["num"], defaults: [0.1], scale: "cond", doc: "A bearish fair value gap formed on this bar", mem: () => 300, run: (s, a) => M.gaps(s, n(a[0]), 5) },
  inverse_fvg_up: { args: ["num"], defaults: [0.1], scale: "cond", doc: "A candle closed above a bearish fair value gap, turning it into support", mem: () => 300, run: (s, a) => M.gaps(s, n(a[0]), 6) },
  inverse_fvg_down: { args: ["num"], defaults: [0.1], scale: "cond", doc: "A candle closed below a bullish fair value gap, turning it into resistance", mem: () => 300, run: (s, a) => M.gaps(s, n(a[0]), 7) },
  bull_ob_top: { args: ["len", "len"], defaults: [3, 3], scale: "price", doc: "Top of the newest open bullish order block. Settings: bars either side of a swing", mem: () => 400, run: (s, a) => M.blocks(s, n(a[0]), n(a[1]), 0) },
  bull_ob_bottom: { args: ["len", "len"], defaults: [3, 3], scale: "price", doc: "Bottom of the newest open bullish order block", mem: () => 400, run: (s, a) => M.blocks(s, n(a[0]), n(a[1]), 1) },
  bear_ob_top: { args: ["len", "len"], defaults: [3, 3], scale: "price", doc: "Top of the newest open bearish order block", mem: () => 400, run: (s, a) => M.blocks(s, n(a[0]), n(a[1]), 2) },
  bear_ob_bottom: { args: ["len", "len"], defaults: [3, 3], scale: "price", doc: "Bottom of the newest open bearish order block", mem: () => 400, run: (s, a) => M.blocks(s, n(a[0]), n(a[1]), 3) },
  value_when: { args: ["cond", "src"], scale: "same", doc: "The value on the last bar where the condition held", mem: () => 700, run: (_s, a) => M.valueWhen(f(a[0]), f(a[1])) },
  lowest_since: { args: ["cond", "src"], scale: "same", doc: "Lowest value since the condition last became true", mem: () => 700, run: (_s, a) => M.since(f(a[0]), f(a[1]), -1) },
  highest_since: { args: ["cond", "src"], scale: "same", doc: "Highest value since the condition last became true", mem: () => 700, run: (_s, a) => M.since(f(a[0]), f(a[1]), 1) },
  first_since: { args: ["cond", "cond"], scale: "cond", doc: "True only the first time the second condition holds after the first became true: one signal per setup", mem: () => 700, run: (_s, a) => M.firstSince(f(a[0]), f(a[1])) },
  next_up: { args: ["src", "src"], scale: "same", doc: "The nearer of two levels above price", mem: () => 0, run: (s, a) => M.nextLevel(s, f(a[0]), f(a[1]), 1) },
  next_down: { args: ["src", "src"], scale: "same", doc: "The nearer of two levels below price", mem: () => 0, run: (s, a) => M.nextLevel(s, f(a[0]), f(a[1]), -1) },
  // ---------- Drawings
  line: { args: ["time", "val", "time", "val", "time"], defaults: [0], scale: "price", doc: "A drawn line through two points, carried on to the right. Counts from its last point", noOn: true, mem: () => 0, run: (s, a) => X.line(s, n(a[0]), n(a[1]), n(a[2]), n(a[3]), n(a[4])) },
  level: { args: ["time", "val"], scale: "price", doc: "A drawn price level, counted from this time on", noOn: true, mem: () => 0, run: (s, a) => X.level(s, n(a[0]), n(a[1])) },
  avwap: { args: ["time"], scale: "price", doc: "VWAP anchored at this time", noOn: true, mem: () => 0, run: (s, a) => X.avwap(s, n(a[0])) },
  after: { args: ["time"], scale: "cond", doc: "True from this time on", noOn: true, mem: () => 0, run: (s, a) => X.after(s, n(a[0])) },
  ...MACROS,
};
/** Functions that hold points someone placed on one market's chart. */
export const DRAWN = new Set(["line", "level", "avwap", "after"]);

function streak(x: Float64Array, len: number, sign: number): Float64Array {
  let run = 0;
  return x.map((v, i) => { run = i > 0 && sign * (v - x[i - 1]) > 0 ? run + 1 : 0; return run >= len ? 1 : 0; });
}

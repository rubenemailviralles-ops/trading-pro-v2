import { FUNCTIONS, compile, moment, type FnDef, seriesFromBars, DemoMarket, DEMO_SYMBOLS, type Bar, type BarSeries, type CompiledStrategy, type Timeframe } from "../src/index";

export function strat(src: string): CompiledStrategy {
  const r = compile(src);
  if (!r.ok) throw new Error(r.errors.map((e) => `${e.line}: ${e.message}`).join("\n"));
  return r.strategy;
}
const demo = new DemoMarket(DEMO_SYMBOLS["SIM-NAS100"]);
export const market = (tf: Timeframe, days = 60): BarSeries =>
  seriesFromBars("SIM", tf, demo.bars(tf, Date.UTC(2025, 1, 1), Date.UTC(2025, 1, 1) + days * 86_400_000));

/** Bars from [o,h,l,c] rows, 1h apart. */
export function bars(rows: [number, number, number, number][], start = Date.UTC(2025, 0, 6)): BarSeries {
  return seriesFromBars("T", "1h", rows.map(([o, h, l, c], i): Bar => ({ t: start + i * 3_600_000, o, h, l, c, v: 1 })));
}

/** One call of every function in the language, with settings that make sense, for tests that go through all of them. */
export function everyCall(start: number, fns: Record<string, FnDef> = FUNCTIONS): { e: string; cond: boolean }[] {
  const at = (days: number) => `"${moment(start + days * 86_400_000)}"`;
  const own: Record<string, string> = {
    range_high: "08:00, 11:00, newyork", range_low: "22:00, 03:00, tokyo", abs: "close - open", min: "close, ema(9)", max: "close, ema(9)", rising: "close, 2", falling: "close, 2", within: "close > open, 3",
    iff: "close > open, high, low", sqrt: "close", log: "close", exp: "(close / open) - 1", atan: "close - open", correlation: "close, volume, 20", linreg: "close, 14, 2", percentile: "close, 9, 30", updown: "close", swing_high: "4, 3", swing_low: "4, 3",
    auto_resistance: "4, 4", auto_support: "4, 4", zigzag_high: "1.5", zigzag_low: "1.5", zigzag_dir: "1.5", auto_fib: "0.618, 1.5", bull_divergence: "rsi(14), 3, 3", bear_divergence: "rsi(14), 3, 3", day_sum: "volume", cum: "close - open",
    line: `${at(2)}, 100, ${at(4)}, 112.5, ${at(5)}`, level: `${at(3)}, 123.25`, avwap: at(1.5), after: at(6), env_upper: "close, 20, 3", env_lower: "close, 20, 3",
  };
  Object.assign(own, { value_when: "close > open, high", lowest_since: "close crosses above ema(20), low", highest_since: "close crosses above ema(20), high", first_since: "close crosses above ema(20), close < open", next_up: "swing_high(4, 3), highest(high, 50)", next_down: "swing_low(4, 3), lowest(low, 50)", followed: "close crosses above ema(20), close < open, 12", sweep_low: "swing_low(4, 3), 24", sweep_high: "swing_high(4, 3), 24" });
  return Object.entries(fns).map(([n, d]) => {
    const base = d.args.length - (d.defaults?.length ?? 0), given = d.args.map((a, i) => (i >= base ? String(d.defaults![i - base]) : a === "src" ? "close" : a === "cond" ? "close > open" : a === "num" ? "2" : "14"));
    return { e: `${n}(${own[n] ?? given.join(", ")})`, cond: d.scale === "cond" };
  });
}
/** Needs more history than a short test has. */
export const LONG_ONES = /^year_/;

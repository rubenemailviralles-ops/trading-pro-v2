/**
 * Indicators written in the rule language itself. The text is expanded into the basic functions before anything runs
 * or is exported, so TradingView, MetaTrader and cTrader get them without a second version that could differ.
 * `a` stands for the price the indicator is applied to; the other parameters are plain numbers.
 */
import type { Arg, FnDef, Scale } from "./functions";

type N = number;
const osc = (pane: string, ...levels: number[]): Scale => ({ pane, levels });
const m = (args: Arg[], defaults: (number | string)[], scale: FnDef["scale"], doc: string, text: (...n: N[]) => string, noOn = false): FnDef => ({ args, defaults, scale, doc, noOn, text: (all) => text(...all.filter((x): x is number => typeof x === "number")) });
const SL: Arg[] = ["src", "len"], half = (n: N) => Math.max(1, Math.floor(n / 2));
const STOCH = (x: string, n: N) => `iff(highest(${x}, ${n}) == lowest(${x}, ${n}), 50, 100 * (${x} - lowest(${x}, ${n})) / (highest(${x}, ${n}) - lowest(${x}, ${n})))`;
const SWMA = (x: string) => `((${x}) + 2 * (${x})[1] + 2 * (${x})[2] + (${x})[3]) / 6`;
const SIGNED = "iff(close > close[1], volume, iff(close < close[1], -volume, 0))", ADL = "cum(iff(high == low, 0, (2 * close - low - high) / (high - low) * volume))";
const KVO = "iff(hlc3 >= hlc3[1], volume, -volume)", TSI = (l: N, s: N) => `100 * ema(ema(change(a, 1), ${l}), ${s}) / ema(ema(abs(change(a, 1)), ${l}), ${s})`;
const KST = "sma(roc(a, 10), 10) + 2 * sma(roc(a, 15), 10) + 3 * sma(roc(a, 20), 10) + 4 * sma(roc(a, 30), 15)";
const RANGE = "(prev_day_high() - prev_day_low())", PP = "((prev_day_high() + prev_day_low() + prev_day_close()) / 3)";
const SMI = (n: N, s: N) => `200 * ema(ema(close - (highest(high, ${n}) + lowest(low, ${n})) / 2, ${s}), ${s}) / ema(ema(highest(high, ${n}) - lowest(low, ${n}), ${s}), ${s})`;
const SE = (n: N) => `stdev(a, ${n}) * sqrt(max(0, 1 - correlation(a, bar_number(), ${n}) * correlation(a, bar_number(), ${n})) * ${n} / ${Math.max(1, n - 2)})`;
const FIRST = (n: N, k: N, up: boolean) => (up ? `highest(high, ${n}) - ${k} * atr(${n})` : `lowest(low, ${n}) + ${k} * atr(${n})`);
const VAR = "sqrt(max(0, day_sum(volume * hlc3 * hlc3) / day_sum(volume) - vwap() * vwap()))";
const pivot = (name: string, up: boolean, n: number, text: string) => [name, m([], [], "price", `Pivot point ${up ? "resistance" : "support"} ${n}, from the previous UTC day`, () => text, true)] as const;

export const MACROS: Record<string, FnDef> = {
  // Moving averages
  dema: m(SL, [], "same", "Double exponential moving average", (n) => `2 * ema(a, ${n}) - ema(ema(a, ${n}), ${n})`),
  tema: m(SL, [], "same", "Triple exponential moving average", (n) => `3 * ema(a, ${n}) - 3 * ema(ema(a, ${n}), ${n}) + ema(ema(ema(a, ${n}), ${n}), ${n})`),
  hma: m(SL, [], "same", "Hull moving average", (n) => `wma(2 * wma(a, ${half(n)}) - wma(a, ${n}), ${Math.max(1, Math.floor(Math.sqrt(n)))})`),
  vwma: m(SL, [], "same", "Volume-weighted moving average", (n) => `sma(a * volume, ${n}) / sma(volume, ${n})`),
  smma: m(SL, [], "same", "Smoothed moving average", (n) => `rma(a, ${n})`),
  lsma: m(SL, [], "same", "Least squares moving average", (n) => `linreg(a, ${n}, 0)`),
  michaels_fast: m(["len"], [12], "price", "Michael's Bands: the fast 12 EMA", (n) => `ema(close, ${n})`),
  michaels_slow: m(["len"], [21], "price", "Michael's Bands: the slow 21 EMA", (n) => `ema(close, ${n})`),
  michaels_top: m(["len", "len"], [12, 21], "price", "Michael's Bands: whichever EMA is higher", (f, s) => `max(ema(close, ${f}), ema(close, ${s}))`),
  michaels_bottom: m(["len", "len"], [12, 21], "price", "Michael's Bands: whichever EMA is lower", (f, s) => `min(ema(close, ${f}), ema(close, ${s}))`),
  michaels_trend: m(["len", "len"], [12, 21], osc("Michael's trend", 0), "1 while Michael's Bands are green, -1 while they are red", (f, s) => `iff(ema(close, ${f}) >= ema(close, ${s}), 1, -1)`),
  // Bands and channels
  bb_mid: m(SL, [20], "same", "Middle Bollinger band", (n) => `sma(a, ${n})`),
  bb_percent: m(["src", "len", "num"], [20, 2], osc("Bollinger %B", 0, 1), "Where price sits between the Bollinger bands: 0 lower, 1 upper", (n, k) => `(a - bb_lower(a, ${n}, ${k})) / (bb_upper(a, ${n}, ${k}) - bb_lower(a, ${n}, ${k}))`),
  bb_width: m(["src", "len", "num"], [20, 2], osc("Bollinger width"), "Bollinger band width, % of the middle band", (n, k) => `100 * (bb_upper(a, ${n}, ${k}) - bb_lower(a, ${n}, ${k})) / sma(a, ${n})`),
  bb_trend: m(["src", "len", "len", "num"], [20, 50, 2], osc("BBTrend", 0), "BBTrend: short bands compared with long bands", (s, l, k) => `100 * (abs(bb_lower(a, ${s}, ${k}) - bb_lower(a, ${l}, ${k})) - abs(bb_upper(a, ${s}, ${k}) - bb_upper(a, ${l}, ${k}))) / sma(a, ${s})`),
  kc_upper: m(["src", "len", "num", "len"], [20, 2, 10], "same", "Upper Keltner channel", (n, k, r) => `ema(a, ${n}) + ${k} * atr(${r})`),
  kc_lower: m(["src", "len", "num", "len"], [20, 2, 10], "same", "Lower Keltner channel", (n, k, r) => `ema(a, ${n}) - ${k} * atr(${r})`),
  dc_upper: m(["len"], [20], "price", "Donchian channel high, current bar included", (n) => `highest(high, ${n})`),
  dc_lower: m(["len"], [20], "price", "Donchian channel low, current bar included", (n) => `lowest(low, ${n})`),
  dc_mid: m(["len"], [20], "price", "Middle of the Donchian channel", (n) => `(highest(high, ${n}) + lowest(low, ${n})) / 2`),
  env_upper: m(["src", "len", "num"], [20, 10], "same", "Upper envelope, % above the average", (n, p) => `sma(a, ${n}) * ${1 + p / 100}`),
  env_lower: m(["src", "len", "num"], [20, 10], "same", "Lower envelope, % below the average", (n, p) => `sma(a, ${n}) * ${1 - p / 100}`),
  se_upper: m(["src", "len", "num"], [21, 2], "same", "Upper standard error band", (n, k) => `linreg(a, ${n}, 0) + ${k} * ${SE(n)}`),
  se_lower: m(["src", "len", "num"], [21, 2], "same", "Lower standard error band", (n, k) => `linreg(a, ${n}, 0) - ${k} * ${SE(n)}`),
  vwap_upper: m(["num"], [1], "price", "VWAP plus n standard deviations", (k) => `vwap() + ${k} * ${VAR}`),
  vwap_lower: m(["num"], [1], "price", "VWAP minus n standard deviations", (k) => `vwap() - ${k} * ${VAR}`),
  twap: m([], [], "price", "Time-weighted average price, resets at 00:00 UTC", () => "day_sum(ohlc4) / day_sum(close / close)"),
  // Trend
  ichi_conversion: m(["len"], [9], "price", "Ichimoku conversion line", (n) => `(highest(high, ${n}) + lowest(low, ${n})) / 2`),
  ichi_base: m(["len"], [26], "price", "Ichimoku base line", (n) => `(highest(high, ${n}) + lowest(low, ${n})) / 2`),
  ichi_span_a: m(["len", "len", "len"], [9, 26, 26], "price", "Ichimoku leading span A, as drawn at the current bar", (c, b, d) => `((ichi_conversion(${c}) + ichi_base(${b})) / 2)[${d - 1}]`),
  ichi_span_b: m(["len", "len"], [52, 26], "price", "Ichimoku leading span B, as drawn at the current bar", (n, d) => `ichi_base(${n})[${d - 1}]`),
  cloud_top: m([], [], "price", "Top of the Ichimoku cloud", () => "max(ichi_span_a(9, 26, 26), ichi_span_b(52, 26))"),
  cloud_bottom: m([], [], "price", "Bottom of the Ichimoku cloud", () => "min(ichi_span_a(9, 26, 26), ichi_span_b(52, 26))"),
  gator_jaw: m([], [], "price", "Williams Alligator jaw (13, 8)", () => "rma(hl2, 13)[8]"),
  gator_teeth: m([], [], "price", "Williams Alligator teeth (8, 5)", () => "rma(hl2, 8)[5]"),
  gator_lips: m([], [], "price", "Williams Alligator lips (5, 3)", () => "rma(hl2, 5)[3]"),
  aroon_up: m(["len"], [14], osc("Aroon", 30, 70), "Aroon up, 0 to 100", (n) => `100 * (${n} - high_age(high, ${n + 1})) / ${n}`),
  aroon_down: m(["len"], [14], osc("Aroon", 30, 70), "Aroon down, 0 to 100", (n) => `100 * (${n} - low_age(low, ${n + 1})) / ${n}`),
  aroon_osc: m(["len"], [14], osc("Aroon oscillator", 0), "Aroon up minus Aroon down", (n) => `aroon_up(${n}) - aroon_down(${n})`),
  vortex_up: m(["len"], [14], osc("Vortex", 1), "Vortex VI+", (n) => `sma(abs(high - low[1]), ${n}) / sma(tr(), ${n})`),
  vortex_down: m(["len"], [14], osc("Vortex", 1), "Vortex VI-", (n) => `sma(abs(low - high[1]), ${n}) / sma(tr(), ${n})`),
  chandelier_long: m(["len", "num"], [22, 3], "price", "Chandelier exit for longs", (n, k) => FIRST(n, k, true)),
  chandelier_short: m(["len", "num"], [22, 3], "price", "Chandelier exit for shorts", (n, k) => FIRST(n, k, false)),
  kroll_long: m(["len", "num", "len"], [10, 1, 9], "price", "Chande Kroll stop for longs", (p, k, q) => `lowest(${FIRST(p, k, false)}, ${q})`),
  kroll_short: m(["len", "num", "len"], [10, 1, 9], "price", "Chande Kroll stop for shorts", (p, k, q) => `highest(${FIRST(p, k, true)}, ${q})`),
  linreg_slope: m(SL, [14], osc("Regression slope", 0), "Slope of the regression line per bar", (n) => `linreg(a, ${n}, 0) - linreg(a, ${n}, 1)`),
  trend_strength: m(SL, [14], osc("Trend strength", 0), "Trend strength index: -1 a straight fall, 1 a straight rise", (n) => `correlation(a, bar_number(), ${n})`),
  chop: m(["len"], [14], osc("Choppiness", 38.2, 61.8), "Choppiness index: high is sideways, low is trending", (n) => `100 * log(sma(tr(), ${n}) * ${n} / (highest(high, ${n}) - lowest(low, ${n}))) / ${Math.log(Math.max(2, n))}`),
  chop_zone: m([], [], osc("Chop zone", -5, 5), "Angle of the 34 EMA in degrees, as used by Chop Zone", () => "57.29577951308232 * atan((ema(close, 34) - ema(close, 34)[1]) / hlc3 * 25 / (highest(high, 30) - lowest(low, 30)) * lowest(low, 30))"),
  // Momentum
  cci: m(SL, [20], osc("CCI", -100, 100), "Commodity channel index. Write cci(hlc3, 20) for the usual one", (n) => `(a - sma(a, ${n})) / (0.015 * meandev(a, ${n}))`),
  mom: m(SL, [10], osc("Momentum", 0), "Momentum: price now minus n bars ago", (n) => `change(a, ${n})`),
  williams_r: m(["len"], [14], osc("Williams %R", -80, -20), "Williams %R, -100 to 0", (n) => `100 * (close - highest(high, ${n})) / (highest(high, ${n}) - lowest(low, ${n}))`),
  stochrsi_k: m(["src", "len", "len", "len"], [14, 14, 3], osc("Stochastic RSI", 20, 80), "Stochastic RSI %K", (r, n, k) => `sma(${STOCH(`rsi(a, ${r})`, n)}, ${k})`),
  stochrsi_d: m(["src", "len", "len", "len", "len"], [14, 14, 3, 3], osc("Stochastic RSI", 20, 80), "Stochastic RSI %D", (r, n, k, d) => `sma(stochrsi_k(a, ${r}, ${n}, ${k}), ${d})`),
  smi: m(["len", "len"], [10, 3], osc("SMI", -40, 40), "Stochastic momentum index", (n, s) => SMI(n, s)),
  smi_signal: m(["len", "len", "len"], [10, 3, 3], osc("SMI", -40, 40), "Stochastic momentum index signal", (n, s, g) => `ema(smi(${n}, ${s}), ${g})`),
  ao: m([], [], osc("Awesome oscillator", 0), "Awesome oscillator", () => "sma(hl2, 5) - sma(hl2, 34)"),
  ac: m([], [], osc("Accelerator", 0), "Accelerator oscillator", () => "ao() - sma(ao(), 5)"),
  cmo: m(SL, [9], osc("Chande momentum", -50, 50), "Chande momentum oscillator", (n) => `100 * sma(change(a, 1), ${n}) / sma(abs(change(a, 1)), ${n})`),
  trix: m(SL, [18], osc("TRIX", 0), "TRIX", (n) => `10000 * change(ema(ema(ema(log(a), ${n}), ${n}), ${n}), 1)`),
  tsi: m(["src", "len", "len"], [25, 13], osc("TSI", 0), "True strength index. Also SMI Ergodic with 20, 5", (l, s) => TSI(l, s)),
  tsi_signal: m(["src", "len", "len", "len"], [25, 13, 13], osc("TSI", 0), "True strength index signal", (l, s, g) => `ema(tsi(a, ${l}, ${s}), ${g})`),
  uo: m(["len", "len", "len"], [7, 14, 28], osc("Ultimate oscillator", 30, 70), "Ultimate oscillator", (a, b, c) => { const v = (n: N) => `sma(close - min(low, close[1]), ${n}) / sma(tr(), ${n})`; return `100 * (4 * ${v(a)} + 2 * ${v(b)} + ${v(c)}) / 7`; }),
  crsi: m(["src", "len", "len", "len"], [3, 2, 100], osc("Connors RSI", 30, 70), "Connors RSI", (r, u, p) => `(rsi(a, ${r}) + rsi(updown(a), ${u}) + percentrank(roc(a, 1), ${p})) / 3`),
  coppock: m(["src", "len", "len", "len"], [10, 14, 11], osc("Coppock", 0), "Coppock curve", (w, l, s) => `wma(roc(a, ${l}) + roc(a, ${s}), ${w})`),
  kst: m(["src"], ["close"], osc("KST", 0), "Know sure thing", () => KST),
  kst_signal: m(["src"], ["close"], osc("KST", 0), "Know sure thing signal", () => "sma(kst(a), 9)"),
  special_k: m(["src"], ["close"], osc("Special K", 0), "Pring's Special K. Needs over 700 bars", () => `${KST} + sma(roc(a, 40), 50) + 2 * sma(roc(a, 65), 65) + 3 * sma(roc(a, 75), 75) + 4 * sma(roc(a, 100), 100) + sma(roc(a, 195), 130) + 2 * sma(roc(a, 265), 130) + 3 * sma(roc(a, 390), 130) + 4 * sma(roc(a, 530), 195)`),
  dpo: m(SL, [21], osc("DPO", 0), "Detrended price oscillator", (n) => `a - sma(a, ${n})[${half(n) + 1}]`),
  ppo: m(["src", "len", "len"], [12, 26], osc("PPO", 0), "Percentage price oscillator", (f, s) => `100 * (ema(a, ${f}) - ema(a, ${s})) / ema(a, ${s})`),
  ppo_signal: m(["src", "len", "len", "len"], [12, 26, 9], osc("PPO", 0), "Percentage price oscillator signal", (f, s, g) => `ema(ppo(a, ${f}, ${s}), ${g})`),
  pmo: m(["src", "len", "len"], [35, 20], osc("PMO", 0), "Price momentum oscillator", (l, s) => `ema(10 * ema(roc(a, 1), ${Math.max(1, l - 1)}), ${Math.max(1, s - 1)})`),
  pmo_signal: m(["src", "len", "len", "len"], [35, 20, 10], osc("PMO", 0), "Price momentum oscillator signal", (l, s, g) => `ema(pmo(a, ${l}, ${s}), ${g})`),
  vigor: m(["len"], [10], osc("Relative vigor", 0), "Relative vigor index", (n) => `sma(${SWMA("close - open")}, ${n}) / sma(${SWMA("high - low")}, ${n})`),
  vigor_signal: m(["len"], [10], osc("Relative vigor", 0), "Relative vigor index signal", (n) => SWMA(`vigor(${n})`)),
  fisher_signal: m(["len"], [9], osc("Fisher", 0), "Fisher transform trigger line", (n) => `fisher(${n})[1]`),
  bop: m([], [], osc("Balance of power", 0), "Balance of power", () => "(close - open) / (high - low)"),
  bull_power: m(["len"], [13], osc("Bull bear power", 0), "High minus the EMA", (n) => `high - ema(close, ${n})`),
  bear_power: m(["len"], [13], osc("Bull bear power", 0), "Low minus the EMA", (n) => `low - ema(close, ${n})`),
  bb_power: m(["len"], [13], osc("Bull bear power", 0), "Bull and bear power added together", (n) => `high + low - 2 * ema(close, ${n})`),
  majority: m(SL, [14], osc("Majority rule", 50), "Share of the last n bars that rose, 0 to 100", (n) => `100 * sma(iff(a > a[1], 1, 0), ${n})`),
  ad_ratio: m(["len"], [9], osc("Rises to falls", 1), "Rising bars divided by falling bars", (n) => `sma(iff(close > close[1], 1, 0), ${n}) / sma(iff(close < close[1], 1, 0), ${n})`),
  // Volume
  obv: m([], [], osc("OBV"), "On balance volume", () => `cum(${SIGNED})`),
  net_volume: m([], [], osc("Net volume", 0), "Volume, counted negative on falling bars", () => SIGNED),
  adl: m([], [], osc("Accumulation/distribution"), "Accumulation/distribution line", () => ADL),
  cmf: m(["len"], [20], osc("Chaikin money flow", 0), "Chaikin money flow", (n) => `sma(iff(high == low, 0, (2 * close - low - high) / (high - low) * volume), ${n}) / sma(volume, ${n})`),
  chaikin_osc: m(["len", "len"], [3, 10], osc("Chaikin oscillator", 0), "Chaikin oscillator", (f, s) => `ema(${ADL}, ${f}) - ema(${ADL}, ${s})`),
  mfi: m(["len"], [14], osc("Money flow", 20, 80), "Money flow index, 0 to 100", (n) => `100 * sma(iff(hlc3 > hlc3[1], hlc3 * volume, 0), ${n}) / (sma(iff(hlc3 > hlc3[1], hlc3 * volume, 0), ${n}) + sma(iff(hlc3 < hlc3[1], hlc3 * volume, 0), ${n}))`),
  efi: m(["len"], [13], osc("Force index", 0), "Elder's force index", (n) => `ema(change(close, 1) * volume, ${n})`),
  eom: m(["len"], [14], osc("Ease of movement", 0), "Ease of movement", (n) => `sma(iff(volume > 0, 10000 * change(hl2, 1) * (high - low) / volume, 0), ${n})`),
  klinger: m(["len", "len"], [34, 55], osc("Klinger", 0), "Klinger oscillator", (f, s) => `ema(${KVO}, ${f}) - ema(${KVO}, ${s})`),
  klinger_signal: m(["len", "len", "len"], [34, 55, 13], osc("Klinger", 0), "Klinger signal", (f, s, g) => `ema(klinger(${f}, ${s}), ${g})`),
  nvi: m([], [], osc("Volume indexes"), "Negative volume index", () => "exp(cum(iff(volume < volume[1], log(close / close[1]), 0)))"),
  pvi: m([], [], osc("Volume indexes"), "Positive volume index", () => "exp(cum(iff(volume > volume[1], log(close / close[1]), 0)))"),
  pvt: m([], [], osc("Price volume trend"), "Price volume trend", () => "cum((close - close[1]) / close[1] * volume)"),
  volume_osc: m(["len", "len"], [5, 10], osc("Volume oscillator", 0), "Volume oscillator, %", (f, s) => `100 * (ema(volume, ${f}) - ema(volume, ${s})) / ema(volume, ${s})`),
  pvo: m(["len", "len"], [12, 26], osc("PVO", 0), "Percentage volume oscillator", (f, s) => `volume_osc(${f}, ${s})`),
  rel_volume: m(["len"], [10], osc("Relative volume", 1), "Volume compared with the same time on the last n days", (n) => `volume / same_time_avg(volume, ${n})`),
  // Volatility
  tr: m([], [], "range", "True range of this bar", () => "atr(1)"),
  adr: m(["len"], [14], "range", "Average daily range over finished days", (n) => `sma(high - low, ${n}) on 1d`, true),
  hv: m(SL, [10], osc("Historical volatility"), "Historical volatility, % a year", (n) => `100 * stdev(log(a / a[1]), ${n}) * ${Math.sqrt(365)}`),
  gk_vol: m(["len"], [10], osc("O-H-L-C volatility"), "Volatility from open, high, low and close, % a year", (n) => `100 * sqrt(max(0, sma(0.5 * log(high / low) * log(high / low) - ${2 * Math.LN2 - 1} * log(close / open) * log(close / open), ${n})) * 365)`),
  chaikin_vol: m(["len", "len"], [10, 10], osc("Chaikin volatility", 0), "Chaikin volatility", (n, r) => `roc(ema(high - low, ${n}), ${r})`),
  mass: m(["len"], [10], osc("Mass index", 26.5, 27), "Mass index", (n) => `${n} * sma(ema(high - low, 9) / ema(ema(high - low, 9), 9), ${n})`),
  volatility_index: m(["src", "len", "len"], [10, 14], osc("Relative volatility", 20, 80), "Relative volatility index", (n, k) => `100 * ema(stdev(a, ${n}) * iff(change(a, 1) <= 0, 0, 1), ${k}) / (ema(stdev(a, ${n}) * iff(change(a, 1) <= 0, 0, 1), ${k}) + ema(stdev(a, ${n}) * iff(change(a, 1) > 0, 0, 1), ${k}))`),
  ulcer: m(SL, [14], osc("Ulcer index"), "Ulcer index", (n) => `sqrt(sma((100 * (a - highest(a, ${n})) / highest(a, ${n})) * (100 * (a - highest(a, ${n})) / highest(a, ${n})), ${n}))`),
  std_error: m(SL, [14], "range", "Standard error around the regression line", (n) => SE(n)),
  median: m(SL, [3], "same", "Middle value of the last n bars", (n) => `percentile(a, ${n}, 50)`),
  asi: m(["num"], [10], osc("Accumulative swing index"), "Accumulative swing index", (T) => { const A = "abs(high - close[1])", B = "abs(low - close[1])", C = "(high - low)", D = "abs(close[1] - open[1])", R = `iff(${A} >= ${B} and ${A} >= ${C}, ${A} - 0.5 * ${B} + 0.25 * ${D}, iff(${B} >= ${A} and ${B} >= ${C}, ${B} - 0.5 * ${A} + 0.25 * ${D}, ${C} + 0.25 * ${D}))`; return `cum(iff(${R} == 0, 0, 50 * (close - close[1] + 0.5 * (close - open) + 0.25 * (close[1] - open[1])) / ${R} * max(${A}, ${B}) / ${T}))`; }),
  // Price action
  followed: m(["cond", "cond", "len"], [50], "cond", "The second condition holds now, and the first held earlier, within the last n bars", (n) => `b and within(a, ${n})[1]`),
  sweep_low: m(["src", "len"], [24], "cond", "Liquidity sweep: price dipped below this level and closed back above it, after trading above it within n bars", (n) => `close > a and (low < a or close[1] < a) and highest(close, ${n})[1] > a`),
  sweep_high: m(["src", "len"], [24], "cond", "Liquidity sweep: price poked above this level and closed back below it, after trading below it within n bars", (n) => `close < a and (high > a or close[1] > a) and lowest(close, ${n})[1] < a`),
  bos_up: m(["len", "len"], [2, 2], "cond", "Break of structure up: a close above the last swing high. Settings: bars either side of a swing", (l, r) => `close crosses above swing_high(${l}, ${r})`),
  bos_down: m(["len", "len"], [2, 2], "cond", "Break of structure down: a close below the last swing low", (l, r) => `close crosses below swing_low(${l}, ${r})`),
  in_bull_fvg: m(["num"], [0.1], "cond", "Price came back into an open bullish fair value gap", (k) => `low <= bull_fvg_top(${k})[1] and close >= bull_fvg_bottom(${k})[1]`),
  in_bear_fvg: m(["num"], [0.1], "cond", "Price came back into an open bearish fair value gap", (k) => `high >= bear_fvg_bottom(${k})[1] and close <= bear_fvg_top(${k})[1]`),
  in_bull_ob: m(["len", "len"], [3, 3], "cond", "Price came back into a bullish order block", (l, r) => `low <= bull_ob_top(${l}, ${r})[1] and close >= bull_ob_bottom(${l}, ${r})[1]`),
  in_bear_ob: m(["len", "len"], [3, 3], "cond", "Price came back into a bearish order block", (l, r) => `high >= bear_ob_bottom(${l}, ${r})[1] and close <= bear_ob_top(${l}, ${r})[1]`),
  // Levels
  pivot: m([], [], "price", "Daily pivot point, from the previous UTC day", () => PP, true),
  ...Object.fromEntries([
    pivot("pivot_r1", true, 1, `2 * ${PP} - prev_day_low()`), pivot("pivot_s1", false, 1, `2 * ${PP} - prev_day_high()`), pivot("pivot_r2", true, 2, `${PP} + ${RANGE}`), pivot("pivot_s2", false, 2, `${PP} - ${RANGE}`),
    pivot("pivot_r3", true, 3, `2 * ${PP} + prev_day_high() - 2 * prev_day_low()`), pivot("pivot_s3", false, 3, `2 * ${PP} - 2 * prev_day_high() + prev_day_low()`),
  ]),
  year_high: m([], [], "price", "Highest price of the last 52 finished weeks", () => "highest(high, 52) on 1w", true),
  year_low: m([], [], "price", "Lowest price of the last 52 finished weeks", () => "lowest(low, 52) on 1w", true),
  fractal_high: m([], [], "price", "Last Williams fractal high, two bars after it formed", () => "swing_high(2, 2)"),
  fractal_low: m([], [], "price", "Last Williams fractal low, two bars after it formed", () => "swing_low(2, 2)"),
  auto_fib: m(["num", "num"], [0.618, 5], "price", "Fibonacci level of the latest swing: ratio, then the smallest swing in %", (r, d) => `iff(zigzag_dir(${d}) > 0, zigzag_high(${d}) - ${r} * (zigzag_high(${d}) - zigzag_low(${d})), zigzag_low(${d}) + ${r} * (zigzag_high(${d}) - zigzag_low(${d})))`),
};

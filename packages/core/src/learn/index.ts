/**
 * Learns rules from trades the user drew on the chart.
 *
 * It measures a library of common setups at every drawn entry and compares that with how often each
 * setup occurs anyway. Something true at every drawing but also true half the time says little;
 * something true at every drawing and on 2% of all bars is probably what the user was looking at.
 */
import { atr } from "../indicators";
import { compile } from "../lang/compile";
import { checkRange, type Position } from "../engine/position";
import { inSession, type Session } from "../time";
import { tfToMs, type BarSeries, type Side } from "../types";

export interface DrawnTrade {
  id: string; side: Side;
  /** Open time of the bar the user would enter on. */
  t: number;
  entry: number; stop: number; target: number | null;
  note: string; source: string; symbol: string; tf: string;
}

/** Index of the bar containing a time, or -1 when it is outside the loaded history. */
export function barAt(s: BarSeries, t: number): number {
  let lo = 0, hi = s.length - 1;
  if (hi < 0 || t < s.t[0] || t >= s.t[hi] + tfToMs(s.tf)) return -1;
  while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s.t[m] <= t) lo = m; else hi = m - 1; }
  return lo;
}

/** What would have happened to a drawing, using the same fill rules as the backtester. null while undecided. */
export function drawnOutcome(s: BarSeries, d: DrawnTrade): { r: number | null; exitIdx: number; mfeR: number } {
  const i = barAt(s, d.t), dir = d.side === "long" ? 1 : -1, risk = (d.entry - d.stop) * dir;
  const p: Position = { side: d.side, entryTime: d.t, entryIdx: i, entry: d.entry, initialStop: d.stop, risk, stop: d.stop, stopKind: "stop", target: d.target, mfePrice: d.entry, maePrice: d.entry, mfeIdx: i, barsHeld: 0, stopPath: [] };
  // The drawing is entered at the close of its bar, so prices count from the next one.
  for (let k = i + 1; i >= 0 && k < s.length; k++) {
    const x = checkRange(p, s.o[k], s.h[k], s.l[k], k, false);
    if (x) return { r: ((x.price - d.entry) * dir) / risk, exitIdx: k, mfeR: ((p.mfePrice - d.entry) * dir) / risk };
  }
  return { r: null, exitIdx: s.length - 1, mfeR: ((p.mfePrice - d.entry) * dir) / risk };
}

export interface Setup { long: string; short: string; say: string; defs: string[]; minutes?: number }
export const DEFS: Record<string, string> = {
  ema9: "ema(close, 9)", ema20: "ema(close, 20)", ema21: "ema(close, 21)", ema50: "ema(close, 50)", ema200: "ema(close, 200)", rsi14: "rsi(close, 14)",
  macd_line: "macd(close, 12, 26)", macd_sig: "macd_signal(close, 12, 26, 9)", band_top: "bb_upper(close, 20, 2)", band_bottom: "bb_lower(close, 20, 2)",
  high10: "highest(high, 10)[1]", low10: "lowest(low, 10)[1]", high20: "highest(high, 20)[1]", low20: "lowest(low, 20)[1]", high50: "highest(high, 50)[1]", low50: "lowest(low, 50)[1]",
  trend_dir: "supertrend_dir(3, 10)", strength: "adx(14)", day_vwap: "vwap()", day_high: "prev_day_high()", day_low: "prev_day_low()", hour_trend: "ema(close, 50) on 1h", big_trend: "ema(close, 50) on 4h",
  asia_top: "range_high(00:00, 07:00, utc)", asia_bottom: "range_low(00:00, 07:00, utc)", atr14: "atr(14)", usual_atr: "sma(atr(14), 50)", usual_volume: "sma(volume, 20)",
};
const S = (long: string, short: string, say: string, defs = "", minutes?: number): Setup => ({ long, short, say, defs: defs ? defs.split(" ") : [], minutes });

/** Moments: things that happen on a particular bar. One of these becomes the entry trigger. */
export const TRIGGERS: Setup[] = [
  ...[30, 40, 50].map((x) => S(`rsi14 crosses above ${x}`, `rsi14 crosses below ${100 - x}`, `RSI crosses back through ${x} (${100 - x} for shorts)`, "rsi14")),
  S("close crosses above ema20", "close crosses below ema20", "Price crosses the 20 EMA", "ema20"), S("close crosses above ema50", "close crosses below ema50", "Price crosses the 50 EMA", "ema50"),
  S("ema9 crosses above ema21", "ema9 crosses below ema21", "The 9 EMA crosses the 21 EMA", "ema9 ema21"), S("ema20 crosses above ema50", "ema20 crosses below ema50", "The 20 EMA crosses the 50 EMA", "ema20 ema50"),
  ...[10, 20, 50].map((n) => S(`close crosses above high${n}`, `close crosses below low${n}`, `Price breaks out of its last ${n} bars`, `high${n} low${n}`)),
  ...[20, 50].map((n) => S(`low < low${n} and close > low${n}`, `high > high${n} and close < high${n}`, `Price takes out a ${n}-bar extreme and closes back inside (sweep)`, `high${n} low${n}`)),
  S("low <= ema20 and close > ema20 and close > open", "high >= ema20 and close < ema20 and close < open", "Price touches the 20 EMA and turns away", "ema20"), S("low <= ema50 and close > ema50 and close > open", "high >= ema50 and close < ema50 and close < open", "Price touches the 50 EMA and turns away", "ema50"),
  S("low < band_bottom and close > band_bottom", "high > band_top and close < band_top", "Price pierces a Bollinger band and closes back inside", "band_top band_bottom"),
  S("macd_line crosses above macd_sig", "macd_line crosses below macd_sig", "MACD crosses its signal line", "macd_line macd_sig"), S("trend_dir crosses above 0", "trend_dir crosses below 0", "Supertrend flips", "trend_dir"),
  S("close crosses above day_high", "close crosses below day_low", "Price breaks the previous day's extreme", "day_high day_low", 240), S("low < day_low and close > day_low", "high > day_high and close < day_high", "Price sweeps the previous day's extreme and closes back", "day_high day_low", 240),
  S("close crosses above asia_top", "close crosses below asia_bottom", "Price breaks the 00:00 to 07:00 UTC range", "asia_top asia_bottom", 60), S("close crosses above day_vwap", "close crosses below day_vwap", "Price crosses VWAP", "day_vwap", 60),
  S("close > open[1] and open <= close[1] and close[1] < open[1]", "close < open[1] and open >= close[1] and close[1] > open[1]", "Engulfing candle"),
  S("min(open, close) - low > 2 * abs(close - open) and high - max(open, close) < abs(close - open)", "high - max(open, close) > 2 * abs(close - open) and min(open, close) - low < abs(close - open)", "Rejection candle with a long wick"),
];
/** Backdrop: states that last a while. Up to two of these narrow the trigger down. */
export const FILTERS: Setup[] = [
  S("close > ema200", "close < ema200", "On the trend side of the 200 EMA", "ema200"), S("close > ema50", "close < ema50", "On the trend side of the 50 EMA", "ema50"), S("ema20 > ema50", "ema20 < ema50", "20 EMA on the trend side of the 50 EMA", "ema20 ema50"),
  S("close < ema50", "close > ema50", "Against the 50 EMA", "ema50"), S("close > hour_trend", "close < hour_trend", "With the hourly trend", "hour_trend", 59), S("close > big_trend", "close < big_trend", "With the 4-hour trend", "big_trend", 239),
  S("strength > 25", "strength > 25", "A strong trend (ADX above 25)", "strength"), S("strength < 20", "strength < 20", "A quiet market (ADX below 20)", "strength"), S("rsi14 > 50", "rsi14 < 50", "RSI on the trend side of 50", "rsi14"), S("rsi14 < 40", "rsi14 > 60", "RSI stretched the other way", "rsi14"),
  S("macd_line > 0", "macd_line < 0", "MACD on the trend side of zero", "macd_line"), S("trend_dir > 0", "trend_dir < 0", "With Supertrend", "trend_dir"), S("close > day_vwap", "close < day_vwap", "On the trend side of VWAP", "day_vwap", 60),
  S("atr14 > usual_atr", "atr14 > usual_atr", "Volatility above normal", "atr14 usual_atr"), S("volume > 1.5 * usual_volume", "volume > 1.5 * usual_volume", "Volume well above normal", "usual_volume"),
];

export interface Finding { say: string; role: "trigger" | "backdrop" | "session"; hits: number; of: number; /** How often this is true on any bar, 0 to 1. */ usual: number }
export interface Learned { script: string; found: Finding[]; stopAtr: number; targetR: number | null; used: number; outside: number; warnings: string[] }

const median = (a: number[]) => { const s = [...a].sort((x, y) => x - y), m = s.length >> 1; return s.length % 2 ? s[m] : (s[m - 1] + s[m]) / 2; };
const quarter = (x: number, min: number) => Math.max(min, Math.round(x * 4) / 4);
/** Evidence that hits out of n is more than the usual rate, as a log-likelihood ratio. */
function evidence(hits: number, n: number, usual: number): number {
  const p = hits / n, u = Math.min(0.999, Math.max(0.001, usual));
  return p <= u ? 0 : hits * Math.log(p / u) + (hits < n ? (n - hits) * Math.log((1 - p) / (1 - u)) : 0);
}

export function learnFromDrawings(s: BarSeries, drawings: DrawnTrade[], name = "From my drawings"): Learned {
  const at = drawings.map((d) => ({ d, i: barAt(s, d.t) })).filter((x) => x.i >= 0 && x.d.entry !== x.d.stop), n = at.length;
  if (!n) throw new Error("None of the drawings are inside the loaded history. Choose a longer period or draw on this chart");
  if (n < 3) throw new Error("Mark at least 3 trades first. 10 or more gives a much better answer");
  const sides = (["long", "short"] as const).filter((k) => at.some((x) => x.d.side === k)), minutes = tfToMs(s.tf) / 60_000;

  // Evaluate each setup once for the whole series, through the real compiler, so what is measured is what will run.
  const measure = (x: Setup) => {
    if (x.minutes !== undefined && minutes > x.minutes) return null;
    const c = compile(`${x.defs.map((k) => `${k} = ${DEFS[k]}`).join("\n")}\nlong when ${x.long}\nshort when ${x.short}\nstop 1%`);
    if (!c.ok) throw new Error(`Setup "${x.say}": ${c.errors[0].message}`);
    const ev = c.strategy.evaluate(s);
    return { x, long: ev.long!, short: ev.short! };
  };
  type M = NonNullable<ReturnType<typeof measure>>;
  const on = (m: M, side: Side, i: number) => m[side][i] === 1;
  /** People draw a bar or two early or late, so a trigger may be up to two bars away. The usual rate gets the same allowance. */
  const near = (m: M, side: Side, i: number) => { for (let k = Math.max(0, i - 2); k <= Math.min(s.length - 1, i + 1); k++) if (on(m, side, k)) return true; return false; };
  const from = Math.min(250, s.length >> 2);

  const triggers = TRIGGERS.map(measure).filter((m) => m !== null).map((m) => {
    let base = 0, total = 0;
    for (const side of sides) for (let i = from; i < s.length; i++) { total++; if (near(m, side, i)) base++; }
    const hits = at.filter((x) => near(m, x.d.side, x.i)).length;
    return { m, hits, usual: base / total, score: evidence(hits, n, base / total) };
  }).sort((a, b) => b.score - a.score);
  const best = triggers[0];
  // A setup seen at one spot is a coincidence, not something the drawings share.
  if (best.hits < 2 || best.hits / n < 0.4) throw new Error("These trades don't share a setup I can recognise. Try marking one kind of setup at a time, or describe it in words");
  const found: Finding[] = [{ say: best.m.x.say, role: "trigger", hits: best.hits, of: n, usual: best.usual }];

  // Backdrops are judged among the bars where the trigger fires: does this one set the drawings apart from the rest?
  const fires: { side: Side; i: number }[] = [];
  for (const side of sides) for (let i = from; i < s.length; i++) if (on(best.m, side, i)) fires.push({ side, i });
  const chosen: M[] = [];
  let pool = fires, left = FILTERS.map(measure).filter((m) => m !== null);
  while (chosen.length < 2 && pool.length > 30) {
    const next = left.map((m) => { const hits = at.filter((x) => on(m, x.d.side, x.i)).length, usual = pool.filter((f) => on(m, f.side, f.i)).length / pool.length; if (usual * pool.length < 20) return { m, hits, usual, score: 0 }; return { m, hits, usual, score: hits / n >= 0.8 ? evidence(hits, n, usual) : 0 }; }).sort((a, b) => b.score - a.score)[0];
    // Fifteen backdrops are tried, so chance alone would often pass a lower bar.
    if (!next || next.score < 2.7) break;
    chosen.push(next.m); found.push({ say: next.m.x.say, role: "backdrop", hits: next.hits, of: n, usual: next.usual });
    pool = pool.filter((f) => on(next.m, f.side, f.i)); left = left.filter((m) => m !== next.m);
  }

  // Sessions: the smallest set that covers nearly every drawing.
  let sessions: Session[] = [];
  if (minutes <= 60 && n >= 4) {
    const ms = tfToMs(s.tf), sets: Session[][] = [["london"], ["newyork"], ["asia"], ["london", "newyork"]];
    for (const set of sets) {
      const inside = (i: number) => set.some((x) => inSession(x, s.t[i] + ms)), hits = at.filter((x) => inside(x.i)).length, usual = pool.filter((f) => inside(f.i)).length / Math.max(1, pool.length);
      if (hits / n >= 0.9 && evidence(hits, n, usual) >= 2.7) { sessions = set; found.push({ say: `Entered during ${set.map((x) => ({ london: "London", newyork: "New York", asia: "Asia" })[x]).join(" or ")}`, role: "session", hits, of: n, usual }); break; }
    }
  }

  const range = atr(s, 14), stopAtr = quarter(median(at.map((x) => Math.abs(x.d.entry - x.d.stop) / (range[x.i] || range[Math.min(s.length - 1, 14)]))), 0.5);
  const rs = at.filter((x) => x.d.target !== null).map((x) => Math.abs(x.d.target! - x.d.entry) / Math.abs(x.d.entry - x.d.stop)), targetR = rs.length >= n / 2 ? quarter(median(rs), 0.5) : null;

  const parts = [best.m, ...chosen], defs = [...new Set([...parts.flatMap((m) => m.x.defs), "atr14"])], w = Math.max(...defs.map((d) => d.length));
  const rule = (side: Side) => `${side} when ${parts.map((m) => m.x[side]).join("\n  and ")}`;
  const script = [`strategy "${name.replace(/"/g, "'")}"`, "", `# Learned from ${n} drawn ${n === 1 ? "trade" : "trades"}`, ...defs.map((d) => `${d.padEnd(w)} = ${DEFS[d]}`), "", ...sides.map(rule), "", `stop ${stopAtr} * atr14`, ...(targetR ? [`target ${targetR}R`] : []), "", ...(sessions.length ? [`session ${sessions.join(", ")}`] : []), "risk 1%", ""].join("\n");

  const warnings: string[] = [];
  if (n < 5) warnings.push(`${n} ${n === 1 ? "drawing is" : "drawings are"} very little to learn from. Aim for 10 or more, including setups that lost`);
  if (best.hits / n < 0.6 || best.score < 3) warnings.push("No single setup stands out in these drawings. They may mix different ideas: try one idea at a time, or describe it in words");
  if (sides.length === 1 && n >= 3) warnings.push(`You drew only ${sides[0]}s, so only ${sides[0]}s are traded`);
  return { script, found, stopAtr, targetR, used: n, outside: drawings.length - n, warnings };
}

/** Which drawings do the current rules actually take? */
export function caught(s: BarSeries, d: DrawnTrade, trades: { side: Side; entryIdx: number }[]): boolean {
  const i = barAt(s, d.t);
  return i >= 0 && trades.some((t) => t.side === d.side && t.entryIdx >= i - 2 && t.entryIdx <= i + 3);
}

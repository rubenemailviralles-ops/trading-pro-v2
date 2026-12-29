import { execFile, execFileSync } from "node:child_process";
import { promisify } from "node:util";
import { mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DEMO_SYMBOLS, DemoMarket, FUNCTIONS, compile, runBacktest, seriesFromBars, tfToMs, toMql5, zoneOffset, type Bar, type Timeframe } from "../src";

const has = (() => { try { execFileSync("g++", ["--version"]); return true; } catch { return false; } })(), H = 3_600_000;
if (!has && process.env.CI) throw new Error("g++ is needed to check the MetaTrader export");
/** MQL5 and C++ differ in how arrays are declared. Everything else in an export is common to both. */
export function toCpp(mq5: string): string {
  const T = "double|long|int|ulong|bool|MqlRates|string";
  return `#include "${join(import.meta.dirname, "mql5-shim.h")}"\n` + mq5.replace(/^#property.*$|^#include <Trade.*$/gm, "").replace(/^input /gm, "")
    .replace(new RegExp(`\\b(${T})\\s+&(\\w+)\\[\\]`, "g"), "Arr<$1> &$2").replace(new RegExp(`\\b(${T})\\s+(\\w+\\[\\](?:\\s*,\\s*\\w+\\[\\])*)\\s*;`, "g"), (_m, t: string, names: string) => `Arr<${t}> ${names.replace(/\[\]/g, "")};`)
    + "\nint main(int c, char **v) { return run(c, v); }\n";
}
const strat = (src: string) => { const r = compile(src); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.strategy; };
/** The broker's clock: seven hours ahead of New York, all year. */
const server = (utc: number) => utc / 1000 + 7 * 3600 + zoneOffset("newyork", utc) / 1000;
interface T { side: string; entryTime: number; entry: number; exitTime: number; exit: number; r: number }
function ea(src: string, tf: Timeframe, bars: Bar[], warm: number, netting = false, riskPct = 1): T[] {
  const dir = mkdtempSync(join(tmpdir(), "mq5-")), st = strat(src);
  writeFileSync(join(dir, "ea.cpp"), toCpp(toMql5(st.ast, tf, st.warmup(tf)))); execFileSync("g++", ["-std=c++20", "-O1", "-w", "-o", join(dir, "ea"), join(dir, "ea.cpp")]);
  writeFileSync(join(dir, "bars.csv"), bars.map((b) => [server(b.t), b.o, b.h, b.l, b.c, Math.round(b.v)].join()).join("\n"));
  const out = execFileSync(join(dir, "ea"), [join(dir, "bars.csv"), netting ? "netting" : "hedging", String(warm)], { maxBuffer: 1e8, stdio: ["ignore", "pipe", "pipe"] }).toString(), utc = new Map(bars.map((b) => [server(b.t), b.t]));
  return out.trim().split("\n").filter(Boolean).map((l) => { const [s, et, e, xt, x, p, eq] = l.split(",").map(Number); return { side: s > 0 ? "long" : "short", entryTime: utc.get(et)!, entry: e, exitTime: utc.get(xt) ?? utc.get(xt - 1)!, exit: x, r: p / ((eq * riskPct) / 100) }; });
}
const demo = new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]), START = Date.UTC(2025, 2, 1), DAYS = 40;
const cases: [string, Timeframe, string, boolean?][] = [
  ["fixed target", "15m", "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 1.5 * atr(14)\ntarget 2R"],
  ["trail, break-even, exit rule", "15m", "long when close > highest(high, 20)[1] and adx(14) > 20\nstop 2 * atr(14)\ntrail 2.5 * atr(14) after 1R\nbreakeven at 1R\nexit long when close < ema(50)"],
  ["sessions, day limit, time exit", "15m", "long when rsi(14) crosses above 45\nshort when rsi(14) crosses below 55\nstop 1%\ntarget 1.5%\nsession london, newyork\nmax 2 trades per day\nexit after 12 bars\nclose at session end"],
  ["higher timeframe and level stop", "5m", "t = ema(close, 20) on 1h\nlong when close > t and rsi(14) crosses below 35\nstop at lowest(low, 12) - atr(14)\ntarget 2R"],
  ["ranges and daily levels", "15m", "long when close crosses above range_high(00:00, 07:00, london)\nshort when close crosses below prev_day_low()\nstop 1.5 * atr(14)\ntarget 2R\nmax 1 trades per day"],
  ["news", "15m", "long when rsi(14) crosses above 45\nshort when rsi(14) crosses below 55\nstop 2 * atr(14)\ntarget 2R\navoid news 120 minutes\nclose before news"],
  ["4-hour bars on UTC", "4h", "long when close crosses above ema(5)\nshort when close crosses below ema(5)\nstop 1 * atr(5)\ntarget 1R"],
  ["partial profits", "15m", "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 1.5 * atr(14)\ntarget 3R\ntake 50% at 1R\nbreakeven at 1R"],
  ["partials on an account that merges trades", "15m", "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 1.5 * atr(14)\ntarget 3R\ntake 50% at 1R", true],
  ["adding", "15m", "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 2 * atr(14)\ntarget 3R\nadd 50% at 1R\nadd 40% at -0.5R"],
  ["adding, on an account that merges trades", "15m", "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 2 * atr(14)\ntarget 3R\nadd 50% at 1R", true],
];
describe.skipIf(!has)("the exported Expert Advisor, compiled and run, takes the same trades as the backtest", () => {
  test.concurrent.each(cases)("%s", async (_n, tf, src, netting) => {
    const st = strat(src), ms = tfToMs(tf), days = tf === "4h" ? 500 : DAYS, all = demo.bars(tf, START, START + days * 24 * H), feed = tf === "4h" ? demo.bars("1h", START, START + days * 24 * H) : all;
    const bt = runBacktest(st, seriesFromBars("BTCUSD", tf, all), { costs: { commissionBps: 0, slippageBps: 0 }, startEquity: 100_000 }).trades.filter((t) => t.reason !== "end");
    const flatAt = (i: number) => !bt.some((t) => t.entryIdx <= i + 1 && t.exitIdx >= i);
    let from = Math.max(500, Math.ceil(st.warmup(tf) * 1.3) + 60); while ((all[from].t + ms) % (24 * H) !== 0 || !flatAt(from)) from++;
    const want = bt.filter((t) => t.entryIdx > from + 1), got = ea(src, tf, feed, feed.findIndex((b) => b.t === all[from].t), netting).filter((t) => t.entryTime >= want[0].entryTime);
    expect(want.length).toBeGreaterThan(tf === "4h" ? 60 : 12);
    // The last trade may still be open when the data ends.
    expect(Math.abs(got.length - want.length)).toBeLessThanOrEqual(1);
    const scaled = st.ast.legs.length > 0; let off = 0;
    want.slice(0, got.length).forEach((w, i) => { const g = got[i]; expect([i, g.side, g.entryTime]).toEqual([i, w.side, w.entryTime]); expect(g.entry / w.entry).toBeCloseTo(1, 6); /* Smaller bars settle which came first when one 4-hour bar holds both stop and target. */ if (!(tf === "4h" && w.ambiguous) && Math.abs(g.r - w.r) > (scaled ? 0.08 : 0.02)) off++; });
    expect(off, "trades whose result differs").toBeLessThanOrEqual(scaled ? Math.ceil(want.length * 0.05) : 0);
  }, 120_000);
  test("every function in the language is ported and gives the same values", async () => {
    const args: Record<string, string> = { macd: "close, 12, 26", macd_signal: "close, 12, 26, 9", macd_hist: "close, 12, 26, 9", bb_upper: "close, 20, 2", bb_lower: "close, 20, 2", stoch_k: "14, 3", stoch_d: "14, 3, 3", supertrend: "3, 10", supertrend_dir: "3, 10", range_high: "08:00, 11:00, newyork", range_low: "22:00, 03:00, tokyo", abs: "close - open", min: "close, ema(9)", max: "close, ema(9)", rising: "close, 2", falling: "close, 2", within: "close > open, 3" };
    const exprs = Object.entries(FUNCTIONS).map(([n, d]) => `${n}(${args[n] ?? (d.args.length === 0 ? "" : d.args.length === 1 ? "14" : "close, 14")})`), more = ["hl2", "hlc3 on 1h", "-close", "volume / sma(volume, 10)", "ema(close, 10)[3]", "atr(14) on 4h", "vwap() on 1h", "sma(close, 3) on 1d"];
    const bars = demo.bars("15m", START, START + 20 * 24 * H), dir = mkdtempSync(join(tmpdir(), "mq5-")), series = seriesFromBars("S", "15m", bars), flag = (e: string) => /^(rising|falling|within)/.test(e);
    const app = [...exprs, ...more].map((e) => { const v = strat(flag(e) ? `long when ${e}\nstop 1%` : `long when close > 0\nstop ${e}`).evaluate(series); return flag(e) ? v.long! : (v.stop as { v: Float64Array }).v; });
    const jobs = [...exprs, ...more].map((e, k) => async () => {
      const st = strat(flag(e) ? `long when ${e}\nstop 1%` : `long when close > 0\nstop ${e}`), code = toCpp(toMql5(st.ast, "15m", 500)).replace(/\nint main[\s\S]*$/, `
int main(int, char **v) { FILE *f = fopen(v[1], "r"); MqlRates r; Series s; s.n = 0; s.sec = 900; while (fscanf(f, "%ld,%lf,%lf,%lf,%lf,%ld", &r.time, &r.open, &r.high, &r.low, &r.close, &r.tick_volume) == 6) AddBar(s, r.time, r.open, r.high, r.low, r.close, r.tick_volume); Rules(s); for (int i = 0; i < s.n; i++) printf("%.10g\\n", ${flag(e) ? "r_long" : "d_stop"}[i]); }`);
      writeFileSync(join(dir, `${k}.cpp`), code); await promisify(execFile)("g++", ["-std=c++20", "-O0", "-w", "-o", join(dir, `${k}`), join(dir, `${k}.cpp`)]);
      writeFileSync(join(dir, "b.csv"), bars.map((b) => [b.t / 1000, b.o, b.h, b.l, b.c, Math.round(b.v)].join()).join("\n"));
      const got = execFileSync(join(dir, `${k}`), [join(dir, "b.csv")]).toString().trim().split("\n").map(Number); let seen = 0;
      expect(got).toHaveLength(bars.length);
      got.forEach((g, i) => { const w = app[k][i], none = g > 1e300; if (Number.isNaN(w) !== none) throw new Error(`${e}, bar ${i}: app ${w}, EA ${g}`); if (none) return; seen++; if (Math.abs(g - w) > Math.max(1e-6, Math.abs(w) * (/volume|vwap/.test(e) ? 1e-3 : 1e-7))) throw new Error(`${e}, bar ${i}: app ${w}, EA ${g}`); });
      expect(seen, e).toBeGreaterThan(100);
    });
    await Promise.all(Array.from({ length: 4 }, async () => { for (let j = jobs.shift(); j; j = jobs.shift()) await j(); }));
  }, 300_000);
});
test("the export is plain MQL5: declared inputs, no stray values, names that can't break out", () => {
  const code = toMql5(strat('strategy "Bad */ // name"\nlong when close > ema(9)\nstop 2 * atr(14)\nrisk 0.5%').ast, "1h", 200);
  expect(code).toMatch(/input double RiskPercent = 0\.5;/); expect(code).not.toMatch(/undefined|NaN|Infinity|\[object/); expect(/[^\x00-\x7f]/.test(code)).toBe(false); expect(code.split("\n")[1]).toMatch(/^\/\/\| Bad/);
});

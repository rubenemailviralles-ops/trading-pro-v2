import { execFileSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { beforeAll, describe, expect, test } from "vitest";
import { DEMO_SYMBOLS, DemoMarket, FUNCTIONS, compile, runBacktest, seriesFromBars, tfToMs, toBotCode, type Bar, type Timeframe } from "../src";

const has = (() => { try { execFileSync("dotnet", ["--version"]); return true; } catch { return false; } })(), H = 3_600_000;
if (!has && process.env.CI) throw new Error(".NET is needed to check the cTrader robot");
const env = { ...process.env, DOTNET_CLI_TELEMETRY_OPTOUT: "1", DOTNET_NOLOGO: "1" }, dir = mkdtempSync(join(tmpdir(), "bot-"));
let dll = "";
beforeAll(() => {
  if (!has) return;
  // Built in a folder of its own, so the repository stays clean.
  cpSync(join(import.meta.dirname, "../../../apps/ctrader-bot"), dir, { recursive: true, filter: (f) => !/[\\/](bin|obj)$/.test(f) });
  execFileSync("dotnet", ["build", join(dir, "test/Test.csproj"), "-c", "Release", "-v", "q", "-o", join(dir, "out")], { env, stdio: ["ignore", "inherit", "inherit"] }); dll = join(dir, "out/Test.dll");
}, 180_000);
const strat = (src: string) => { const r = compile(src); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.strategy; };
const csv = (name: string, bars: Bar[]) => { const f = join(dir, name); writeFileSync(f, bars.map((b) => [b.t / 1000, b.o, b.h, b.l, b.c, b.v].join()).join("\n")); return f; };
let k = 0;
function robot(src: string, tf: Timeframe, bars: Bar[], warm: number, o: { restart?: number; guard?: [number, number, number]; symbol?: string } = {}) {
  const st = strat(src), id = ++k, code = join(dir, `${id}.txt`); writeFileSync(code, toBotCode(st.ast, tf, st.warmup(tf)));
  const out = execFileSync("dotnet", [dll, "trade", csv(`${id}.csv`, bars), String((bars[1].t - bars[0].t) / 1000), code, o.symbol ?? "BTCUSD", String(o.restart ?? 0), ...(o.guard ?? []).map(String)], { env: { ...env, WARM: String(warm) }, maxBuffer: 1e8, stdio: ["ignore", "pipe", "pipe"] }).toString();
  return out.trim().split("\n").filter(Boolean).map((l) => { const [s, et, e, xt, x, p, eq] = l.split(",").map(Number); return { side: s > 0 ? "long" : "short", entryTime: et * 1000, entry: e, exitTime: xt * 1000, exit: x, pnl: p, r: p / (eq / 100) }; });
}
const demo = new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]), START = Date.UTC(2025, 2, 1), ema = "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\n";
const cases: [string, Timeframe, string, number?][] = [
  ["fixed target", "15m", `${ema}stop 1.5 * atr(14)\ntarget 2R`],
  ["fixed target, restarted every 7 bars", "15m", `${ema}stop 1.5 * atr(14)\ntarget 2R`, 7],
  ["trail, break-even, exit rule, restarted every 5 bars", "15m", "long when close > highest(high, 20)[1] and adx(14) > 20\nstop 2 * atr(14)\ntrail 2.5 * atr(14) after 1R\nbreakeven at 1R\nexit long when close < ema(50)", 5],
  ["sessions, day limit, time exit, restarted every 9 bars", "15m", "long when rsi(14) crosses above 45\nshort when rsi(14) crosses below 55\nstop 1%\ntarget 1.5%\nsession london, newyork\nmax 2 trades per day\nexit after 12 bars\nclose at session end", 9],
  ["higher timeframe and level stop", "5m", "t = ema(close, 20) on 1h\nlong when close > t and rsi(14) crosses below 35\nstop at lowest(low, 12) - atr(14)\ntarget 2R"],
  ["ranges, daily levels, hours and days", "15m", "long when close crosses above range_high(00:00, 07:00, london)\nshort when close crosses below prev_day_low()\nstop 1.5 * atr(14)\ntarget 2R\nmax 1 trades per day"],
  ["news", "15m", "long when rsi(14) crosses above 45\nshort when rsi(14) crosses below 55\nstop 2 * atr(14)\ntarget 2R\navoid news 120 minutes\nclose before news"],
  ["4-hour bars on UTC", "4h", "long when close crosses above ema(5)\nshort when close crosses below ema(5)\nstop 1 * atr(5)\ntarget 1R"],
  ["partial profits", "15m", `${ema}stop 1.5 * atr(14)\ntarget 3R\ntake 50% at 1R\nbreakeven at 1R`],
  ["partial profits, restarted every 6 bars", "15m", `${ema}stop 1.5 * atr(14)\ntarget 3R\ntake 50% at 1R\nbreakeven at 1R`, 6],
  ["adding", "15m", `${ema}stop 2 * atr(14)\ntarget 3R\nadd 50% at 1R\nadd 40% at -0.5R`],
];
describe.skipIf(!has)("the cTrader robot takes the same trades as the backtest", () => {
  test.each(cases)("%s", (_n, tf, src, restart) => {
    const st = strat(src), ms = tfToMs(tf), days = tf === "4h" ? 500 : 40, all = demo.bars(tf, START, START + days * 24 * H), feed = tf === "4h" ? demo.bars("1h", START, START + days * 24 * H) : all;
    const bt = runBacktest(st, seriesFromBars("BTCUSD", tf, all), { costs: { commissionBps: 0, slippageBps: 0 }, startEquity: 100_000 }).trades.filter((t) => t.reason !== "end"), flatAt = (i: number) => !bt.some((t) => t.entryIdx <= i + 1 && t.exitIdx >= i);
    let from = Math.max(500, Math.ceil(st.warmup(tf) * 1.3) + 60); while ((all[from].t + ms) % (24 * H) !== 0 || !flatAt(from)) from++;
    const want = bt.filter((t) => t.entryIdx > from + 1), got = robot(src, tf, feed, feed.findIndex((b) => b.t === all[from].t), { restart }).filter((t) => t.entryTime >= want[0].entryTime), scaled = st.ast.legs.length > 0;
    expect(want.length).toBeGreaterThan(tf === "4h" ? 60 : 12); expect(Math.abs(got.length - want.length)).toBeLessThanOrEqual(1);
    let off = 0;
    want.slice(0, got.length).forEach((w, i) => { const g = got[i]; expect([i, g.side, g.entryTime]).toEqual([i, w.side, w.entryTime]); expect(g.entry / w.entry).toBeCloseTo(1, 6); if (!(tf === "4h" && w.ambiguous) && Math.abs(g.r - w.r) > (scaled ? 0.08 : 0.02)) off++; });
    expect(off, "trades whose result differs").toBeLessThanOrEqual(scaled ? Math.ceil(want.length * 0.05) : 0);
  }, 120_000);
  test("the prop firm guard: a day never loses more than its level plus one bar's move, and trading resumes", () => {
    const src = "long when close > 0\nstop 1 * atr(14)\nrisk 2%", bars = demo.bars("15m", START, START + 30 * 24 * H), day = (t: number) => Math.floor(t / (24 * H)), all = robot(src, "15m", bars, 600), kept = robot(src, "15m", bars, 600, { guard: [100_000, 5, 90], restart: 11 });
    const sum = (xs: typeof all) => { const m = new Map<number, number>(); for (const t of xs) m.set(day(t.exitTime), (m.get(day(t.exitTime)) ?? 0) + t.pnl / 100_000); return [...m.values()]; };
    expect(Math.min(...sum(all))).toBeLessThan(-0.05); expect(Math.min(...sum(kept))).toBeGreaterThan(-0.045); expect(new Set(kept.map((t) => day(t.entryTime))).size).toBeGreaterThan(10);
    const total = robot(src, "15m", bars, 600, { guard: [100_000, 0, 10] }); const end = 1 + total.reduce((a, t) => a + t.pnl, 0) / 100_000; expect(end).toBeGreaterThan(0.915); expect(end).toBeLessThan(0.95);
  }, 120_000);
  test("every function gives the same values", () => {
    const args: Record<string, string> = { macd: "close, 12, 26", macd_signal: "close, 12, 26, 9", macd_hist: "close, 12, 26, 9", bb_upper: "close, 20, 2", bb_lower: "close, 20, 2", stoch_k: "14, 3", stoch_d: "14, 3, 3", supertrend: "3, 10", supertrend_dir: "3, 10", range_high: "08:00, 11:00, newyork", range_low: "22:00, 03:00, tokyo", abs: "close - open", min: "close, ema(9)", max: "close, ema(9)", rising: "close, 2", falling: "close, 2", within: "close > open, 3" };
    const list = [...Object.entries(FUNCTIONS).map(([n, d]) => `${n}(${args[n] ?? (d.args.length === 0 ? "" : d.args.length === 1 ? "14" : "close, 14")})`), "hl2", "hlc3 on 1h", "-close", "volume / sma(volume, 10)", "ema(close, 10)[3]", "atr(14) on 4h", "vwap() on 1h", "sma(close, 3) on 1d", "(ema(close, 3) on 4h) * 2"];
    const bars = demo.bars("15m", START, START + 20 * 24 * H), series = seriesFromBars("S", "15m", bars), flag = (e: string) => /^(rising|falling|within)/.test(e), src = (e: string) => (flag(e) ? `long when ${e}\nstop 1%` : `long when close > 0\nstop ${e}`), codes = join(dir, "codes.txt");
    writeFileSync(codes, list.map((e) => `${flag(e) ? "r" : "d"} ${toBotCode(strat(src(e)).ast, "15m", 500)}`).join("\n"));
    const got = execFileSync("dotnet", [dll, "values", csv("values.csv", bars), "900", codes], { env, maxBuffer: 1e9 }).toString().trim().split("\n");
    list.forEach((e, n) => { const v = strat(src(e)).evaluate(series), app = flag(e) ? v.long! : (v.stop as { v: Float64Array }).v; let seen = 0; got[n].split(" ").map(Number).forEach((g, i) => { const w = app[i]; if (Number.isNaN(w) !== Number.isNaN(g) || Math.abs(g - w) > Math.max(1e-9, Math.abs(w) * 1e-9)) throw new Error(`${e}, bar ${i}: app ${w}, robot ${g}`); if (w === w) seen++; }); expect(seen, e).toBeGreaterThan(100); });
  }, 60_000);
  test("a line that was cut off, changed or made up is refused with a plain reason", () => {
    const good = toBotCode(strat("long when close > ema(9)\nstop 1%").ast, "1h", 100), codes = join(dir, "bad.txt"), bars = csv("bad.csv", demo.bars("1h", START, START + 48 * H)), run = (c: string) => { writeFileSync(codes, `r ${c}`); try { execFileSync("dotnet", [dll, "values", bars, "3600", codes], { env, stdio: "pipe" }); return "ok"; } catch (e) { return String((e as { stderr: Buffer }).stderr); } };
    expect(run(good)).toBe("ok"); expect(run(good.slice(0, -9))).toMatch(/incomplete or was changed/); expect(run(good.replace(",1,", ",2,"))).toMatch(/incomplete or was changed/); expect(run("hello")).toMatch(/starts with TP1/);
  }, 60_000);
});
test("the line holds rules only, in characters that survive any text box, and the robot's news list is current", () => {
  const c = toBotCode(strat('strategy "My secret name"\nlong when close > ema(9) on 4h\nstop 2 * atr(14)\nadd 50% at -0.5R').ast, "15m", 900);
  expect(c).toMatch(/^TP1;[a-z0-9_.,;-]+$/); expect(c).not.toContain("secret"); expect(c.length).toBeLessThan(600);
  const before = readFileSync(join(import.meta.dirname, "../../../apps/ctrader-bot/TradingPro/News.cs"), "utf8"); execFileSync("npx", ["tsx", join(import.meta.dirname, "../../../apps/ctrader-bot/generate.ts")]); expect(readFileSync(join(import.meta.dirname, "../../../apps/ctrader-bot/TradingPro/News.cs"), "utf8")).toBe(before);
});

import { describe, expect, test } from "vitest";
import { newsFor, newsName, newsRegions, DEMO_SYMBOLS, DemoMarket, NEWS, compile, defaultCosts, nearNews, parse, runBacktest, runTogether, seriesFromBars, toPine, translate, type Bar } from "../src/index";

const free = { costs: { commissionBps: 0, slippageBps: 0 }, startEquity: 10_000 }, ms = 900_000, T0 = Date.UTC(2025, 0, 6);
const ok = (s: string) => { const r = compile(s); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.strategy; };
/** Quiet bars at 100, a signal bar closing at 101, then the given bars. Entry is at the next open, 101, with 1R = 1. */
const run = (rules: string, after: [number, number, number, number][], opt = free) => {
  const flat = Array.from({ length: 30 }, () => [100, 100.1, 99.9, 100] as const);
  const bars = [...flat, [100, 101, 100, 101] as const, ...after].map(([o, h, l, c], i): Bar => ({ t: T0 + i * ms, o, h, l, c, v: 1 }));
  return runBacktest(ok(`long when close > 100.5 and close[1] < 100.5\nstop 1\n${rules}`), seriesFromBars("S", "15m", bars), opt).trades[0];
};

describe("partial profits", () => {
  test("half off at 1R, the rest at 3R", () => {
    const t = run("target 3R\ntake 50% at 1R", [[101, 102.5, 100.5, 102], [102, 104.5, 102, 104]]);
    expect(t).toMatchObject({ reason: "target", exit: 104 }); expect(t.r).toBeCloseTo(0.5 * 1 + 0.5 * 3); expect(t.fills).toMatchObject([{ kind: "take", price: 102, part: 0.5 }]);
  });
  test("half off at 1R, then stopped", () => expect(run("target 3R\ntake 50% at 1R", [[101, 102.5, 100.5, 102], [102, 102, 99, 99]]).r).toBeCloseTo(0));
  test("stop and take in one bar: the profit is not counted", () => { const t = run("take 50% at 1R", [[101, 102.5, 99.5, 102]]); expect(t.r).toBeCloseTo(-1); expect(t).toMatchObject({ reason: "stop", ambiguous: true, fills: [] }); });
  test("takes that add up to 100% end the trade, and one bar can fill several", () => { const t = run("take 30% at 1R\ntake 70% at 2R", [[101, 104, 100.5, 103]]); expect(t.reason).toBe("target"); expect(t.r).toBeCloseTo(0.3 + 1.4); });
  test("a gap past the level fills at the open", () => { const t = run("take 50% at 1R", [[101, 101.5, 100.5, 101], [103, 103, 99, 99]]); expect(t.fills).toMatchObject([{ price: 103 }]); expect(t.r).toBeCloseTo(0.5); });
  test("commission counts every fill once", () => { const t = run("target 3R\ntake 50% at 1R", [[101, 102.5, 100.5, 102], [102, 104.5, 102, 104]], { ...free, costs: { commissionBps: 10, slippageBps: 0 } }); expect(t.feesR).toBeCloseTo((101 + 0.5 * 102 + 0.5 * 104) * 0.001 / (1 + (101 + 100) * 0.001), 6); });
});
describe("adding to a trade", () => {
  test("every add filled and then stopped still loses 1R", () => {
    for (const add of ["add 50% at 1R", "add 100% at -0.5R", "add 50% at 1R\nadd 50% at 2R\nadd 40% at -0.3R"]) expect(run(add, [[101, 103.5, 100.6, 103], [103, 103, 99, 99]]).r).toBeCloseTo(-1);
  });
  test("a winner with an add", () => { const t = run("target 3R\nadd 50% at 1R", [[101, 102.5, 100.5, 102], [102, 104.5, 102, 104]]); expect(t.r).toBeCloseTo(0.5 * 3 + 0.25 * 2); });
  test("stop and add in one bar: assumed added first", () => expect(run("add 50% at 1R", [[101, 102.5, 99.5, 102]]).r).toBeCloseTo(-1));
  test("break-even uses the average price", () => { const t = run("add 100% at -0.5R\nbreakeven at 1R", [[101, 101.2, 100.4, 101], [101, 102.3, 101, 102.2], [102, 102, 100, 100]]); expect(t.reason).toBe("breakeven"); expect(t.exit).toBeCloseTo(100.75); expect(t.r).toBeCloseTo(0); });
});
test("over long random history, scaled trades stay within what the rules allow", () => {
  const s = seriesFromBars("B", "15m", new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]).bars("15m", Date.UTC(2025, 1, 1), Date.UTC(2025, 5, 1)));
  const base = "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 1.5 * atr(14)\n";
  const a = runBacktest(ok(`${base}target 2R`), s, free).trades, b = runBacktest(ok(`${base}target 2R\ntake 50% at 1R`), s, free).trades, c = runBacktest(ok(`${base}target 2R\nadd 50% at 1R`), s, free).trades;
  expect(b.map((t) => [t.entryIdx, t.exitIdx, t.reason])).toEqual(a.map((t) => [t.entryIdx, t.exitIdx, t.reason]));
  for (const t of [...b, ...c]) { expect(t.r).toBeLessThanOrEqual(t.mfeR + 1e-9); expect(t.r).toBeGreaterThanOrEqual(t.maeR - 1e-9); }
  for (const t of c) if (t.reason === "stop") expect(t.r).toBeGreaterThan(-1.3);
  // The parts always add up to the whole.
  for (const t of b) { const d = t.side === "long" ? 1 : -1, took = t.fills!.reduce((x, f) => x + f.part * (f.price - t.entry) * d / t.risk, 0), left = 1 - t.fills!.reduce((x, f) => x + f.part, 0); expect(t.r).toBeCloseTo(took + left * (t.exit - t.entry) * d / t.risk, 6); }
});

describe("news calendar", () => {
  test("official times, following New York daylight saving", () => {
    const has = (iso: string, kind: string, region = "us") => expect(NEWS.some((e) => e.t === Date.parse(iso) && e.kind === kind && e.region === region), iso).toBe(true);
    has("2022-06-09T11:45Z", "rates", "eu"); has("2022-07-21T12:15Z", "rates", "eu"); has("2027-02-04T13:15Z", "rates", "eu"); has("2022-09-22T11:00Z", "rates", "uk"); has("2026-12-17T12:00Z", "rates", "uk"); has("2027-01-22T02:00Z", "rates", "jp");
    has("2026-01-09T13:30Z", "jobs"); has("2026-07-02T12:30Z", "jobs"); has("2026-12-09T19:00Z", "rates"); has("2026-06-17T18:00Z", "rates"); has("2025-12-18T13:30Z", "inflation"); has("2025-11-20T13:30Z", "jobs");
  });
  test("no typing slips: all on weekdays, right number per year, no duplicates", () => {
    expect(NEWS.every((e) => { const d = new Date(e.t).getUTCDay(); return d > 0 && d < 6; })).toBe(true); expect(new Set(NEWS.map((e) => `${newsName(e)}${e.t}`)).size).toBe(NEWS.length);
    for (let y = 2015; y <= 2027; y++) { const n = (k: string, region = "us") => NEWS.filter((e) => e.kind === k && e.region === region && new Date(e.t).getUTCFullYear() === y).length; expect([y, n("rates"), n("jobs"), n("inflation")]).toEqual([y, y === 2020 ? 7 : 8, y === 2025 ? 11 : 12, y === 2025 ? 11 : 12]); expect([y, n("rates", "eu"), n("rates", "uk"), n("rates", "jp")]).toEqual([y, 8, y === 2015 ? 12 : y === 2016 ? 11 : 8, y === 2015 ? 14 : y === 2020 ? 7 : 8]); }
    // The ECB meets on Wednesdays and Thursdays, the Bank of England announces on Thursdays but for one Monday after an election.
    expect(NEWS.filter((e) => e.region === "eu" && ![3, 4].includes(new Date(e.t).getUTCDay()))).toEqual([]); expect(NEWS.filter((e) => e.region === "uk" && new Date(e.t).getUTCDay() !== 4)).toHaveLength(1);
    expect(NEWS.filter((e) => e.kind === "jobs" && new Date(e.t).getUTCDay() !== 5).length).toBeLessThan(10);
  });
  test("each market avoids the news of its own currencies", () => {
    expect(newsRegions("BTCUSDT")).toEqual(["us"]); expect(newsRegions("EUR_USD")).toEqual(["us", "eu"]); expect(newsRegions("GBP_JPY")).toEqual(["us", "uk", "jp"]); expect(newsRegions("GER40")).toEqual(["us", "eu"]);
    const boj = Date.parse("2027-01-22T02:00Z"), m = 60_000, jp = newsFor("USD_JPY"); expect(nearNews(boj - 31 * m, 30 * m, 30 * m, jp)).toBe(false); expect(nearNews(boj - 30 * m, 30 * m, 30 * m, jp)).toBe(true);
    // No exact time is published, so the whole window is quiet.
    expect(nearNews(boj + 150 * m, 30 * m, 30 * m, jp)).toBe(true); expect(nearNews(boj + 210 * m, 30 * m, 30 * m, jp)).toBe(true); expect(nearNews(boj + 211 * m, 30 * m, 30 * m, jp)).toBe(false); expect(nearNews(boj, 30 * m, 30 * m, newsFor("EUR_USD"))).toBe(false);
  });
  test("no entries near news, and open trades can be closed before it", () => {
    const s = seriesFromBars("B", "15m", new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]).bars("15m", Date.UTC(2025, 0, 1), Date.UTC(2026, 0, 1))), src = "long when close > open\nstop 2 * atr(14)\ntarget 4R\n";
    const near = (t: number) => nearNews(t, 60 * 60_000, 60 * 60_000, newsFor("B")), all = runBacktest(ok(src), s, free).trades, quiet = runBacktest(ok(`${src}avoid news 60 minutes\nclose before news`), s, free).trades;
    expect(all.some((t) => near(t.entryTime))).toBe(true); expect(quiet.some((t) => near(t.entryTime))).toBe(false); expect(quiet.some((t) => t.reason === "news")).toBe(true);
    for (const t of quiet) for (const e of newsFor("B")) expect(t.entryTime < e.t && t.exitTime >= e.t).toBe(false);
  });
});

test("several markets on one account: no cap equals separate runs, a cap is never exceeded", () => {
  const names = ["SIM-BTCUSD", "SIM-XAUUSD", "SIM-EURUSD"], ms2 = names.map((n) => ({ s: seriesFromBars(n, "1h", new DemoMarket(DEMO_SYMBOLS[n]).bars("1h", Date.UTC(2025, 0, 1), Date.UTC(2025, 9, 1))), costs: defaultCosts("demo", n) }));
  const st = ok("long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 2 * atr(14)\ntarget 3R"), free3 = runTogether(st, ms2, 3, 10_000), one = runTogether(st, ms2, 1, 10_000);
  names.forEach((n, i) => { const alone = runBacktest(st, ms2[i].s, { costs: ms2[i].costs, startEquity: 1 }).trades; expect(free3.trades.filter((t) => t.symbol === n).map((t) => [t.entryTime, t.r]).sort()).toEqual(alone.map((t) => [t.entryTime, t.r]).sort()); });
  expect(free3.peak).toBeGreaterThan(1); expect(one.peak).toBe(1); expect(one.perMarket.reduce((a, m) => a + m.missed, 0)).toBeGreaterThan(5);
  for (const t of one.trades) for (const u of one.trades) if (u !== t) expect(u.entryTime > t.entryTime && u.entryTime < t.exitTime).toBe(false);
});

test("language: clear errors, plain English, Pine", () => {
  const err = (x: string) => parse(`long when close > open\nstop 1%\n${x}`).errors[0]?.message ?? "";
  expect(err("take 50% at 1R\ntake 60% at 2R")).toMatch(/110%/); expect(err("take 50 at 1R")).toMatch(/take 50% at 1R/); expect(err("add 50% at -1R")).toMatch(/between -1R/); expect(err("close before news")).toMatch(/avoid news/); expect(err("avoid news 30 minutes\nclose before news\ntake 100% at 2R\nadd 25% at -0.5R")).toBe("");
  expect(parse("add = 5\ntake = ema(20)\nlong when close > take + add\nstop 1%").errors).toEqual([]);
  const t = translate("Buy when RSI crosses above 30. Stop 1 ATR, target 3R. Take half off at 1R, add 50% at 1.5R and avoid news.").script;
  expect(t).toMatch(/take 50% at 1R/); expect(t).toMatch(/add 50% at 1.5R/); expect(t).toMatch(/avoid news 30 minutes/); expect(compile(t).ok).toBe(true);
  expect(toPine(parse(t).ast)).toMatch(/NOT EXPORTED: the news filter[\s\S]*pyramiding = 2[\s\S]*Long take 1/);
});

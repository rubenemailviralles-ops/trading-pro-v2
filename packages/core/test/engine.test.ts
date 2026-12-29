import { describe, expect, test } from "vitest";
import { bySession, computeMetrics, equityCurve, filterTrades, monteCarlo, parseCsv, runBacktest, type Trade } from "../src/index";
import { bars, market, strat } from "./helpers";

const free = { costs: { commissionBps: 0, slippageBps: 0 }, startEquity: 10_000 };
/** Signal on bar 1 (close 101 > 100.5), so entry is the open of bar 2. */
const lead: [number, number, number, number][] = [[100, 100, 100, 100], [100, 101, 100, 101]];
const SIG = "long when close > 100.5 and close[1] <= 100.5\n";
const run = (rules: string, rows: [number, number, number, number][], opt = free) => runBacktest(strat(SIG + rules), bars([...lead, ...rows]), opt).trades;

describe("fills", () => {
  test("enters at the next open, never at the signal close", () => {
    const [t] = run("stop 10%", [[102, 103, 101.5, 102]]);
    expect(t.entry).toBe(102); expect(t.entryIdx).toBe(2);
  });
  test("stop is exactly -1R, target is exactly its multiple", () => {
    expect(run("stop 2", [[100, 101, 97, 98]])[0]).toMatchObject({ r: -1, reason: "stop", exit: 98 });
    expect(run("stop 2\ntarget 3R", [[100, 107, 99, 106]])[0]).toMatchObject({ r: 3, reason: "target", exit: 106, mfeR: 3 });
  });
  test("both touched in one bar: assume the stop, and say so", () => {
    expect(run("stop 2\ntarget 2R", [[100, 105, 97, 101]])[0]).toMatchObject({ r: -1, ambiguous: true, mfeR: 0 });
  });
  test("a gap through the stop fills at the open and loses more than 1R", () => {
    expect(run("stop 2", [[100, 101, 99, 100], [95, 96, 94, 95]])[0]).toMatchObject({ exit: 95, r: -2.5 });
  });
  test("costs reduce R", () => {
    const [t] = run("stop 2\ntarget 3R", [[100, 107, 99, 106]], { ...free, costs: { commissionBps: 10, slippageBps: 0 } });
    // Entry 100, stop 98, target 106, 0.1% each way. What is risked is the 2 points plus commission on 100 and on 98.
    expect(t.r).toBeCloseTo((6 - 206 * 0.001) / (2 + 198 * 0.001), 10);
  });
  test("short side mirrors the long side", () => {
    const st = strat("short when close > 100.5 and close[1] <= 100.5\nstop 2\ntarget 2R");
    expect(runBacktest(st, bars([...lead, [100, 101, 95, 96]]), free).trades[0]).toMatchObject({ side: "short", r: 2, initialStop: 102, target: 96 });
  });
});
describe("trade management", () => {
  test("break-even arms at the trigger and works from the next bar", () => {
    const [t] = run("stop 2\nbreakeven at 1R", [[100, 102.5, 99.5, 102], [102, 102, 99, 99.5]]);
    expect(t).toMatchObject({ r: 0, reason: "breakeven", exit: 100 });
    expect(t.stopPath).toEqual([{ idx: 2, stop: 98 }, { idx: 3, stop: 100 }]);
  });
  test("trail follows the best price and never loosens", () => {
    const [t] = run("stop 2\ntrail 1R after 1R", [[100, 106, 99.5, 105], [105, 105, 104.5, 105], [105, 105, 103, 104]]);
    expect(t).toMatchObject({ exit: 104, reason: "trail", r: 2, mfeR: 3 });
  });
  test("time exit holds exactly n bars", () => {
    const [t] = run("stop 10\nexit after 2 bars", [[100, 101, 99, 100], [100, 101, 99, 100.5], [101, 102, 100, 101], [101, 101, 101, 101]]);
    expect(t).toMatchObject({ reason: "time", exitIdx: 4, exit: 101 });
  });
  test("MFE is tracked when there is no target", () => {
    const [t] = run("stop 2", [[100, 109, 99.5, 104], [104, 104, 97, 98]]);
    expect(t).toMatchObject({ r: -1, mfeR: 4.5, mfePrice: 109, mfeIdx: 2 });
  });
  test("stop on the wrong side is skipped and counted, not traded", () => {
    const r = runBacktest(strat(`${SIG}stop at high + 5`), bars([...lead, [100, 101, 99, 100]]), free);
    expect(r.trades).toHaveLength(0); expect(r.skipped[0].count).toBe(1);
  });
});
test("daily limit and session filter hold on real-shaped data", () => {
  const st = strat("long when close > open\nstop 1 * atr(14)\ntarget 1R\nsession london\nmax 2 trades per day\nclose at session end");
  const { trades } = runBacktest(st, market("15m", 60));
  expect(trades.length).toBeGreaterThan(40);
  const perDay = new Map<number, number>();
  for (const t of trades) { const d = Math.floor(t.entryTime / 86_400_000); perDay.set(d, (perDay.get(d) ?? 0) + 1); }
  expect(Math.max(...perDay.values())).toBe(2);
  expect(trades.every((t) => ["london", "london_ny", "asia_london"].includes(t.session))).toBe(true);
  expect(trades.every((t) => new Date(t.exitTime).getUTCHours() < 17)).toBe(true);
});
test("invariants over thousands of trades", () => {
  const st = strat("long when ema(5) crosses above ema(13)\nshort when ema(5) crosses below ema(13)\nstop 1.5 * atr(14)\ntrail 2 * atr(14) after 1R");
  const { trades } = runBacktest(st, market("5m", 250));
  expect(trades.length).toBeGreaterThan(1000);
  for (const [i, t] of trades.entries()) {
    if (i) expect(t.entryIdx).toBeGreaterThanOrEqual(trades[i - 1].exitIdx);
    expect(t.maeR).toBeLessThanOrEqual(0);
    expect(t.r).toBeLessThanOrEqual(t.mfeR + 1e-9);
    const d = t.side === "long" ? 1 : -1;
    for (let k = 1; k < t.stopPath.length; k++) expect((t.stopPath[k].stop - t.stopPath[k - 1].stop) * d).toBeGreaterThan(0);
  }
});

describe("analytics", () => {
  const mk = (r: number, i: number, x: Partial<Trade> = {}): Trade => ({
    id: i, side: "long", entryIdx: i, exitIdx: i, entryTime: Date.UTC(2025, 0, 6 + i, 14), exitTime: Date.UTC(2025, 0, 6 + i, 15), entry: 1, exit: 1, initialStop: 0, target: null,
    risk: 1, r, feesR: 0, mfeR: Math.max(r, 0), maeR: 0, mfePrice: 1, mfeIdx: i, bars: 1, reason: "stop", ambiguous: false, session: "newyork", stopPath: [], ...x,
  });
  const ts = [2, -1, -1, 3, -1].map((r, i) => mk(r, i));
  test("hand-checked figures", () => {
    const m = computeMetrics(ts, 1, 10_000);
    expect(m).toMatchObject({ totalR: 2, avgR: 0.4, medianR: -1, winRate: 0.4, avgWin: 2.5, avgLoss: -1, maxDrawdownR: 2, recoveryFactor: 1, maxLossStreak: 2, maxWinStreak: 1 });
    expect(m.profitFactor).toBeCloseTo(5 / 3); expect(m.payoff).toBeCloseTo(2.5);
    expect(m.endEquity).toBeCloseTo(10_000 * 1.02 * 0.99 * 0.99 * 1.03 * 0.99);
    expect(equityCurve(ts, 1, 100).map((p) => p.ddR)).toEqual([0, -1, -2, 0, -1]);
  });
  test("no trades gives zeros, not NaN", () => { for (const v of Object.values(computeMetrics([], 1, 100))) expect(Number.isFinite(v)).toBe(true); });
  test("session totals add up to the total, and filters use the chosen zone's day", () => {
    const { trades } = runBacktest(strat("long when close > open\nstop 1%"), market("1h", 90));
    expect(bySession(trades).reduce((a, b) => a + b.totalR, 0)).toBeCloseTo(computeMetrics(trades, 1, 1).totalR, 8);
    const late = [mk(1, 0, { entryTime: Date.UTC(2025, 0, 6, 23) })];
    expect(filterTrades(late, { from: "2025-01-07" }, "UTC")).toHaveLength(0);
    expect(filterTrades(late, { from: "2025-01-07" }, "Africa/Johannesburg")).toHaveLength(1);
  });
  test("Monte Carlo is repeatable and needs a sample", () => {
    expect(monteCarlo(ts)).toBeNull();
    const many = Array.from({ length: 100 }, (_, i) => mk(i % 3 ? -1 : 2.5, i));
    expect(monteCarlo(many)).toEqual(monteCarlo(many));
  });
});

describe("csv", () => {
  test("TradingView export", () => {
    const { series } = parseCsv("time,open,high,low,close,Volume\n1736150400,1,3,1,2,10\n1736154000,2,4,2,3,11\n1736157600,3,4,2,3,12\n", "X");
    expect(series).toMatchObject({ tf: "1h", length: 3 }); expect(series.t[0]).toBe(1736150400000);
  });
  test("MetaTrader export, with a broken row", () => {
    const r = parseCsv("<DATE>\t<TIME>\t<OPEN>\t<HIGH>\t<LOW>\t<CLOSE>\t<TICKVOL>\n2025.01.06\t00:00:00\t1\t2\t1\t2\t5\n2025.01.06\t00:15:00\t1\t0.5\t1\t2\t5\n2025.01.06\t00:30:00\t2\t2\t1\t2\t5\n2025.01.06\t00:45:00\t2\t2\t1\t2\t5\n2025.01.06\t01:00:00\t2\t2\t1\t2\t5\n", "X");
    expect(r.series.tf).toBe("15m"); expect(r.series.length).toBe(4); expect(r.warnings.join()).toMatch(/1 row skipped.*UTC/);
  });
  test("useful error", () => expect(() => parseCsv("a,b\n1,2\n3,4", "X")).toThrow(/Missing column/));
});

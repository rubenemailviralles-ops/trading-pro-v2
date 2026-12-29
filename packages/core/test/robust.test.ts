import { describe, expect, test } from "vitest";
import { CHALLENGES, compile, computeMetrics, insights, monteCarlo, simulateChallenge, suggestRange, tunables, walkForward, withValues, type GridRun, type Trade } from "../src/index";

const H = 3_600_000, D = 24 * H, T0 = Date.UTC(2025, 0, 6, 14);
const mk = (r: number, i: number, x: Partial<Trade> = {}): Trade => ({ id: i, side: "long", entryIdx: i, exitIdx: i, entryTime: T0 + i * D, exitTime: T0 + i * D + H, entry: 1, exit: 1, initialStop: 0, target: null, risk: 1, r, feesR: 0, mfeR: Math.max(r, 0), maeR: Math.min(r, 0), mfePrice: 1, mfeIdx: i, bars: 1, reason: "stop", ambiguous: false, session: "newyork", stopPath: [], ...x });

describe("tunable numbers", () => {
  const src = `strategy "EMA 9 test 5"
ema9 = ema(close, 9) # not 7
t4 = ema(close, 200) on 4h
top = highest(high, 20)[1]
rng = range_high(09:30, 10:00, newyork)
long when ema9 crosses above top and rsi(14) > 55.5
stop 1.5 * atr(14)
target 3R
trail 2% after 1R
exit after 12 bars
max 3 trades per day
risk 1%`;
  test("finds settings and skips names, times, timeframes, look-backs, comments and account rules", () => {
    expect(tunables(src).map((p) => [p.line, p.value, p.whole])).toEqual([[2, 9, true], [3, 200, true], [4, 20, true], [6, 14, true], [6, 55.5, false], [7, 1.5, false], [7, 14, true], [8, 3, false], [9, 2, false], [9, 1, false], [10, 12, true]]);
  });
  test("every suggested value still compiles", () => {
    expect(compile(src).ok).toBe(true);
    for (const p of tunables(src)) for (const v of suggestRange(p)) { const r = compile(withValues(src, [p], [v])); expect(r.ok, `${p.text} -> ${v}`).toBe(true); }
  });
  test("two values on one line change together", () => { const [a, b] = tunables(src).filter((p) => p.line === 7); expect(withValues(src, [a, b], [2.25, 100]).split("\n")[6]).toBe("stop 2.25 * atr(100)"); });
});

describe("walk-forward", () => {
  const run = (values: number[], f: (i: number) => number): GridRun => ({ values, t: Float64Array.from({ length: 800 }, (_, i) => i), r: Float64Array.from({ length: 800 }, (_, i) => f(i)) });
  const wob = (i: number) => (i % 2 ? 0.5 : -0.5);
  test("picks on the past only: a setting that turns good later is not chosen early", () => {
    const early = run([1], (i) => wob(i) + (i < 300 ? 0.2 : -0.2)), late = run([2], (i) => wob(i) + (i < 300 ? -0.2 : 0.2));
    const w = walkForward([early, late], 0, 800);
    expect(w.folds.map((f) => f.values?.[0])).toEqual([1, 1, 2, 2, 2]);
    // The first unseen stretch is exactly where the old favourite stops working, and that loss must show.
    expect(w.folds[0].test!.avgR).toBeCloseTo(-0.2); expect(w.r).toHaveLength(500);
  });
  test("stands aside when nothing worked", () => expect(walkForward([run([1], (i) => wob(i) - 0.1)], 0, 800).r).toHaveLength(0));
});

describe("prop challenge", () => {
  const two = CHALLENGES.twoStep.rules, one = CHALLENGES.oneStep.rules;
  const at = (rs: number[], x: (i: number) => Partial<Trade> = () => ({})) => rs.map((r, i) => mk(r, i, x(i)));
  test("steady winner passes both phases and waits for the minimum days", () => {
    const r = simulateChallenge(at(Array(60).fill(1)), { ...two, targets: [2, 2] }, 1);
    expect(r.daily + r.max).toBe(0); expect(r.passed).toBeGreaterThan(50); expect(r.medianDays).toBeCloseTo(7, 0);
  });
  test("losses on one day hit the daily limit, spread out they hit the total", () => {
    const sameDay = at(Array(12).fill(-1), (i) => ({ entryTime: T0 + i * 60_000, exitTime: T0 + i * 60_000 + 1 }));
    expect(simulateChallenge(sameDay, two, 1).daily).toBeGreaterThan(0);
    const spread = simulateChallenge(at(Array(30).fill(-1)), two, 1);
    expect(spread.max).toBeGreaterThan(0); expect(spread.daily).toBe(0);
  });
  test("an open loss breaches even when the trade ends as a winner", () => expect(simulateChallenge(at(Array(20).fill(1), () => ({ maeR: -6 })), two, 1).daily).toBe(20));
  test("a trailing limit follows the high", () => {
    const rs = [...Array(8).fill(1), ...Array(11).fill(-1)];
    expect(simulateChallenge(at(rs), { ...one, targets: [50] }, 1).max).toBeGreaterThan(simulateChallenge(at(rs), { ...one, targets: [50], drawdown: "static" }, 1).max);
  });
});
test("Monte Carlo fan is ordered and ends where the totals do", () => {
  const m = monteCarlo(Array.from({ length: 120 }, (_, i) => mk(i % 3 ? -1 : 2.5, i)))!;
  m.fan.at.forEach((_, i) => expect(m.fan.p5[i] <= m.fan.p25[i] && m.fan.p25[i] <= m.fan.p50[i] && m.fan.p50[i] <= m.fan.p95[i]).toBe(true));
  expect(m.fan.p50.at(-1)).toBeCloseTo(m.totalR.p50, 6);
});
test("insights speak only when the evidence is there", () => {
  expect(insights([mk(1, 0)])[0].title).toMatch(/Too few/);
  const mixed = Array.from({ length: 200 }, (_, i) => (i % 2 ? mk(i % 4 === 1 ? 1.5 : -0.5, i, { session: "london" }) : mk(i % 8 ? -1 : 0.5, i, { session: "asia" })));
  const t = insights(mixed).map((x) => x.title).join("|");
  expect(t).toMatch(/Asia costs money/); expect(t).toMatch(/London is the strongest/);
  const noise = Array.from({ length: 200 }, (_, i) => mk(i % 2 ? 1 : -1, i, { session: i % 4 < 2 ? "asia" : "london", mfeR: 0.5 }));
  expect(insights(noise).filter((x) => x.tone !== "note")).toEqual([]);
});
test("Sortino and Calmar are finite and ordered sensibly", () => { const m = computeMetrics(Array.from({ length: 100 }, (_, i) => mk(i % 3 ? 1 : -1, i)), 1, 1000); expect(m.sortino).toBeGreaterThan(m.sharpe); expect(m.calmar).toBeGreaterThan(0); });

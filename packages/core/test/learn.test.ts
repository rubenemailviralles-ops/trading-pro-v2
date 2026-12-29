import { describe, expect, test } from "vitest";
import { atr, compile, learnFromDrawings, drawnOutcome, caught, runBacktest, type DrawnTrade } from "./learn-helpers";
import { market, strat } from "./helpers";

const s = market("15m", 200), a = atr(s, 14);
/** Draws trades exactly where a known strategy fires, off by up to a bar as a person would be. */
function drawFrom(script: string, count: number, stopAtr = 2, r = 3): DrawnTrade[] {
  const ev = strat(script).evaluate(s), out: DrawnTrade[] = [], spots: [number, "long" | "short"][] = [];
  for (let i = 400; i < s.length - 100; i++) { if (ev.allow[i] && ev.long?.[i] === 1) spots.push([i, "long"]); if (ev.allow[i] && ev.short?.[i] === 1) spots.push([i, "short"]); }
  const step = Math.floor(spots.length / count);
  for (let k = 0; k < count; k++) { const [i0, side] = spots[k * step], i = i0 + (k % 2), d = side === "long" ? 1 : -1, risk = stopAtr * a[i]; out.push({ id: String(k), side, t: s.t[i], entry: s.c[i], stop: s.c[i] - d * risk, target: s.c[i] + d * risk * r, note: "", source: "demo", symbol: "S", tf: "15m" }); }
  return out;
}
describe("learning from drawings recovers the idea behind them", () => {
  test.each([
    ["RSI pullback", "long when rsi(14) crosses above 30\nshort when rsi(14) crosses below 70\nstop 1%", "rsi14 crosses above 30"],
    ["breakout", "long when close crosses above highest(high, 50)[1]\nshort when close crosses below lowest(low, 50)[1]\nstop 1%", "close crosses above high50"],
    ["EMA cross", "long when ema(20) crosses above ema(50)\nshort when ema(20) crosses below ema(50)\nstop 1%", "ema20 crosses above ema50"],
    ["sweep", "long when low < lowest(low, 50)[1] and close > lowest(low, 50)[1]\nshort when high > highest(high, 50)[1] and close < highest(high, 50)[1]\nstop 1%", "low < low50"],
  ])("%s", (_n, src, want) => {
    const l = learnFromDrawings(s, drawFrom(src, 12));
    expect(l.script).toContain(want); expect(compile(l.script).ok).toBe(true);
    expect(l.stopAtr).toBeCloseTo(2, 0); expect(l.targetR).toBe(3); expect(l.found[0].hits).toBeGreaterThanOrEqual(11);
  });
  test("finds the session the drawings share", () => expect(learnFromDrawings(s, drawFrom("long when rsi(14) crosses above 40\nshort when rsi(14) crosses below 60\nstop 1%\nsession london", 12)).script).toMatch(/session london\n/));
  test("the learned rules take most of the drawings again", () => {
    const d = drawFrom("long when rsi(14) crosses above 30\nshort when rsi(14) crosses below 70\nstop 1%", 12), t = runBacktest(strat(learnFromDrawings(s, d).script), s).trades;
    expect(d.filter((x) => caught(s, x, t)).length).toBeGreaterThanOrEqual(6);
  });
});
test("random drawings are not dressed up as a pattern", () => {
  let weak = 0;
  for (let seed = 1; seed <= 10; seed++) {
    let x = seed * 7919; const rnd = () => (x = (x * 48271) % 2147483647) / 2147483647;
    const d = Array.from({ length: 10 }, (_, k): DrawnTrade => { const i = 400 + Math.floor(rnd() * (s.length - 600)), long = rnd() > 0.5; return { id: String(k), side: long ? "long" : "short", t: s.t[i], entry: s.c[i], stop: s.c[i] * (long ? 0.99 : 1.01), target: null, note: "", source: "demo", symbol: "S", tf: "15m" }; });
    try { if (learnFromDrawings(s, d).warnings.some((w) => /No single setup/.test(w))) weak++; } catch (e) { expect((e as Error).message).toMatch(/don't share a setup/); weak++; }
  }
  expect(weak).toBeGreaterThanOrEqual(8);
});
test("few drawings are flagged, drawings off the chart are counted, empty is an error", () => {
  const d = drawFrom("long when rsi(14) crosses above 30\nstop 1%", 3);
  expect(learnFromDrawings(s, d).warnings[0]).toMatch(/very little/);
  expect(() => learnFromDrawings(s, d.slice(0, 2))).toThrow(/at least 3/);
  expect(learnFromDrawings(s, [...d, { ...d[0], t: 1 }]).outside).toBe(1);
  expect(() => learnFromDrawings(s, [{ ...d[0], t: 1 }])).toThrow(/inside the loaded history/);
});
test("a drawing's outcome follows the backtester's fill rules", () => {
  const [d] = drawFrom("long when rsi(14) crosses above 30\nstop 1%", 1), o = drawnOutcome(s, { ...d, target: d.entry + (d.entry - d.stop) });
  expect(o.r === null || Math.abs(Math.abs(o.r) - 1) < 0.5).toBe(true);
});

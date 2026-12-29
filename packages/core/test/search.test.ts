import { describe, expect, test } from "vitest";
import { DEMO_SYMBOLS, DemoMarket, SETUPS, compile, correlation, defaultCosts, describeIdea, firedSetups, ideaKey, ideaScript, judge, marketState, mutate, nudged, randomIdea, realTrades, runBacktest, seeded, seriesFromBars, setupScript, strategyNow, weekly, type Tried } from "../src/index";

const DAY = 86_400_000, from = Date.UTC(2018, 0, 1), to = Date.UTC(2026, 0, 1);
/** Trade results with a chosen true edge: 2R winners and 1R losers at random times. Test material only. */
const made = (rnd: () => number, edge: number, n: number): Tried => {
  const t = Float64Array.from({ length: n }, () => from + rnd() * (to - from)).sort(), win = (1 + edge) / 3;
  return { idea: randomIdea(rnd, "1h"), t, r: Float64Array.from({ length: n }, () => (rnd() < win ? 2 : -1)) };
};
describe("the search is hard to fool", () => {
  test("hundreds of worthless ideas: nothing gets through, though the best looks good on paper", async () => {
    let passed = 0, bestLooks = 0;
    for (let seed = 1; seed <= 12; seed++) {
      const r = seeded(seed), res = await judge(Array.from({ length: 300 }, () => made(r, 0, 150 + Math.floor(r() * 500))), from, to, { seed });
      if (res.judged.some((j) => j.verdict === "passed")) passed++; if (res.judged[0].score > 2) bestLooks++;
      expect(res.counts.few + res.counts.luck + res.counts.unseen + res.counts.passed).toBe(300);
    }
    expect(bestLooks).toBeGreaterThanOrEqual(10); expect(passed).toBeLessThanOrEqual(1);
  }, 60_000);
  test("a real edge hidden among them is found", async () => {
    let found = 0;
    for (let seed = 1; seed <= 8; seed++) {
      const r = seeded(seed + 50), all = Array.from({ length: 300 }, () => made(r, 0, 400)), real = made(r, 0.3, 700); all.push(real);
      const res = await judge(all, from, to, { seed }); if (res.judged.some((j) => j.verdict === "passed" && j.idea === real.idea)) found++;
    }
    expect(found).toBeGreaterThanOrEqual(7);
  }, 60_000);
  test("an edge that stopped working is rejected by the unseen part", async () => {
    const r = seeded(9), x = made(r, 0.4, 900), split = from + (to - from) * 0.7; x.r.forEach((_, i) => { if (x.t[i] >= split) x.r[i] = -1; });
    expect((await judge([x, ...Array.from({ length: 50 }, () => made(r, 0, 300))], from, to)).judged.find((j) => j.idea === x.idea)!.verdict).toBe("unseen");
  });
  test("searching the same market again raises the bar", async () => {
    const r = seeded(3), all = Array.from({ length: 200 }, () => made(r, 0, 400)), a = await judge(all, from, to), b = await judge(all, from, to, { searches: 5 }); expect(b.bar).toBeGreaterThan(a.bar);
  });
});
test("every idea it can invent compiles, reads clearly and can be nudged", () => {
  const r = seeded(4), keys = new Set<string>();
  for (const tf of ["5m", "1h", "4h", "1d"] as const) for (let i = 0; i < 250; i++) { const x = i % 2 ? randomIdea(r, tf) : mutate(randomIdea(r, tf), r, tf), c = compile(ideaScript(x)); if (!c.ok) throw new Error(ideaScript(x) + JSON.stringify(c.errors)); keys.add(ideaKey(x)); expect(describeIdea(x)).toMatch(/stop [\d.]+ x ATR/); }
  expect(keys.size).toBeGreaterThan(800); expect(nudged(ideaScript(randomIdea(r, "1h"))).length).toBeGreaterThan(3);
});
test("weekly totals and correlation", () => {
  const w = weekly({ t: Float64Array.of(0, DAY, 8 * DAY, 99 * DAY), r: Float64Array.of(1, 2, -1, 5) }, 0, 14 * DAY); expect([...w]).toEqual([3, -1]);
  const a = Float64Array.of(1, 2, 3, 4); expect(correlation(a, a)).toBeCloseTo(1); expect(correlation(a, a.map((x) => -x))).toBeCloseTo(-1);
});
test("quiet minutes the exchange fills with a repeated price are dropped, not traded", () => {
  const row = (timestamp: string, volume: string) => ({ timestamp, open: "45.05", high: "45.05", low: "45.05", close: "45.05", volume });
  expect(realTrades([row("1500000120", "0.00000000"), row("1500000180", "2.5")])).toEqual([{ t: 1500000180000, o: 45.05, h: 45.05, l: 45.05, c: 45.05, v: 2.5 }]);
});
test("scanner: setups match what a backtest would have signalled, and open trades are reported", () => {
  const all = new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]).bars("15m", Date.UTC(2025, 3, 1), Date.UTC(2025, 4, 1)); let seen = 0, held = 0;
  for (const s of SETUPS) expect(compile(setupScript(s.id)).ok).toBe(true);
  for (let end = 1500; end < 1560; end++) {
    const s = seriesFromBars("B", "15m", all.slice(0, end + 1));
    for (const f of firedSetups(s, 1)) {
      const next = seriesFromBars("B", "15m", all.slice(0, end + 2)), c = compile(setupScript(f.setup)); if (!c.ok) throw new Error();
      const now = strategyNow(c.strategy, s, defaultCosts("demo", "B")), bt = runBacktest(c.strategy, next, { costs: defaultCosts("demo", "B"), startEquity: 1 }); if (now.signal) { seen++; expect(bt.trades.at(-1)).toMatchObject({ entryIdx: end + 1, side: f.side }); } if (now.open) held++;
    }
    const m = marketState(s); expect(m.rsi).toBeGreaterThan(0); expect(m.rsi).toBeLessThan(100); expect(m.heat).toBeGreaterThan(0);
  }
  expect(seen).toBeGreaterThan(10); expect(held).toBeGreaterThan(0);
});

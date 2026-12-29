import { expect, test } from "vitest";
import { DEMO_SYMBOLS, DemoMarket, compile, equityCurve, runBacktest, seriesFromBars, sizeTrade } from "../src";

const s = seriesFromBars("B", "15m", new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]).bars("15m", Date.UTC(2025, 1, 1), Date.UTC(2025, 7, 1)));
const costs = { commissionBps: 5.5, slippageBps: 2 };
const run = (more: string) => { const c = compile(`long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 1.5 * atr(14)\ntarget 2R\n${more}`); if (!c.ok) throw new Error(c.errors[0].message); return runBacktest(c.strategy, s, { costs, startEquity: 10_000 }).trades; };

test("a full loss is exactly the amount risked, with commission and slippage in it", () => {
  const stopped = run("").filter((t) => t.reason === "stop"); expect(stopped.length).toBeGreaterThan(50);
  // The only thing that can lose more is price jumping over the stop.
  const clean = stopped.filter((t) => { const raw = t.exit / (1 - (t.side === "long" ? 1 : -1) * 0.0002); return Math.abs(raw / t.initialStop - 1) < 1e-12; });
  expect(clean.length).toBeGreaterThan(stopped.length * 0.9); for (const t of clean) expect(t.r).toBeCloseTo(-1, 9);
  for (const t of stopped) expect(t.r).toBeLessThan(-1 + 1e-9);
  const curve = equityCurve(clean.slice(0, 1), 1, 10_000); expect(curve[0].equity).toBeCloseTo(9900, 6);
});
test("the same holds when the plan adds to the trade and every add filled", () => {
  const all = run("add 50% at -0.4R\nadd 30% at -0.7R").filter((t) => t.reason === "stop" && t.fills?.length === 2 && t.bars > 1); expect(all.length).toBeGreaterThan(30);
  // Adds fill at their own price; a jump over a level moves the fill, so most are exact and the rest are close.
  expect(all.filter((t) => Math.abs(t.r + 1) < 1e-6).length).toBeGreaterThan(all.length * 0.6); for (const t of all) expect(t.r).toBeGreaterThan(-1.2);
});
test("the sums on screen add up, by hand", () => {
  const p = { side: "short" as const, entry: 200, initialStop: 204, risk: 4 }, z = sizeTrade(p, 25_000, 2, { commissionBps: 10, slippageBps: 5 });
  expect(z.money).toBe(500); expect(z.entryFee).toBeCloseTo(0.2); expect(z.slippage).toBeCloseTo(0.102); expect(z.exitFee).toBeCloseTo(0.204102); expect(z.total).toBeCloseTo(4.506102);
  expect(z.exact * z.total).toBeCloseTo(500, 9); expect(z.pct).toBeCloseTo(2, 9);
  const down = sizeTrade(p, 25_000, 2, z.costs, { qty: Math.floor(z.exact) }); expect(down.loss).toBeCloseTo(110 * 4.506102, 6); expect(down.pct).toBeLessThan(2); expect(down.value).toBe(22_000);
});

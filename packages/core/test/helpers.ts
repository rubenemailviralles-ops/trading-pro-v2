import { compile, seriesFromBars, DemoMarket, DEMO_SYMBOLS, type Bar, type BarSeries, type CompiledStrategy, type Timeframe } from "../src/index";

export function strat(src: string): CompiledStrategy {
  const r = compile(src);
  if (!r.ok) throw new Error(r.errors.map((e) => `${e.line}: ${e.message}`).join("\n"));
  return r.strategy;
}
const demo = new DemoMarket(DEMO_SYMBOLS["SIM-NAS100"]);
export const market = (tf: Timeframe, days = 60): BarSeries =>
  seriesFromBars("SIM", tf, demo.bars(tf, Date.UTC(2025, 1, 1), Date.UTC(2025, 1, 1) + days * 86_400_000));

/** Bars from [o,h,l,c] rows, 1h apart. */
export function bars(rows: [number, number, number, number][], start = Date.UTC(2025, 0, 6)): BarSeries {
  return seriesFromBars("T", "1h", rows.map(([o, h, l, c], i): Bar => ({ t: start + i * 3_600_000, o, h, l, c, v: 1 })));
}

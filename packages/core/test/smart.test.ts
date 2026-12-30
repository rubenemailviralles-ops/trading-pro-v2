import { describe, expect, test } from "vitest";
import { compile, explain, parse, readMarket, translate, type DrawnName } from "../src";
import { bars, strat } from "./helpers";

const LONG = `Typical Automation-Friendly Sequence (Long Example)
Mark liquidity levels (Asia/London H/L, 1H/4H swings, etc.).
Price sweeps a clear low (takes sell-side liquidity).
5-minute chart shows a Break of Structure upward or Inverse FVG.
Price retraces into a 5-minute FVG or Equilibrium (50%) of the displacement move.
On the 1-minute chart, get a final BOS or Inverse FVG in the long direction → enter.
Stop-loss just beyond the sweep extreme.
Targets = next untapped liquidity pools (previous highs, session highs, etc.).`;
const SHORT = "looking for liq sweep on 4h and then going to 5 minite afther liquidity sweep and looking for a fvg to enter if we are thinking sweep will reverse";
const read = (t: string, drawn?: DrawnName[]) => { const r = translate(readMarket(t).rest, drawn), e = explain(parse(r.script).ast), get = (k: string) => e.find((x) => x.label === k)?.text ?? null; expect(compile(r.script).ok, r.script).toBe(true); return { ...r, buy: get("Buy"), sell: get("Sell"), sl: get("Stop loss"), tp: get("Take profit") }; };

describe("strategies told in steps", () => {
  test("the long example: levels, sweep, 5m shift, retrace, 1m confirmation, stop and targets", () => {
    const r = read(LONG);
    expect(r.tf).toBe("1m"); expect(r.unread).toEqual([]);
    expect(r.buy).toBe("when price sweeps the Asia low, the London low, the last swing low on the 1h chart or the last swing low on the 4h chart and closes back above it, then structure breaks upward on the 5m chart or a bearish fair value gap is closed above (inverse FVG) on the 5m chart, then price comes back into the bullish fair value gap on the 5m chart or the bar's low is at or below the middle of the move (50%), then structure breaks upward or a bearish fair value gap is closed above (inverse FVG)");
    expect(r.sell).toMatch(/^when price sweeps the Asia high.*then structure breaks downward on the 5m chart/); expect(r.sl).toMatch(/just beyond the lowest point since the sweep for buys/); expect(r.tp).toMatch(/nearest above price of the Asia high, the London high/);
    expect(r.assumptions.join()).toMatch(/longs only/);
  });
  test("the short example, typing mistakes included: 4h sweep, then a 5m gap, both ways", () => {
    const r = read(SHORT); expect(r.tf).toBe("5m"); expect(r.unread).toEqual([]);
    expect(r.buy).toBe("when price sweeps the last swing low on the 4h chart and closes back above it, then price comes back into the bullish fair value gap"); expect(r.sell).toBe("when price sweeps the last swing high on the 4h chart and closes back below it, then price comes back into the bearish fair value gap");
  });
  test.each([
    ["wait for asia high to get swept, then 5m mss, enter on fvg, sl above the sweep, tp asia low", null, "when price sweeps the Asia high and closes back below it, then structure breaks downward, then price comes back into the bearish fair value gap", "5m"],
    ["15m order block entry after bos, stop below the order block, target 3R, risk 0.5%, longs only", "when structure breaks upward, then price comes back into the bullish order block", null, "15m"],
    ["buy when price sweeps the london low and rsi is below 30 on 5m, stop 1%, tp 2R", "when price sweeps the London low and closes back above it and RSI(14) is below 30", null, "5m"],
    ["1h liquidity sweep then 5 min choch then ifvg entry", "when price sweeps the last swing low on the 1h chart and closes back above it, then structure breaks upward, then a bearish fair value gap is closed above (inverse FVG)", "when price sweeps the last swing high on the 1h chart and closes back below it, then structure breaks downward, then a bullish fair value gap is closed below (inverse FVG)", "5m"],
  ])("%s", (t, buy, sell, tf) => expect(read(t)).toMatchObject({ buy, sell, tf, unread: [] }));
  test("what it can't use is said", () => expect(read(`${SHORT}, only when the moon is full`).unread.join()).toMatch(/moon/));
});

test("a sweep, a gap and a retrace, bar by bar, give one entry", () => {
  const flat = Array.from({ length: 12 }, (): [number, number, number, number] => [100, 101, 99.5, 100]);
  // A swing low at 98, a dip under it that closes back above, then three candles up that leave a gap, then the way back into it.
  const rows: [number, number, number, number][] = [...flat, [100, 100.5, 98, 99.5], [99.5, 101, 99, 100.5], [100.5, 101, 99.6, 100], [100, 100.6, 99.4, 99.8], [99.8, 100, 97, 98.6], [98.6, 99.4, 98.3, 99.2], [99.2, 102, 99.1, 101.8], [101.8, 103, 100.4, 102.6], [102.6, 102.8, 101.5, 102], [102, 102.2, 100.2, 101.2], [101.2, 102.5, 100.1, 102.3]];
  const s = bars(rows), st = strat("low3 = swing_low(3, 3)\nswept = sweep_low(low3, 10)\ngap = followed(swept, new_bull_fvg(0.1), 20)\nback = followed(gap, in_bull_fvg(0.1), 20)\nlong when first_since(swept, back)\nstop long at lowest_since(swept, lowest(low, 5))"), v = st.evaluate(s);
  const at = (e: string) => { const l = strat(`long when ${e}\nstop 1%`).evaluate(s).long!; return [...l].flatMap((x, i) => (x === 1 ? [i] : [])); };
  expect(at("sweep_low(swing_low(3, 3), 10)")).toEqual([16]); expect(at("new_bull_fvg(0.1)")).toEqual([19]);
  expect([...v.long!].flatMap((x, i) => (x === 1 ? [i] : []))).toEqual([21]); expect((v.stop as { long: Float64Array }).long[21]).toBe(97);
});

describe("indicators and drawings by name", () => {
  const D: DrawnName[] = [{ label: "Trend line 1", name: "trendline1", def: 'trendline1 = line("2026-01-01 00:00", 100, "2026-01-02 00:00", 110)' }, { label: "Zone 1", name: "zone1_top", def: 'zone1_top = level("2026-01-01 00:00", 100)\nzone1_bottom = level("2026-01-01 00:00", 90)', edges: ["zone1_top", "zone1_bottom"] }];
  test.each([
    ["buy when price bounces off michaels bands and the bands are green, sell the opposite, stop 1.5 atr", "when Michael's Bands are green and price touches the top of Michael's Bands and closes above the bottom of Michael's Bands", "when Michael's Bands are red and price touches the bottom of Michael's Bands and closes below the top of Michael's Bands"],
    ["buy when micheals bands turn green, sell when micheals bands turn red, stop 2 atr", "when Michael's Bands turn green", "when Michael's Bands turn red"],
    ["buy when price crosses above the hull ma 55, sell when it crosses below, stop 2%", "when price crosses above the hull moving average(55)", "when price crosses below the hull moving average(55)"],
    ["buy when 21 hma crosses above 55 hma, stop 1%", "when the hull moving average(21) crosses above the hull moving average(55)", null],
    ["buy when mfi below 20 and price above vwma 50 on 1h, stop 1%", "when the money flow index(14) is below 20 and price is above the volume-weighted moving average(50) on the 1h chart", null],
    ["long when cci crosses above -100, short when cci crosses below 100, stop 1 atr", "when the commodity channel index(20) crosses above -100", "when the commodity channel index(20) crosses below 100"],
    ["buy when price breaks above my trend line, stop 1%", "when price crosses above the trend line you drew", null],
    ["buy when price bounces off the zone, sell when price breaks below trend line 1, stop 1%", "when price touches the level you drew at 100 and closes above the level you drew at 90", "when price crosses below the trend line you drew"],
  ])("%s", (t, buy, sell) => expect(read(t, D)).toMatchObject({ buy, sell, unread: [] }));
  test("a stop below a drawn line and a target at a band", () => { const r = read("buy when price is above the cloud, stop below my trend line, target at donchian channel 20", D); expect(r.script).toMatch(/stop long at trendline1 - 0\.1 \* atr14\ntarget long at dc_upper\(20\)\[1\]/); });
});

import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DEMO_SYMBOLS, DemoMarket, FUNCTIONS, compile, expandAst, moment, parse, seriesFromBars, show, sliceSeries, toPine, usesDrawings } from "../src";
import { everyCall, strat } from "./helpers";

const START = Date.UTC(2025, 2, 1), DAY = 86_400_000, bars = new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]).bars("15m", START, START + 20 * DAY).map((x) => ({ ...x, v: Math.round(x.v) + 1 })), s = seriesFromBars("S", "15m", bars);
const value = (e: string, on = s) => (strat(`long when close > 0\nstop ${e}`).evaluate(on).stop as { v: Float64Array }).v;

/** Values worked out by TA-Lib, pandas-ta and SciPy on the same bars, at bars 900, 1400 and 1900. */
const outside = JSON.parse(readFileSync(join(import.meta.dirname, "reference.json"), "utf8")) as Record<string, number[]>;
test.each(Object.entries(outside))("%s matches independent libraries", (e, want) => { const v = value(e); [900, 1400, 1900].forEach((i, k) => expect(Math.abs(v[i] - want[k])).toBeLessThanOrEqual(1e-4 * Math.max(1e-6, Math.abs(want[k]), ...want.map(Math.abs)))); });

test("Michael's Bands are the 12 and 21 EMA, green while the 12 is on top", () => {
  const f = value("michaels_fast()"), w = value("michaels_slow()"), e12 = value("ema(12)"), e21 = value("ema(21)"), top = value("michaels_top()"), low = value("michaels_bottom()"), t = value("michaels_trend()"); let green = 0, red = 0;
  for (let i = 100; i < s.length; i++) { expect(f[i]).toBe(e12[i]); expect(w[i]).toBe(e21[i]); expect(top[i]).toBe(Math.max(e12[i], e21[i])); expect(low[i]).toBe(Math.min(e12[i], e21[i])); expect(t[i]).toBe(e12[i] >= e21[i] ? 1 : -1); if (t[i] > 0) green++; else red++; }
  expect(Math.min(green, red)).toBeGreaterThan(200);
});
test("every function starts late with the same values, so live trading sees what the test saw", () => {
  for (const { e, cond } of everyCall(START)) {
    // Running totals depend on where they start by nature. What matters there is how they move.
    if (/^(cum|obv|adl|nvi|pvi|pvt|asi|bar_number|day_sum|year_|special_k)/.test(e) || FUNCTIONS[e.split("(")[0]].args.includes("time")) continue;
    const st = strat(cond ? `long when ${e}\nstop 1%` : `long when close > 0\nstop ${e}`), get = (x: typeof s) => (cond ? st.evaluate(x).long! : (st.evaluate(x).stop as { v: Float64Array }).v), all = get(s), need = st.warmup("15m"), from = Math.max(0, s.length - need - 50), late = get(sliceSeries(s, from, s.length));
    if (!from) continue;
    for (let i = need; i < late.length; i++) { const a = all[i + from], b = late[i]; if (Number.isNaN(a) !== Number.isNaN(b) || Math.abs(a - b) > Math.max(1e-9, Math.abs(a) * 2e-3)) throw new Error(`${e}: ${a} from the start, ${b} when started ${need} bars back`); }
  }
});

describe("drawings", () => {
  const at = (i: number) => moment(s.t[i]), L = `line("${at(200)}", 100, "${at(300)}", 150)`;
  test("a line runs through both points, goes on to the right, and does not exist before its last point", () => {
    const v = value(L); expect(v[299]).toBeNaN(); expect(v[300]).toBeCloseTo(150, 9); expect(v[400]).toBeCloseTo(200, 9);
    const later = value(`line("${at(200)}", 100, "${at(300)}", 150, "${at(350)}")`); expect(later[349]).toBeNaN(); expect(later[350]).toBeCloseTo(175, 9);
  });
  test("a level, an anchored VWAP and a moment each count from where they were placed", () => {
    const l = value(`level("${at(500)}", 60000.5)`); expect(l[499]).toBeNaN(); expect(l[500]).toBe(60000.5);
    const a = value(`avwap("${at(500)}")`); expect(a[499]).toBeNaN(); expect(a[500]).toBeCloseTo((s.h[500] + s.l[500] + s.c[500]) / 3, 6);
    const st = strat(`long when after("${at(500)}")\nstop 1%`).evaluate(s).long!; expect([st[499], st[500]]).toEqual([0, 1]);
    // Without the bars back to the anchor there is no VWAP, rather than a wrong one.
    expect(value(`avwap("${at(500)}")`, sliceSeries(s, 600, 900)).every((x) => Number.isNaN(x))).toBe(true);
  });
  test("they print back as they were written, and are recognised as belonging to one market", () => {
    const p = parse(`mine = ${L}\nlong when close crosses above mine\nstop 1%`); expect(p.errors).toEqual([]); expect(show(p.ast.lets[0].e)).toBe(L); expect(usesDrawings(p.ast)).toBe(true);
    expect(usesDrawings(parse(`mine = ${L}\nlong when close > open\nstop 1%`).ast), "drawn but not used").toBe(false);
  });
  test("mistakes are explained", () => {
    const err = (x: string) => { const r = compile(`long when close > ${x}\nstop 1%`); return r.ok ? "" : r.errors[0].message; };
    expect(err('level("yesterday", 5)')).toMatch(/2026-01-31 14:30/); expect(err(`level("${at(1)}", close)`)).toMatch(/needs a price/); expect(err(`${L} on 4h`)).toMatch(/can't be combined/); expect(err("pivot() on 4h")).toMatch(/can't be combined/); expect(err("linreg(close, 10, 1.5)")).toMatch(/whole number/);
  });
});
test("every function exports to TradingView: declared before use, nothing left over", () => {
  const known = new Set("sma ema wma rma rsi atr highest lowest stdev change roc rising falling barssince stoch dmi supertrend vwap crossover crossunder cum linreg correlation percentrank percentile_nearest_rank alma sar dev highestbars lowestbars tr pivothigh pivotlow valuewhen".split(" "));
  for (const { e, cond } of everyCall(START)) {
    const st = strat(cond ? `long when ${e}\nstop 1%` : `x = ${e}\nlong when x > 0\nstop 1%`), p = toPine(st.ast);
    expect(p, e).not.toMatch(/undefined|NaN|\[object|\biff\(/); for (const m of p.matchAll(/\bta\.(\w+)/g)) expect(known.has(m[1]), `${e} uses ta.${m[1]}`).toBe(true);
    for (const m of p.matchAll(/\b(f_\w+)\(/g)) expect(p, e).toMatch(new RegExp(`^${m[1]}\\(.*=>$`, "m"));
    const left = JSON.stringify(expandAst(st.ast)); for (const [n, d] of Object.entries(FUNCTIONS)) if (d.text) expect(left, e).not.toContain(`"fn":"${n}"`);
  }
});

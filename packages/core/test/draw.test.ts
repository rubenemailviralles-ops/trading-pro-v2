import { describe, expect, test } from "vitest";
import { FAVOURITES, INDICATORS, TOOLS, compile, define, forget, ideaRule, inRules, lineName, nameIndicator, nameShape, parse, rawLines, redefine, runBacktest, setExitAt, setRule, shapeEdges, shapeLines, type Pt, type Shape, type ToolId } from "../src";
import { market, strat } from "./helpers";

const s = market("15m", 20), pt = (i: number, p = s.c[i]): Pt => ({ t: s.t[i], p }), shape = (tool: ToolId, ...pts: Pt[]): Shape => ({ id: "x", tool, pts, ...nameShape(tool, []), source: "demo", symbol: "SIM", tf: "15m" });
const value = (script: string, name: string) => strat(`${script}\nlong when close > 0\nstop at ${name}`).evaluate(s).stop as { long: Float64Array };

test("every tool gives rules that compile, count from the last point, and match what is drawn", () => {
  let usable = 0;
  for (const [id, T] of Object.entries(TOOLS)) {
    const n = T.pts > 0 ? T.pts : 4, pts = Array.from({ length: n }, (_, k) => pt(200 + k * 40, s.c[200 + k * 40] * (1 + (k % 2 ? 0.01 : -0.01)))), sh = shape(id as ToolId, ...pts), lines = shapeLines(sh, s), raw = rawLines(sh, s);
    if (!lines.length) continue; usable++;
    expect(new Set(lines.map((l) => l.name)).size, id).toBe(lines.length);
    for (const l of lines) {
      const r = raw.find((x) => (x.key ? `${sh.ref}_${x.key}` : sh.ref) === l.name)!, src = `${l.name} = ${l.def}`;
      if (r.kind === "time") { expect(compile(`${src}\nlong when ${l.name}\nstop 1%`).ok, src).toBe(true); continue; }
      const v = value(src, l.name).long, first = v.findIndex((x) => !Number.isNaN(x)); expect(s.t[first], src).toBe(r.from);
      if (!r.kind) for (const i of [first, first + 50]) { const want = r.b ? r.a.p + ((r.b.p - r.a.p) / (r.b.t - r.a.t)) * (s.t[i] - r.a.t) : r.a.p; expect(Math.abs(v[i] / want - 1), src).toBeLessThan(1e-6); }
    }
  }
  expect(Object.keys(TOOLS).length).toBeGreaterThan(80); expect(usable).toBeGreaterThan(45);
});
test("a channel, a Fibonacci retracement and a zone sit where a person expects them", () => {
  const ch = rawLines(shape("channel", pt(100, 100), pt(200, 110), pt(150, 95))); expect(ch.map((x) => [x.key, x.a.p])).toEqual([["top", 100], ["mid", 95], ["bottom", 90]]);
  const fib = rawLines(shape("fib", pt(100, 100), pt(200, 200))); expect(fib.find((x) => x.key === "0_618")!.a.p).toBeCloseTo(138.2, 9); expect(fib.find((x) => x.key === "0")!.a.p).toBe(200);
  const z = shape("rect", pt(200, 90), pt(100, 120)); expect(shapeEdges(z, shapeLines(z))).toEqual(["zone1_top", "zone1_bottom"]); expect(rawLines(z)[0]).toMatchObject({ a: { p: 120 }, from: s.t[200] });
  expect(rawLines(shape("trend", pt(100)))).toEqual([]);
});

const BASE = 'strategy "Mine"\n\nfast = ema(close, 9)   # quick one\nslow = ema(close, 21)\n\nlong when fast crosses above slow\n  and close > open\nshort when fast crosses below slow\n\nstop 1.5 * atr(14)\ntarget 2R\nrisk 1%\n';
const ok = (x: string) => { expect(parse(x).errors, x).toEqual([]); return x; };
describe("changing the rules with buttons", () => {
  const L = { name: "trendline1", def: 'line("2025-02-03 00:00", 21000, "2025-02-05 00:00", 21100)' };
  test("a drawing goes in, moves, and comes out again without touching the rest", () => {
    const a = ok(define(BASE, [L])); expect(a).toContain(`slow = ema(close, 21)\ntrendline1 = ${L.def}`); expect(a).toContain("# quick one"); expect(inRules(a, ["trendline1"])).toBe(false);
    const b = ok(setRule(a, "long when", "close crosses above trendline1", "or")); expect(b).toContain("long when (fast crosses above slow and close > open)\n  or (close crosses above trendline1)"); expect(inRules(b, ["trendline1"])).toBe(true); expect(setRule(b, "long when", "close crosses above trendline1", "or")).toBe(b);
    const c = ok(redefine(b, [{ name: "trendline1", def: L.def.replace("21100", "21200") }, { name: "other", def: "5" }])); expect(c).toContain("21200"); expect(c).not.toContain("other");
    const d = ok(forget(c, ["trendline1"])); expect(d).toContain("long when fast crosses above slow and close > open"); expect(d).not.toContain("trendline1"); expect(d).toContain("short when fast crosses below slow");
  });
  test("together with the present rule, and brackets where they matter", () => { const x = ok(setRule('long when close > open or high > 5\nstop 1%\n', "long when", "close > ema(20)", "and")); expect(x).toContain("long when (close > open or high > 5)\n  and close > ema(20)"); });
  test("a first rule in an empty strategy", () => expect(ok(setRule(define('strategy "New"\n\nstop 1%\n', [L]), "long when", "close > trendline1", "replace"))).toContain("long when close > trendline1"));
  test("stop and target at a line, and back to a plain stop when the line goes", () => {
    const x = ok(setExitAt(setExitAt(define(BASE, [L]), "stop", { long: "trendline1", short: "trendline1" }), "target", { long: "slow", short: "slow" })); expect(x).toMatch(/stop long at trendline1\nstop short at trendline1/); expect(x).not.toContain("1.5 * atr"); expect(x).toMatch(/target long at slow/);
    const y = ok(forget(x, ["trendline1"])); expect(y).toContain("stop 2 * atr(14)"); expect(y).toMatch(/target long at slow/);
  });
  test("taking out a value also takes what was built on it", () => { const x = ok(forget(define(BASE, [L, { name: "higher", def: "trendline1 * 1.01" }]) + "exit long when close > higher\n", ["trendline1"])); expect(x).not.toMatch(/higher =|exit long/); });
  test("a drawn level trades from the moment it was drawn, not before", () => { const i = 600, sh = shape("hline", pt(i)), l = shapeLines(sh)[0], t = runBacktest(strat(`${l.name} = ${l.def}\nlong when close crosses above ${l.name}\nshort when close crosses below ${l.name}\nstop 1 * atr(14)\ntarget 1R`), s, { costs: { commissionBps: 0, slippageBps: 0 }, startEquity: 1e4 }).trades; expect(t.length).toBeGreaterThan(2); expect(Math.min(...t.map((x) => x.entryIdx))).toBeGreaterThan(i); });
});
test("every indicator on the list works, and so does every ready-made rule", () => {
  const long = market("15m", 60); expect(new Set(INDICATORS.map((x) => x.id)).size).toBe(INDICATORS.length); expect(INDICATORS.length).toBeGreaterThan(100); for (const f of FAVOURITES) expect(INDICATORS.some((x) => x.id === f), f).toBe(true);
  for (const x of INDICATORS) {
    const ref = nameIndicator(x, []), defs = x.lines(x.inputs.map((i) => i[1])).map((l) => ({ name: lineName(ref, l.key), def: l.def })), script = define('strategy "T"\n\nlong when close > 0\nstop 1%\n', defs);
    const c = compile(script); expect(c.ok, `${x.id} ${c.ok ? "" : c.errors[0].message}`).toBe(true);
    for (const i of x.ideas) { const y = compile(setRule(setRule(script, "long when", ideaRule(i.long, ref), "replace"), "short when", ideaRule(i.short, ref), "replace")); expect(y.ok, `${x.id}: ${i.long} ${y.ok ? "" : y.errors[0].message}`).toBe(true); if (y.ok && !/year|specialk|^env$/.test(x.id)) { const e = y.strategy.evaluate(long); expect(e.long!.some((v) => v === 1) || e.short!.some((v) => v === 1), `${x.id}: ${i.say} never happens`).toBe(true); } }
  }
  expect(nameIndicator(INDICATORS[0], ["my_michaels_fast"])).toBe("my_michaels2");
});

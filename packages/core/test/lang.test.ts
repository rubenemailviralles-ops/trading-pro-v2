import { describe, expect, test } from "vitest";
import { compile, parse, seriesFromBars, show, sliceSeries, toBotCode, toPine, translate, FUNCTIONS } from "../src/index";
import { everyCall, market, strat } from "./helpers";

const err = (src: string) => { const r = compile(src); return r.ok ? "" : r.errors.map((e) => `${e.line}|${e.message}`).join("\n"); };
const wrap = (s: string) => `${s}\nstop 1%`;

describe("errors point at the problem", () => {
  test.each([
    [wrap("long when foo > 1"), /1\|"foo" isn't defined/],
    [wrap("long when close"), /not a condition/],
    [wrap("long when close > 5 and high"), /not a condition/],
    ["long when close > open", /Add a stop/],
    ["long when close > open\nstop 2R", /can't be set in R/],
    [wrap("long when ema(close, 0) > 1"), /whole number/],
    [wrap("long when ema(close) > 1"), /ema needs more settings/],
    [wrap("ema = 5\nlong when close > ema"), /built-in word/],
    [wrap("long when constructor(5) > 1"), /no function/],
    [wrap("long when close > open\nlong when close < open"), /2\|"long when" is already set/],
    ["long when close > open\nshort when close < open\nstop long at low", /Short trades have no stop/],
    [wrap("long when (close > open"), /Missing closing/],
    [wrap("long when close > open\nclose at session end"), /needs a "session"/],
  ])("%s", (src, re) => expect(err(src)).toMatch(re));
  test("every bad line is reported", () => expect(err("a = nope\nb = nada\nlong when close > open").split("\n")).toHaveLength(2));
});

test("precedence, chaining and round-trip printing", () => {
  const p = (s: string) => show(parse(wrap(`long when ${s}`)).ast.long!);
  expect(p("close > ema(9) > ema(21)")).toBe("close > ema(close, 9) and ema(close, 9) > ema(close, 21)");
  expect(p("(close > open or high > low) and volume > 1")).toBe("(close > open or high > low) and volume > 1");
  expect(p("close - (open - low) * 2 > 0")).toBe("close - (open - low) * 2 > 0");
  expect(p("not (close > open) and close[1] > 3")).toBe("not close > open and close[1] > 3");
  for (const s of ["ema(close, 200) on 4h > close", "range_high(09:30, 10:00, newyork) < close"]) expect(p(p(s))).toBe(p(s));
});
test("a name in the script wins over a function added later, in every export", () => {
  const own = "median = highest(high, 20)[1]\nlevel = ema(close, 9)\ngap = close - level\nlong when close > median and gap > 0\nstop 2 * atr(14)", plain = "x = highest(high, 20)[1]\ny = ema(close, 9)\nz = close - y\nlong when close > x and z > 0\nstop 2 * atr(14)", s = market("15m", 20);
  expect(err(own)).toBe(""); expect([...strat(own).evaluate(s).long!]).toEqual([...strat(plain).evaluate(s).long!]); expect(toBotCode(strat(own).ast, "15m", 300)).toBe(toBotCode(strat(plain).ast, "15m", 300));
  expect(err(wrap("ohlc4 = ema(close, 9)\nlong when close > ohlc4"))).toMatch(/built-in word/);
});
test("a condition can continue on the next line", () => expect(err("long when close > open\n  and close > ema(20)\nstop 1%")).toBe(""));

/** The most important property of a backtester: the past must not change when the future arrives. */
test("no function looks ahead", () => {
  const full = market("15m", 20);
  const exprs = everyCall(full.t[0]).map((x) => x.e);
  exprs.push("ema(close, 10) on 1h", "atr(5) on 4h", "supertrend(2, 5) on 1d", "close[3]");
  for (const e of exprs) {
    const isCond = FUNCTIONS[e.split("(")[0]]?.scale === "cond";
    const st = strat(isCond ? `long when ${e}\nstop 1%` : `x = ${e}\nlong when x > 0\nstop 1%`);
    const get = (s: typeof full) => (isCond ? st.evaluate(s).long! : st.plot(s)[0]?.values ?? st.evaluate(s).long!);
    const a = get(full);
    for (const cut of [333, 700, 1111, full.length - 3]) {
      const b = get(sliceSeries(full, 0, cut));
      for (let i = 0; i < cut; i++) if (!Object.is(a[i], b[i]) && Math.abs(a[i] - b[i]) > 1e-9) throw new Error(`${e} changed at bar ${i} once later bars arrived`);
    }
  }
});

test("higher timeframe values appear only after that bar has closed", () => {
  const s = market("15m", 5);
  const v = strat("h = close on 1h\nlong when h > 0\nstop 1%").plot(s)[0].values;
  for (let i = 8; i < s.length; i++) {
    const closeT = s.t[i] + 900_000, lastHour = Math.floor(closeT / 3_600_000) * 3_600_000;
    let j = i; while (s.t[j] + 900_000 > lastHour) j--;
    expect(v[i]).toBe(s.c[j]);
  }
});
test("warm-up is long enough: starting later gives the same signals", () => {
  const st = strat("t = ema(close, 50) on 1h\nlong when ema(9) crosses above ema(21) and close > t and rsi(14) > 50\nstop 2 * atr(14)");
  const s = market("15m", 60), a = st.evaluate(s).long!, from = 1500;
  const b = st.evaluate(sliceSeries(s, from, s.length)).long!, w = st.warmup("15m");
  for (let i = w; i < b.length; i++) expect(b[i]).toBe(a[i + from]);
});

test("plain English produces scripts that compile and reports what it missed", () => {
  const r = translate("Buy when the 9 EMA crosses above the 21 EMA and RSI is above 50, sell short on the opposite, stop 2 ATR, target 3R, only when the moon is full, risk 0.5%");
  expect(r.script).toContain("long when ema9 crosses above ema21\n  and rsi14 > 50");
  expect(r.script).toContain("short when ema9 crosses below ema21\n  and rsi14 < 50");
  expect(r.script).toMatch(/stop 2 \* atr14\ntarget 3R/);
  expect(r.script).toContain("risk 0.5%");
  expect(r.unread.join()).toContain("moon");
  for (const t of ["", "asdf qwer", "buy the dip on macd cross", "short when price breaks below the 50 bar low, 2 to 1 reward to risk", "supertrend flips up, trail 2 atr after 1r"])
    expect(compile(translate(t).script).ok, t).toBe(true);
});
test("Pine export covers every function without leaving gaps", () => {
  const src = "a = supertrend(3, 10)\nb = adx(14)\nc = macd_hist(close, 12, 26, 9)\nd = range_high(09:30, 10:00, newyork)\nlong when close > d and b > 20 and c > 0 and close > a\nstop 2%\ntrail 2 * atr(14) after 1R\nsession newyork\nclose at session end";
  const p = toPine(strat(src).ast);
  expect(p).toContain("//@version=6");
  expect(p).not.toMatch(/undefined|NaN|\[object/);
});
void seriesFromBars;

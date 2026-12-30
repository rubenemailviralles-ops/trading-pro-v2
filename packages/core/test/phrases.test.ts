import { expect, test } from "vitest";
import { compile, explain, parse, readMarket, translate } from "../src";
const read = (text: string) => { const t = translate(readMarket(text).rest), e = explain(parse(t.script).ast), get = (k: string) => e.find((x) => x.label === k)?.text ?? null; expect(compile(t.script).ok, t.script).toBe(true); return { buy: get("Buy"), sell: get("Sell"), stop: get("Stop loss"), tp: get("Take profit"), unread: t.unread, guess: t.assumptions.some((a) => a.startsWith("No entry")) }; };
/** How people really type. Each is read in full, with buy and sell the right way round. */
test.each([
  ["Trade BTC on the 15m chart. Buy when the 9 EMA crosses above the 21 EMA, sell when it crosses below. Stop 1.5 ATR, target 3R, risk 1%.", "when the 9 EMA crosses above the 21 EMA", "when the 9 EMA crosses below the 21 EMA", "3 times the stop distance"],
  ["buy when ema 9 crosses ema 21 and sell when ema 9 crosses under ema 21, sl 1%, tp 2%, risk 1%", "when the 9 EMA crosses above the 21 EMA", "when the 9 EMA crosses below the 21 EMA", "2% away"],
  ["Buy when RSI is below 30 and sell when RSI is above 70. Stop loss 2%, take profit 4%. Risk 1% per trade", "when RSI(14) is below 30", "when RSI(14) is above 70", "4% away"],
  ["go long when price breaks above the 20 candle high, go short when it breaks the 20 candle low, stop 2 atr, rr 1:3", "when price is above the highest high of the last 20 bars", "when price is below the lowest low of the last 20 bars", "3 times the stop distance"],
  ["long when macd crosses above signal, short when macd crosses below signal, stop 2%, 1:2 rr", "when MACD crosses above its signal line", "when MACD crosses below its signal line", "2 times the stop distance"],
  ["if the 50 sma crosses over the 200 sma buy, if it crosses under sell. 2% stop loss", "when the 50 SMA crosses above the 200 SMA", "when the 50 SMA crosses below the 200 SMA", "none"],
  ["buy when price crosses the 200 ema and rsi above 50. stop loss below last swing low. target 2r", "when price crosses above the 200 EMA and RSI(14) is above 50", null, "2 times the stop distance"],
  ["scalp: buy when 5 ema crosses above 13 ema, vice versa for sells, 0.5% stop loss, 1% take profit", "when the 5 EMA crosses above the 13 EMA", "when the 5 EMA crosses below the 13 EMA", "1% away"],
  ["buy when supertrend turns green, sell when supertrend turns red, stop 2 atr", "when Supertrend direction crosses above 0", "when Supertrend direction crosses below 0", "none"],
  ["Buy when 10 EMA crosses 20 EMA to the upside and sell to the downside. SL 1%. TP 3%", "when the 10 EMA crosses above the 20 EMA", "when the 10 EMA crosses below the 20 EMA", "3% away"],
  ["Buy at lower bollinger band, sell at upper bollinger band, stop 1%, target 2%", "when price is below the lower Bollinger band", "when price is above the upper Bollinger band", "2% away"],
  ["buy on a bullish engulfing candle, sell on a bearish engulfing candle, stop 1%, target 2R", "when a bullish engulfing candle closes", "when a bearish engulfing candle closes", "2 times the stop distance"],
])("%s", (text, buy, sell, tp) => { const r = read(text); expect(r).toMatchObject({ buy, sell, tp, unread: [], guess: false }); });

test("what it can't read is always said, even one word", () => {
  expect(read("Buy an engulfing candle at a supply area, stop 1%, target 2R").unread.join()).toMatch(/supply/);
  expect(read("buy when price touches the 0.618 fib, stop 1%").unread.join()).toMatch(/fib/); expect(read("buy when price touches the 0.618 fib, stop 1%").guess).toBe(true);
});
test("a side that was asked for is never dropped quietly", () => { expect(read("Buy when RSI crosses above 30, sell whenever I feel like it, stop 1%").unread.join()).toMatch(/sell/); expect(read("Buy when RSI crosses above 30, stop 1%, long only").unread).toEqual([]); });
test("a buy never needs a thing and its opposite at once", () => {
  for (const s of ["long when macd is bullish cross, short when macd is bearish cross, stop 1%", "buy when supertrend is up and sell when supertrend is down, stop 1%"]) { const r = read(s); expect(r.buy).not.toMatch(/ and /); expect(r.sell).toBeTruthy(); }
});

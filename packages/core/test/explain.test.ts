import { expect, test } from "vitest";
import { explain, parse, readMarket, translate } from "../src";
const say = (text: string) => explain(parse(translate(text).script).ast).map((x) => `${x.label}: ${x.text}`);

test("an idea typed in plain words is said back in plain words", () => {
  expect(say("Buy when the 9 EMA crosses above the 21 EMA and price is above the 200 EMA on 4h. Short the opposite. Stop 1.5 ATR, target 3R, only London and New York, risk 1%.")).toEqual([
    "Buy: when price is above the 200 EMA on the 4h chart and the 9 EMA crosses above the 21 EMA", "Sell: when price is below the 200 EMA on the 4h chart and the 9 EMA crosses below the 21 EMA",
    "Stop loss: 1.5 times ATR(14) away", "Take profit: 3 times the stop distance", "Only trades: in the London and New York sessions", "Risk: 1% of the account per trade, fees and slippage included"]);
  const b = say("Buy a break of the 20 bar high. Stop below the last 10 bar low. Trail 3 ATR after 1R. Take half off at 1R."); expect(b).toContain("Buy: when price is above the highest high of the last 20 bars"); expect(b).toContain("Stop loss: at the lowest low of the last 10 bars for buys"); expect(b).toContain("Bank part: 50% of the trade at 1 times the stop distance in profit"); expect(b).toContain("Trailing stop: 3 times ATR(14) behind the best price, after 1 times the stop distance in profit");
  expect(say("buy when rsi crosses above 30, sell when rsi crosses below 70, stop 2%, target 2R, risk 0.5%")).toContain("Risk: 0.5% of the account per trade, fees and slippage included");
});
test("every starting example can be said back without falling into code", async () => {
  const { TEMPLATES } = await import("../../../apps/web/src/lib/templates");
  for (const t of TEMPLATES) for (const x of explain(parse(t.script).ast)) expect(x.text, t.name).not.toMatch(/[_()]{2}|crossUp|undefined|NaN|_/);
});
test("market and chart are read only when clearly named", () => {
  expect(readMarket("Trade bitcoin on the 15 minute chart: buy when RSI crosses 30")).toMatchObject({ coin: "BTC", tf: "15m", rest: "Trade bitcoin : buy when RSI crosses 30" });
  expect(readMarket("ETHUSDT hourly chart, buy above the 50 EMA")).toMatchObject({ coin: "ETH", tf: "1h" });
  expect(readMarket("Buy when price is above the 200 EMA on the 4h chart")).toMatchObject({ coin: null, tf: null }); expect(readMarket("solid breakout, 7 minute chart")).toMatchObject({ coin: null, tf: null });
});

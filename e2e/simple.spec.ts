import { expect, test } from "@playwright/test";

test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem("tp-mode", "simple")));
const IDEA = "Trade BTC on the 15m chart. Buy when the 9 EMA crosses above the 21 EMA, sell when it crosses below. Stop 1.5 ATR, target 2R, risk 1%. Only when the moon is full.";
/** Counts green and red candle pixels, because a chart can have every label right and still draw nothing. */
const candles = (p: import("@playwright/test").Page) => p.getByTestId("strategy-chart").first().evaluate((el) => { let n = 0; for (const c of el.querySelectorAll("canvas")) { if (c.width < 100 || c.height < 100) continue; const d = c.getContext("2d")!.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if ((d[i] === 38 && d[i + 1] === 166 && d[i + 2] === 154) || (d[i] === 239 && d[i + 1] === 83 && d[i + 2] === 80)) n++; } return n; });
const num = (s: string) => Number(s.replace(/[^\d.\u2212-]/g, "").replace("\u2212", "-"));

test("simple: type an idea, see it on a chart, test it on N trades, find it under Systems, run it", async ({ page: p }) => {
  const errors: string[] = []; p.on("pageerror", (e) => errors.push(e.message));
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto("/");
  await p.getByLabel("Type a trading idea").fill(IDEA); await p.getByRole("button", { name: "Show me on a chart" }).click(); await p.waitForURL(/\/s\/?\?id=/);
  // Said back in plain words, with what was missed.
  const said = p.getByRole("region", { name: "How I understood it" }); await expect(said.getByText("when the 9 EMA crosses above the 21 EMA")).toBeVisible({ timeout: 20_000 }); await expect(said.getByText("when the 9 EMA crosses below the 21 EMA")).toBeVisible(); await expect(said.getByText(/moon is full/)).toBeVisible(); await expect(said.getByText("1.5 times ATR(14) away")).toBeVisible();
  // The chart shows a real example and its controls work.
  const chart = said.getByTestId("strategy-chart"); await expect(chart.getByText(/^Example \d+ of \d+$/)).toBeVisible({ timeout: 60_000 }); await expect(chart.getByText("BTCUSDT")).toBeVisible();
  await expect.poll(() => candles(p)).toBeGreaterThan(300);
  const at = await chart.getByText(/^Example/).innerText(); await chart.getByRole("button", { name: "Earlier example" }).click(); await expect(chart.getByText(/^Example/)).not.toHaveText(at);
  await chart.getByRole("button", { name: "Full screen" }).click(); await expect(p.getByRole("button", { name: "Leave full screen" })).toBeVisible(); await p.screenshot({ path: "test-results/simple-full.png" }); await p.getByRole("button", { name: "Leave full screen" }).click();
  await said.scrollIntoViewIfNeeded(); await p.waitForTimeout(500); await p.screenshot({ path: "test-results/simple-1.png" });

  // The amounts offered, and one of your own.
  const box = p.getByRole("region", { name: "Test it", exact: true }); for (const n of ["50", "100", "200", "500", "1,000", "Custom"]) await expect(box.getByRole("button", { name: n, exact: true })).toBeVisible();
  await box.getByRole("button", { name: "Custom" }).click(); await box.getByLabel(/^Any number/).fill("137"); await box.getByLabel("Risk per trade, %").fill("0.75"); await box.getByLabel("Starting balance").fill("5000"); await box.getByRole("button", { name: "Test it on 137 trades" }).click();
  const got = p.getByRole("region", { name: "Test result" }); await expect(got).toBeVisible({ timeout: 90_000 }); await expect(got.locator("dl").first()).toContainText("137"); await expect(got.getByText(/^5,000 became/)).toBeVisible(); await expect(got.getByText(/Risking 0.75% each time/)).toBeVisible();
  await got.scrollIntoViewIfNeeded(); await p.waitForTimeout(300); await p.screenshot({ path: "test-results/simple-2.png" });
  // One trade worked out: the figures on screen really multiply to the risk.
  await got.getByRole("button", { name: /^(Buy|Sell) BTCUSDT/ }).first().click(); const d = p.getByRole("dialog"); await expect(d.getByText("Loss per unit")).toBeVisible(); const cell = async (k: string) => num(await d.locator("dl > div", { hasText: k }).locator("dd").first().innerText());
  const equity = await cell("Account"), risk = await cell("Risk 0.75%"), per = await cell("Loss per unit"), q = await cell("Quantity"); expect(risk / equity).toBeCloseTo(0.0075, 5); expect(q * per / risk).toBeCloseTo(1, 3);
  expect((await cell("Entry to stop")) + (await cell("Fee to open")) + (await cell("Fee to close")) + (await cell("Slippage on the stop"))).toBeCloseTo(per, 2); await expect(d.getByText("0.75%", { exact: true })).toBeVisible(); await expect(d.getByTestId("strategy-chart")).toBeVisible({ timeout: 20_000 }); await p.waitForTimeout(500); await p.screenshot({ path: "test-results/simple-3.png" }); await p.keyboard.press("Escape");

  // More than one market has is taken from others, and it says so.
  await box.getByRole("button", { name: "Custom" }).click(); await box.getByLabel(/^Any number/).fill("20000"); await box.getByRole("button", { name: "Test it on 20,000 trades" }).click(); await expect(got.getByText(/alone had/)).toBeVisible({ timeout: 170_000 });
  await p.goto("/"); const row = p.getByRole("listitem").filter({ hasText: "EMA 9/21 cross" }).first(); await expect(row).toContainText("trades"); await expect(row).toContainText("%"); await p.screenshot({ path: "test-results/simple-4.png" });
  await row.getByRole("link").first().click(); await expect(p.getByRole("region", { name: "Last test" })).toBeVisible({ timeout: 30_000 });

  // Live: the sum for the next trade, then one button.
  const live = p.getByRole("region", { name: "Run it live" }); await live.getByRole("radio", { name: /^Paper/ }).click(); await expect(live.getByText(/it would risk/)).toBeVisible({ timeout: 60_000 }); await live.getByText(/it would risk/).click(); await expect(live.getByText("Loss per unit")).toBeVisible(); await live.scrollIntoViewIfNeeded(); await p.screenshot({ path: "test-results/simple-5.png", fullPage: false });
  await live.getByRole("button", { name: "Run on paper" }).click(); await p.waitForURL(/\/live\/view/); await expect(p.getByRole("heading", { name: "EMA 9/21 cross" })).toBeVisible();
  expect(errors).toEqual([]);
});
test("simple: when a price source is down there is another way on", async ({ page: p }) => {
  await p.route(/bars\?source=bybit/, (r) => r.fulfill({ status: 502, json: { error: "Bybit could not be reached" } })); await p.goto("/"); await p.getByLabel("Type a trading idea").fill("Buy when RSI crosses above 30, stop 2%, target 2R"); await p.getByRole("button", { name: "Show me on a chart" }).click();
  await expect(p.getByText("Bybit could not be reached")).toBeVisible({ timeout: 30_000 }); await p.getByRole("button", { name: "Use Bitstamp" }).click(); await expect(p.getByTestId("strategy-chart").getByText("BTCUSD", { exact: true })).toBeVisible({ timeout: 60_000 }); await expect.poll(() => candles(p)).toBeGreaterThan(300);
});
test("simple: an idea with no readable entry says so instead of testing something else", async ({ page: p }) => {
  await p.goto("/"); await p.getByLabel("Type a trading idea").fill("trade when the vibes are good, stop 1%"); await p.getByRole("button", { name: "Show me on a chart" }).click(); await expect(p.getByText("I couldn't tell when to buy or sell")).toBeVisible({ timeout: 20_000 }); await expect(p.getByRole("button", { name: /^Test it on/ })).toHaveCount(0);
  await p.getByRole("textbox", { name: "Your strategy" }).fill("buy when rsi crosses above 30, stop 1%"); await p.getByRole("button", { name: "Show me again" }).click(); await expect(p.getByRole("button", { name: /^Test it on 100 trades/ })).toBeVisible();
});

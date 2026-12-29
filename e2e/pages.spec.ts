import { expect, test } from "@playwright/test";
const HOME = "/trading-pro-v2/";

test("the browser edition works with no server: write, replay, stress, paper trade, survive a reload", async ({ page: p, context }) => {
  const errors: string[] = [], outside: string[] = [];
  p.on("pageerror", (e) => errors.push(e.message)); p.on("console", (m) => { if (m.type() === "error") errors.push(m.text()); });
  p.on("request", (r) => { if (!/^(http:\/\/localhost:4400\/trading-pro-v2\/|blob:|data:)/.test(r.url())) outside.push(r.url()); });
  await p.goto(HOME); await p.getByRole("button", { name: /^Channel breakout/ }).click(); await p.waitForURL(/\/s\/\?id=/);
  await expect(p.locator("#result .text-3xl")).toBeVisible({ timeout: 30_000 });
  await expect(p.getByText("Saved", { exact: true })).toBeVisible();
  const total = await p.locator("#result .text-3xl").innerText();
  await p.reload(); await expect(p.locator("#result .text-3xl")).toHaveText(total, { timeout: 30_000 });
  await p.fill("#describe", "Buy when RSI crosses above 30, stop 2 ATR, target 2R"); await p.getByRole("button", { name: "Write the rules" }).click(); await expect(p.locator(".cm-content")).toContainText("rsi14 crosses above 30");
  const go = (n: string) => p.getByRole("navigation", { name: "Strategy stages" }).getByRole("button", { name: n }).first().click();
  await go("Replay"); await p.getByRole("button", { name: "Next trade" }).click(); await expect(p.getByRole("button", { name: "Play this trade" })).toBeVisible();
  await go("Stress test"); await p.getByRole("button", { name: "Run the sweep" }).click(); await expect(p.getByRole("heading", { name: "Walk-forward" })).toBeVisible({ timeout: 60_000 });
  await go("Build"); await p.getByRole("combobox", { name: "Timeframe" }).click(); await p.getByRole("option", { name: "1m", exact: true }).click();
  await p.locator(".cm-content").click(); await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.insertText('strategy "Always long"\nlong when close > 0\nstop 5%\nrisk 1%\n'); await expect(p.getByText(/Rules are valid/)).toBeVisible();
  await go("Deploy"); await expect(p.getByText("TradingView alerts")).toHaveCount(0); await p.getByRole("button", { name: "Start paper trading" }).click(); await p.waitForURL(/\/live\/view/);
  await expect(p.getByText("Long from")).toBeVisible({ timeout: 100_000 });
  // A reload picks the open trade up again.
  await p.reload(); await expect(p.getByText("Long from")).toBeVisible({ timeout: 30_000 });
  // A second tab must not trade as well.
  const other = await context.newPage(); await other.goto(p.url()); await other.waitForTimeout(3000);
  await other.goto(`${HOME}connections/`); await expect(other.getByRole("heading", { name: "Link your server" })).toBeVisible(); await other.close();
  await p.getByRole("button", { name: "Close trade" }).click(); await p.getByRole("dialog").getByRole("button", { name: "Close trade" }).click(); await expect(p.getByText("Closed trades")).toContainText("1");
  expect(errors).toEqual([]); expect(outside, "nothing is sent anywhere").toEqual([]);
});

test("the browser edition: guard on paper, and headlines from the public service", async ({ page: p }) => {
  const now = Date.now(), items = [{ title: "Bitcoin steady", link: "https://news.example/1", source: "CoinTelegraph", pubDate: new Date(now - 6e5).toISOString() }, { title: "Nasty", link: "javascript:alert(1)", source: "X", pubDate: new Date(now).toISOString() }];
  const cors = { "access-control-allow-origin": "*" }; let feed = true;
  await p.route("https://cryptocurrency.cv/**", (r) => r.request().url().endsWith("/rss") ? (feed ? r.fulfill({ body: `<rss>${items.map((x) => `<item><title><![CDATA[${x.title}]]></title><link>${x.link}</link><pubDate>${x.pubDate}</pubDate><source url="x">${x.source}</source></item>`).join("")}</rss>`, headers: cors }) : r.abort()) : r.fulfill({ json: { articles: [{ ...items[0], title: "From the short list", link: "https://news.example/2" }] }, headers: cors }));
  await p.goto(`${HOME}news/`); await expect(p.getByRole("link", { name: /Bitcoin steady/ })).toContainText("Cointelegraph"); await expect(p.getByText("Nasty")).toHaveCount(0); await expect(p.getByText("Coming up")).toBeVisible();
  // Later the feed is down: the short list is used, and earlier stories stay.
  feed = false; await p.evaluate(() => { const k = "tp:headlines", x = JSON.parse(localStorage.getItem(k)!); x.at = 0; localStorage.setItem(k, JSON.stringify(x)); }); await p.reload(); await expect(p.getByText("From the short list")).toBeVisible(); await expect(p.getByText("Bitcoin steady")).toBeVisible();
  await p.goto(HOME); await p.getByRole("button", { name: /^Channel breakout/ }).last().click(); await p.waitForURL(/\/s\/\?id=/); await expect(p.locator("#result .text-3xl")).toBeVisible({ timeout: 30_000 });
  await p.getByRole("navigation", { name: "Strategy stages" }).getByRole("button", { name: "Deploy" }).first().click(); await p.getByRole("switch", { name: "Prop firm guard" }).click(); await p.getByLabel("Account value at the start of today").fill("10450");
  await p.getByRole("button", { name: "Start paper trading" }).click(); await p.waitForURL(/\/live\/view/); await expect(p.getByText("Stopped for today by the prop firm guard")).toBeVisible({ timeout: 60_000 });
  await p.goto(`${HOME}live/`); await expect(p.getByText(/Trades again at midnight in Prague/)).toBeVisible();
  await p.goto(`${HOME}ctrader/`); await expect(p.getByText("cTrader sent no sign-in")).toBeVisible();
});

test("linked to a server, it trades with the app closed", async ({ browser, request }) => {
  const state = async () => (await request.get("http://127.0.0.1:4300/state")).json() as Promise<{ position: number; algos: Record<string, string>[] }>;
  let c = await browser.newContext(), p = await c.newPage(); const errors: string[] = []; p.on("pageerror", (e) => errors.push(e.message));
  // Something written before linking comes along.
  await p.goto(HOME); await p.getByRole("button", { name: /^Channel breakout/ }).click(); await p.waitForURL(/\/s\/\?id=/); await expect(p.getByText("Saved", { exact: true })).toBeVisible({ timeout: 30_000 });
  await p.goto(`${HOME}connections/`);
  const address = p.getByLabel("Server address"), password = p.getByLabel("App password"), link = p.getByRole("button", { name: "Link server" });
  await address.fill("http://example.com"); await password.fill("x"); await link.click(); await expect(p.getByText("must start with https")).toBeVisible();
  await address.fill("http://localhost:3100"); await link.click(); await expect(p.getByText("Wrong password")).toBeVisible();
  await password.fill("a-long-test-password"); await link.click(); await expect(p.getByText("Linked to localhost:3100")).toBeVisible();

  await p.getByRole("button", { name: /Connect Binance/ }).click(); await p.getByLabel("API key").fill("e2e-key-1234"); await p.getByLabel("Secret key").fill("e2e-secret"); await p.getByRole("button", { name: "Check and connect" }).click(); await expect(p.getByText("ends in 1234")).toBeVisible();
  expect(JSON.stringify(await p.evaluate(() => ({ ...localStorage })))).not.toContain("e2e-secret");
  await p.goto(HOME); await p.getByRole("link", { name: /^Channel breakout/ }).first().click(); await p.waitForURL(/\/s\/\?id=/);
  await p.getByRole("button", { name: "SIM-NAS100" }).click(); await p.getByRole("button", { name: "Binance futures" }).click(); await p.getByRole("button", { name: /^BTCUSDT/ }).click();
  await p.getByRole("combobox", { name: "Timeframe" }).click(); await p.getByRole("option", { name: "1m", exact: true }).click();
  await p.locator(".cm-content").click(); await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.insertText('strategy "Always long"\nlong when close > 0\nstop 5%\nrisk 1%\n'); await expect(p.getByText(/Rules are valid/)).toBeVisible();
  await p.getByRole("navigation", { name: "Strategy stages" }).getByRole("button", { name: "Deploy" }).first().click(); await p.getByRole("radio", { name: /Binance futures/ }).click(); await p.getByRole("button", { name: "Start on practice account" }).click(); await p.waitForURL(/\/live\/view/);
  await expect(p.getByText("No open trade")).toBeVisible();
  const saved = await c.storageState(); await c.close();

  // No app open anywhere. The server alone must take the trade and leave a stop at the exchange.
  expect((await state()).position).toBe(0);
  await expect.poll(async () => (await state()).position, { timeout: 100_000, intervals: [2000] }).toBeGreaterThan(0);
  await expect.poll(async () => (await state()).algos.map((a) => a.type)).toEqual(["STOP_MARKET"]);

  c = await browser.newContext({ storageState: saved }); p = await c.newPage(); await p.goto(`${HOME}live/`);
  await expect(p.getByText("Long from")).toBeVisible();
  await p.getByRole("button", { name: "Close and stop everything" }).click(); await p.getByRole("dialog").getByRole("button", { name: "Close and stop everything" }).click(); await expect(p.getByText("Everything is closed and stopped")).toBeVisible({ timeout: 20_000 }); expect((await state()).position).toBe(0);
  await expect(p.getByText(/^Always long|: (won|lost|flat)/).first()).toBeVisible();
  await c.close(); expect(errors).toEqual([]);
});

test("the server answers only the linked app, and only with a valid sign-in", async ({ request }) => {
  const S = "http://localhost:3100/api/engine/status", at = async (headers: Record<string, string>) => { const r = await request.get(S, { headers }); return [r.status(), r.headers()["access-control-allow-origin"] ?? null]; };
  expect(await at({ origin: "https://evil.example" })).toEqual([401, null]);
  expect(await at({ origin: "http://localhost:4400" })).toEqual([401, "http://localhost:4400"]);
  expect(await at({ origin: "http://localhost:4400", authorization: "Bearer 9999999999999.forged" })).toEqual([401, "http://localhost:4400"]);
  const evil = await request.post("http://localhost:3100/api/login", { headers: { origin: "https://evil.example" }, data: { password: "a-long-test-password" } }); expect(await evil.json()).toEqual({ ok: true }); expect(evil.headers()["access-control-allow-origin"]).toBeUndefined();
});

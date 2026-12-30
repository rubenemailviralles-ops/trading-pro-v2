import { expect, test, type Page } from "@playwright/test";
import { DEMO_SYMBOLS, DemoMarket, type Timeframe } from "@tp/core";
import { APP } from "./fake-ctrader";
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

const go = (p: Page, n: string) => p.getByRole("navigation", { name: "Strategy stages" }).getByRole("button", { name: n }).first().click();
const pin = async (p: Page, code: string) => { await p.getByLabel("Choose a PIN or password").fill(code); await p.getByLabel("Type it again").fill(code); await p.getByRole("button", { name: "Set PIN" }).click(); await expect(p.getByRole("button", { name: /^Connect OANDA/ })).toBeVisible({ timeout: 20_000 }); };
/** A strategy that always enters, on this source's market, on one-minute bars. */
async function always(p: Page, source: string, symbol: RegExp, code: string) {
  await p.goto(HOME); await p.getByRole("button", { name: /^Channel breakout/ }).last().click(); await p.waitForURL(/\/s\/\?id=/); await expect(p.locator("#result .text-3xl")).toBeVisible({ timeout: 30_000 });
  await p.getByRole("button", { name: /SIM-/ }).first().click(); await p.getByRole("dialog").getByRole("button", { name: source, exact: true }).click();
  // Loading the page again locked the keys.
  await p.getByRole("dialog").getByLabel("PIN", { exact: true }).fill(code); await p.getByRole("dialog").getByRole("button", { name: "Unlock" }).click(); await p.getByRole("dialog").getByRole("button", { name: symbol }).click();
  await p.getByRole("combobox", { name: "Timeframe" }).click(); await p.getByRole("option", { name: "1m", exact: true }).click();
  await p.locator(".cm-content").click(); await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.insertText('strategy "Always long"\nlong when close > 0\nstop 5%\nrisk 1%\n'); await expect(p.getByText(/Rules are valid/)).toBeVisible(); await expect(p.getByText("Saved", { exact: true })).toBeVisible();
  await go(p, "Deploy");
}
const market = new DemoMarket(DEMO_SYMBOLS["SIM-XAUUSD"]);
/** Enough of OANDA's v20 to trade against, answering inside the page's own requests. */
async function fakeOanda(p: Page) {
  const s = { orders: [] as { units: string; stopLossOnFill?: { price: string }; tradeClientExtensions: { id: string } }[], open: false, live: 0 }, last = () => { const n = Date.now(); return market.bars("1m", n - 180_000, n).at(-1)!.c; };
  await p.route(/api-fxtrade\.oanda\.com/, (r) => { s.live++; return r.abort(); });
  await p.route("https://api-fxpractice.oanda.com/**", async (r) => {
    const u = new URL(r.request().url()), m = r.request().method(), path = u.pathname, cors = { "access-control-allow-origin": "*" }, send = (json: unknown, status = 200) => r.fulfill({ status, json, headers: cors });
    if (r.request().headers().authorization !== "Bearer good-token") return send({ errorMessage: "Insufficient authorization to perform request." }, 401);
    const trade = { id: "7", price: String(last()), initialUnits: s.orders[0]?.units ?? "0", currentUnits: s.open ? s.orders[0]?.units : "0", state: s.open ? "OPEN" : "CLOSED", averageClosePrice: String(last()), closeTime: new Date().toISOString(), closingTransactionIDs: ["9"] };
    if (path.endsWith("/candles")) { const from = Number(u.searchParams.get("from")) * 1000; return send({ candles: market.bars(({ M1: "1m", M15: "15m" } as Record<string, Timeframe>)[u.searchParams.get("granularity")!], from, Math.min(Date.now(), from + 5000 * 60_000)).filter((b) => b.t >= from).slice(0, 5000).map((b) => ({ time: String(b.t / 1000), volume: 1, mid: { o: String(b.o), h: String(b.h), l: String(b.l), c: String(b.c) } })) }); }
    if (path.endsWith("/summary")) return send({ account: { NAV: "20000", balance: "20000", currency: "USD" } });
    if (path.endsWith("/instruments")) return send({ instruments: [{ displayPrecision: 3, tradeUnitsPrecision: 0, minimumTradeSize: "1" }] });
    if (path.endsWith("/pricing")) return send({ homeConversions: [{ currency: "USD", accountLoss: "1" }] });
    if (m === "POST" && path.endsWith("/orders")) { const o = (r.request().postDataJSON() as { order: (typeof s.orders)[number] }).order; s.orders.push(o); s.open = true; return send({ orderFillTransaction: { tradeOpened: { tradeID: "7", units: o.units, price: String(last()) } } }); }
    if (m === "PUT" && path.endsWith("/close")) { s.open = false; return send({ orderFillTransaction: { price: String(last()) } }); }
    if (path.endsWith("/openTrades")) return send({ trades: s.open ? [{ ...trade, instrument: "XAU_USD", unrealizedPL: "0" }] : [] });
    if (path.includes("/trades/")) return send({ trade });
    return send({ errorMessage: `not faked: ${m} ${path}` }, 404);
  });
  return s;
}

test("no server: OANDA straight from the app, keys locked by a PIN, the trade survives a reload", async ({ page: p }) => {
  test.setTimeout(150_000);
  const oanda = await fakeOanda(p);
  await p.goto(`${HOME}connections/`); await p.getByLabel("Choose a PIN or password").fill("12"); await p.getByLabel("Type it again").fill("12"); await p.getByRole("button", { name: "Set PIN" }).click(); await expect(p.getByText("Use at least 6 characters")).toBeVisible();
  await pin(p, "482913x");
  await p.getByRole("button", { name: /^Connect OANDA/ }).click(); await p.getByLabel("Account ID").fill("101-004-1-001"); await p.getByLabel("API token").fill("bad-token"); await p.getByRole("button", { name: "Check and connect" }).click(); await expect(p.getByText(/Insufficient authorization/)).toBeVisible();
  await p.getByLabel("API token").fill("good-token"); await p.getByRole("button", { name: "Check and connect" }).click(); await expect(p.getByText("Connected. Balance 20,000 USD")).toBeVisible();
  // Nothing readable is left in this browser's storage.
  expect(await p.evaluate(() => JSON.stringify({ ...localStorage }))).not.toMatch(/good-token|482913x|101-004/);
  await always(p, "OANDA", /^XAU_USD/, "482913x"); await p.getByRole("radio", { name: /OANDA/ }).click(); await p.getByRole("switch", { name: "Prop firm guard" }).click(); await p.getByLabel("Challenge account size").fill("20000");
  await p.getByRole("button", { name: "Start on practice account" }).click(); await p.waitForURL(/\/live\/view/); await expect(p.getByText("Long from")).toBeVisible({ timeout: 100_000 });
  expect(oanda.orders).toHaveLength(1); expect(Number(oanda.orders[0].stopLossOnFill!.price) / market.bars("1m", Date.now() - 180_000, Date.now()).at(-1)!.c).toBeCloseTo(0.95, 1);
  // Closing and reopening the app: locked until the PIN, then the same trade, not a second one.
  await p.reload(); await expect(p.getByText("Your broker strategies are waiting")).toBeVisible(); await p.getByRole("button", { name: "Enter PIN" }).click(); await p.getByLabel("PIN", { exact: true }).fill("wrong-pin"); await p.getByRole("button", { name: "Unlock" }).click(); await expect(p.getByText("Wrong PIN")).toBeVisible();
  await p.getByLabel("PIN", { exact: true }).fill("482913x"); await p.getByRole("button", { name: "Unlock" }).click(); await expect(p.getByText("Long from")).toBeVisible({ timeout: 30_000 }); expect(oanda.orders).toHaveLength(1);
  await p.getByRole("button", { name: "Stop", exact: true }).click(); await p.getByRole("button", { name: "Close trade and stop" }).click(); await expect(p.getByText("Closed trades")).toContainText("1"); expect(oanda.open).toBe(false);
  // Real money takes its own decision, and nothing ever went to the live server.
  await p.goto(`${HOME}connections/`); await p.getByLabel("PIN", { exact: true }).fill("482913x"); await p.getByRole("button", { name: "Unlock" }).click();
  await p.getByRole("switch", { name: "Real money" }).click(); await expect(p.getByRole("button", { name: "Switch on" })).toBeDisabled(); await p.getByLabel("Type REAL MONEY to switch it on").fill("real money"); await p.getByRole("button", { name: "Switch on" }).click(); await expect(p.getByText("Strategies can trade live accounts")).toBeVisible();
  expect(oanda.live).toBe(0);
});

test("no server: cTrader straight from the app", async ({ page: p, request }) => {
  test.setTimeout(150_000);
  await p.routeWebSocket(/ctraderapi\.com/, (ws) => { const up = new WebSocket(`ws://127.0.0.1:4310/${ws.url().includes("live") ? "live" : "demo"}`), wait: string[] = []; up.onopen = () => { for (const m of wait) up.send(m); }; ws.onMessage((m) => { if (up.readyState === 1) up.send(String(m)); else wait.push(String(m)); }); up.onmessage = (e) => ws.send(String(e.data)); up.onclose = () => void ws.close(); });
  const got = (await (await request.get(`http://127.0.0.1:4310/apps/token?client_id=${APP.clientId}&client_secret=${APP.clientSecret}&code=one-minute-code`)).json()) as { refreshToken: string };
  await p.goto(`${HOME}connections/`); await pin(p, "a-better-pin"); await p.getByRole("button", { name: /^Connect cTrader/ }).click();
  await p.getByLabel("Client ID").fill(APP.clientId); await p.getByLabel("Client secret").fill(APP.clientSecret); await p.getByLabel("Refresh token").fill(got.refreshToken); await p.getByRole("button", { name: "Check and continue" }).click();
  await p.getByRole("listitem").filter({ hasText: "9001" }).getByRole("button", { name: "Connect" }).click(); await expect(p.getByText("Connected. Balance 50,000 USD")).toBeVisible(); await p.getByRole("button", { name: "Done" }).click();
  expect(await p.evaluate(() => JSON.stringify({ ...localStorage }))).not.toMatch(/fake-client|refresh-|access-/);
  await always(p, "cTrader", /^BTCUSD/, "a-better-pin"); await p.getByRole("radio", { name: /FakeBroker 9001/ }).click(); await p.getByRole("button", { name: "Start on practice account" }).click(); await p.waitForURL(/\/live\/view/); await expect(p.getByText("Long from")).toBeVisible({ timeout: 100_000 });
  const s = (await (await request.get("http://127.0.0.1:4310/state")).json()) as { positions: { stopLoss: number; price: number }[] }; expect(s.positions).toHaveLength(1); expect(s.positions[0].stopLoss / s.positions[0].price).toBeCloseTo(0.95, 2);
  // The robot's own trade shows next to this app's, and can be closed from here.
  await request.get("http://127.0.0.1:4310/robot-trade"); await p.getByRole("link", { name: "Live" }).first().click();
  const list = p.getByRole("region", { name: "Open at your broker" }), theirs = list.getByRole("listitem").filter({ hasText: "EURUSD" }); await expect(theirs).toContainText("Trading Pro", { timeout: 20_000 }); await expect(list.getByRole("listitem").filter({ hasText: "BTCUSD" })).toContainText("Channel breakout");
  await expect(list.getByRole("button", { name: "Close" })).toHaveCount(1); await theirs.getByRole("button", { name: "Close" }).click(); await p.getByRole("dialog").getByRole("button", { name: "Close trade" }).click(); await expect(theirs).toHaveCount(0, { timeout: 15_000 });
  await p.getByRole("button", { name: "Close and stop everything" }).click(); await p.getByRole("dialog").getByRole("button", { name: "Close and stop everything" }).click(); await expect(p.getByText("Everything is closed and stopped")).toBeVisible({ timeout: 20_000 });
  expect(((await (await request.get("http://127.0.0.1:4310/state")).json()) as { positions: unknown[] }).positions).toHaveLength(0);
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

test("the Android app: type an idea, connect Bybit, run it, and the order risks exactly 1% with fees", async ({ page: p }) => {
  test.setTimeout(200_000); await fetch("http://127.0.0.1:4320/health"); const errors: string[] = []; p.on("pageerror", (e) => errors.push(e.message));
  // Stands in for the Android side: requests go to the pretend Bybit with the real host in front, as in the emulator test.
  await p.exposeFunction("__send", async (id: number, raw: string) => { const r = JSON.parse(raw) as { url: string; method: string; headers: Record<string, string>; body: string | null }, u = new URL(r.url); const x = await fetch(`http://127.0.0.1:4320/${u.host}${u.pathname}${u.search}`, { method: r.method, headers: r.headers, body: r.body ?? undefined }); return { id, status: x.status, body: await x.text(), type: "application/json" }; });
  await p.addInitScript(() => { localStorage.setItem("tp-mode", "simple"); const w = window as unknown as { __send(id: number, r: string): Promise<unknown>; __tpHttp(r: unknown): void; TPNative: object }; w.TPNative = { version: () => 1, http: (id: number, r: string) => void w.__send(id, r).then((x) => w.__tpHttp(x)), running() {}, beat() {}, alert() {}, saveKey: (k: string) => localStorage.setItem("test-key", k), readKey: () => localStorage.getItem("test-key") ?? "", clearKey() {}, setup: () => '{"battery":true,"alerts":true,"maker":"Test"}', fix() {}, save: () => true, copy() {} }; });
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto(`${HOME}connections/`); await pin(p, "482913x"); await p.getByRole("button", { name: /^Connect Bybit/ }).click(); await p.getByLabel("API key").fill("demo-key-1234"); await p.getByLabel("Secret key").fill("demo-secret"); await p.getByRole("button", { name: "Check and connect" }).click(); await expect(p.getByText("ends in 1234")).toBeVisible();
  await p.goto(HOME); await p.getByLabel("Type a trading idea").fill("Trade BTC on the 1 minute chart. Buy when price is above the 2 EMA, sell when price is below the 2 EMA. Stop 1%, risk 1%."); await p.getByRole("button", { name: "Show me on a chart" }).click(); await expect(p.getByTestId("strategy-chart").getByText(/^Example/)).toBeVisible({ timeout: 60_000 });
  const box = p.getByRole("region", { name: "Test it", exact: true }); await box.getByRole("button", { name: "200", exact: true }).click(); await box.getByRole("button", { name: "Test it on 200 trades" }).click(); await expect(p.getByRole("region", { name: "Test result" }).locator("dl").first()).toContainText("200", { timeout: 60_000 });
  const live = p.getByRole("region", { name: "Run it live" }); await expect(live.getByText(/balance 50,000 USDT/)).toBeVisible({ timeout: 20_000 }); await expect(live.getByText(/it would risk 500.00 USDT/)).toBeVisible(); await live.getByRole("button", { name: "Run live on Bybit" }).click(); await p.waitForURL(/\/live\/view/);
  const order = await expect.poll(async () => ((await (await fetch("http://127.0.0.1:4320/state")).json()) as { orders: { side: string; qty: string; avgPrice: string; stopLoss: string }[] }).orders[0], { timeout: 130_000 }).toBeTruthy().then(async () => ((await (await fetch("http://127.0.0.1:4320/state")).json()) as { orders: { side: string; qty: string; avgPrice: string; stopLoss: string }[] }).orders[0]);
  // By hand, from what the exchange received: price lost, 0.055% in, 0.055% out, 0.01% slippage on the stop.
  const d = order.side === "Buy" ? 1 : -1, q = Number(order.qty), entry = Number(order.avgPrice), out = Number(order.stopLoss) * (1 - d * 0.0001), lost = q * ((entry - out) * d + (entry + out) * 0.00055);
  console.log(`order ${order.side} ${q} at ${entry}, stop ${order.stopLoss}: loses ${lost.toFixed(2)} of 50000 = ${(lost / 500).toFixed(4)}%`); expect(lost / 500).toBeGreaterThan(0.985); expect(lost / 500).toBeLessThan(1.01);
  await expect(p.getByText(/How this trade was sized/)).toBeVisible({ timeout: 20_000 }); await p.getByText(/How this trade was sized/).click(); await expect(p.getByText("Loss per unit")).toBeVisible(); await p.screenshot({ path: "test-results/live-calc.png" });
  await p.getByRole("button", { name: "Stop", exact: true }).click(); await p.getByRole("button", { name: "Close trade and stop" }).click(); await expect(p.getByText("Closed trades")).toContainText("1"); expect(errors).toEqual([]);
});

test("the browser edition: Bitstamp's overlapping pages never repeat a bar", async ({ page: p }) => {
  let pages = 0; await p.route("https://www.bitstamp.net/**", async (r) => { pages++; const u = new URL(r.request().url()), x = await fetch(`http://127.0.0.1:4300${u.pathname}${u.search}`); await r.fulfill({ body: await x.text(), headers: { "content-type": "application/json", "access-control-allow-origin": "*" } }); });
  await p.addInitScript(() => localStorage.setItem("tp-mode", "simple")); await p.goto(HOME); await p.getByLabel("Type a trading idea").fill("Trade BTC on the 15m chart. Buy when the 9 EMA crosses above the 21 EMA, sell when it crosses below. Stop 1.5 ATR, target 3R"); await p.getByRole("button", { name: "Show me on a chart" }).click();
  await expect(p.getByTestId("strategy-chart").getByText(/^Example/)).toBeVisible({ timeout: 90_000 }); expect(pages).toBeGreaterThan(30);
  // The same bars, asked for in one long stretch, must be strictly in order: the app refuses them otherwise and shows no example at all.
  await expect(p.getByText("arrived out of order")).toHaveCount(0); await p.reload(); await expect(p.getByTestId("strategy-chart").getByText(/^Example/)).toBeVisible({ timeout: 60_000 });
});

test("the browser edition: a newly published version arrives on opening the app, never over unsaved typing", async ({ page: p }) => {
  let build = "", loads = 0;
  await p.route("**/version.json?*", async (r) => (build ? r.fulfill({ json: { build } }) : r.continue()));
  p.on("load", () => loads++);
  await p.addInitScript(() => localStorage.setItem("tp-mode", "simple"));
  // Up to date: nothing happens.
  await p.goto(HOME); const idea = p.getByLabel("Type a trading idea"); await expect(idea).toBeVisible(); await p.waitForTimeout(1500); expect(loads).toBe(1);
  const { build: now } = (await (await p.request.get(`${HOME}version.json`)).json()) as { build: string }; expect(now).toMatch(/^\w+$/);
  // Published while the person types: a button, and the text stays.
  build = "next"; await idea.fill("Buy when RSI crosses above 30"); await p.waitForTimeout(15_000);
  await p.evaluate(() => window.dispatchEvent(new Event("tp-open"))); await expect(p.getByText("A new version is ready.")).toBeVisible(); await p.waitForTimeout(1000); expect(loads).toBe(1); await expect(idea).toHaveValue("Buy when RSI crosses above 30");
  // Nothing unsaved any more, and back after a while away: it loads by itself, once.
  await idea.fill(""); await p.waitForTimeout(5500); await p.evaluate(() => window.dispatchEvent(new Event("tp-open"))); await expect.poll(() => loads).toBe(2);
  await expect(p.getByText("A new version is ready.")).toBeVisible(); await p.waitForTimeout(2500); expect(loads, "no endless loading while the site still serves the old page").toBe(2);
  // The new page says so, once.
  build = ""; await p.evaluate((b) => sessionStorage.setItem("tp-updating", JSON.stringify({ build: b, at: Date.now() })), now); await p.reload(); await expect(p.getByText("Updated to the newest version")).toBeVisible();
  // Opened with a version already waiting. Then without a connection to the site.
  build = "later"; loads = 0; await p.goto(HOME); await expect.poll(() => loads).toBe(2);
  await p.unroute("**/version.json?*"); await p.route("**/version.json?*", (r) => r.abort()); await p.evaluate(() => sessionStorage.clear()); await p.reload(); await expect(idea).toBeVisible(); await expect(p.getByText("A new version is ready.")).toHaveCount(0);
});

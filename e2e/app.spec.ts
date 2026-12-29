import { readFileSync } from "node:fs";
import { expect, test, type Page } from "@playwright/test";

const errors: string[] = [];
test.beforeEach(({ page }) => {
  errors.length = 0;
  page.on("pageerror", (e) => errors.push(e.message));
  page.on("console", (m) => { if (m.type() === "error" && !/Failed to load resource/.test(m.text())) errors.push(m.text()); });
});
test.afterEach(() => expect(errors, "no errors in the browser console").toEqual([]));

const total = (p: Page) => p.locator(".text-3xl").first().innerText();
async function create(p: Page, template = "Channel breakout, no target") {
  await p.goto("/");
  const add = p.getByRole("button", { name: "New strategy" }), first = p.getByRole("button", { name: "Write your first strategy" });
  await expect(add.or(first)).toBeVisible();
  if (await add.isVisible()) await add.click();
  await p.getByRole("button", { name: new RegExp(`^${template}`) }).last().click();
  await p.waitForURL(/\/s\/?\?id=/);
  await expect(p.locator("#result .text-3xl")).toBeVisible({ timeout: 20_000 });
}
const stage = (p: Page, name: string) => p.getByRole("navigation", { name: "Strategy stages" }).getByRole("button", { name }).first().click();
async function rules(p: Page, text: string) { await p.locator(".cm-content").click(); await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.insertText(text); }
const HOLD = (extra = "") => `strategy "Always long"\nlong when close > 0\nstop 5%\n${extra}risk 1%\n`;

test("write: describe, see what was missed, undo, fix an error, version and restore", async ({ page: p }) => {
  await create(p);
  const before = await total(p);
  await p.fill("#describe", "Buy when RSI crosses above 30, sell short when RSI crosses below 70, stop 2 ATR, target 2R, only when the moon is full");
  await p.getByRole("button", { name: "Write the rules" }).click();
  await expect(p.getByText("moon is full”")).toBeVisible();
  await expect(p.locator(".cm-content")).toContainText("rsi14 crosses above 30");
  await expect.poll(() => total(p)).not.toBe(before);
  await p.getByRole("button", { name: "Undo" }).click();
  await expect.poll(() => total(p)).toBe(before);
  await p.getByRole("button", { name: "Versions" }).click();
  await p.getByLabel("Version note").fill("baseline");
  await p.getByRole("button", { name: "Save version" }).click();
  await expect(p.getByRole("dialog").getByText("baseline")).toBeVisible();
  await p.keyboard.press("Escape");
  await rules(p, "strategy \"X\"\nlong when nope > 1\nstop 1%\n");
  await expect(p.getByText(/"nope" isn't defined/).first()).toBeVisible();
  await p.getByRole("button", { name: "Versions" }).click();
  await p.getByRole("button", { name: "Restore" }).click();
  await expect.poll(() => total(p)).toBe(before);
  await p.getByRole("button", { name: "Export", exact: true }).click();
  await expect(p.getByText("//@version=6")).toBeVisible();
  await p.getByRole("button", { name: "MetaTrader 5" }).click(); await expect(p.getByText("#include <Trade/Trade.mqh>")).toBeVisible();
  await p.getByRole("button", { name: "cTrader", exact: true }).click(); await expect(p.getByText(/^TP1;h,900,/)).toBeVisible(); await expect(p.getByRole("link", { name: "Download robot" })).toHaveAttribute("href", /Trading-Pro\.algo$/); await p.getByRole("button", { name: "MetaTrader 5" }).click();
  const file = p.waitForEvent("download"); await p.getByRole("button", { name: "Download .mq5" }).click(); expect(readFileSync(await (await file).path(), "utf8")).toMatch(/void OnTick\(\)/);
  await p.keyboard.press("Escape");
  await expect(p.getByText("Saved", { exact: true })).toBeVisible();
  await p.reload();
  await expect.poll(() => total(p), { timeout: 20_000 }).toBe(before);
});

test("replay: play, pause, step, jump, every speed, stop at trades", async ({ page: p }) => {
  await create(p); await stage(p, "Replay");
  const line = p.getByRole("slider", { name: "Position in history" }), at = async () => Number(await line.getAttribute("aria-valuenow")), speed = p.getByRole("slider", { name: "Replay speed" });
  const end = await at();
  await p.keyboard.press("ArrowLeft"); await expect.poll(at).toBe(end - 1);
  await p.keyboard.press("Shift+ArrowLeft"); await expect.poll(at).toBe(end - 11);
  await p.keyboard.press("ArrowRight"); await expect.poll(at).toBe(end - 10);
  await p.getByRole("button", { name: "Go to first bar" }).click(); await expect.poll(at).toBe(0);
  await p.getByRole("button", { name: "Next trade" }).click(); const t1 = await at(); expect(t1).toBeGreaterThan(0);
  await p.getByRole("button", { name: "Next trade" }).click(); await expect.poll(at).toBeGreaterThan(t1);
  await p.getByRole("button", { name: "Previous trade" }).click(); await expect.poll(at).toBe(t1);
  // Slowest: half a bar a second.
  await speed.focus(); await p.keyboard.press("Home"); await expect(speed).toHaveAttribute("aria-valuetext", "0.5 bars/s");
  await p.getByRole("button", { name: "Play", exact: true }).click(); const s0 = await at(); await p.waitForTimeout(4200); await p.getByRole("button", { name: "Pause" }).click();
  expect(await at() - s0).toBeGreaterThanOrEqual(1); expect(await at() - s0).toBeLessThanOrEqual(3);
  await p.getByRole("button", { name: "Play this trade" }).count();
  await p.getByRole("switch", { name: /Stop at/ }).click(); await p.getByRole("button", { name: "Go to first bar" }).click();
  await speed.focus(); await p.keyboard.press("End"); await expect(speed).toHaveAttribute("aria-valuetext", "Maximum");
  await p.getByRole("button", { name: "Play", exact: true }).click(); await expect(p.getByRole("button", { name: "Play", exact: true })).toBeVisible();
  expect(await at()).toBeLessThan(t1); // Stopped at the first entry, even at full speed.
  await p.getByRole("switch", { name: /Stop at/ }).click(); await p.getByRole("button", { name: "Play", exact: true }).click();
  await expect.poll(at, { timeout: 15_000 }).toBe(end);
});

test("analyze: filters move every figure together and clear cleanly", async ({ page: p }) => {
  await create(p); await stage(p, "Analyze");
  const all = await total(p);
  await p.getByRole("button", { name: "Short", exact: true }).click(); await expect.poll(() => total(p)).not.toBe(all); const short = parseFloat((await total(p)).replace("−", "-"));
  await p.getByRole("button", { name: "Long", exact: true }).click(); await p.waitForTimeout(300); const long = parseFloat((await total(p)).replace("−", "-"));
  expect(short + long).toBeCloseTo(parseFloat(all.replace("−", "-")), 0);
  await p.getByRole("button", { name: "Clear" }).click(); await expect.poll(() => total(p)).toBe(all);
  const row = p.getByRole("row", { name: /^London \/ New York/ }), shown = await row.locator("td").nth(2).innerText();
  await row.getByRole("button").click(); await expect.poll(() => total(p)).toBe(shown);
  await expect(p.getByText("Whole test").last()).toBeVisible();
  await p.getByRole("button", { name: "Clear" }).click();
  await p.getByRole("combobox", { name: "Period" }).click(); await p.getByRole("option", { name: "Last 30 days" }).click(); await expect(p.getByText(/^\d+ of \d+ trades$/)).toBeVisible();
  await p.getByRole("combobox", { name: "Time zone" }).click(); await p.getByRole("option", { name: "New York" }).click(); await expect(p.getByText("on the New York clock")).toBeVisible();
  const [file] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: "CSV" }).click()]);
  expect(readFileSync((await file.path())!, "utf8").split("\n").length).toBeGreaterThan(5);
});

test("stress: sweep, walk-forward, apply, markets, luck, prop rules", async ({ page: p }) => {
  await create(p); const before = await total(p); await stage(p, "Stress test");
  await p.getByRole("combobox", { name: "First setting" }).click(); await p.getByRole("option", { name: /stop 2 \* atr14/ }).click();
  await p.getByRole("combobox", { name: "Second setting" }).click(); await p.getByRole("option", { name: /trail 3 \* atr14/ }).first().click();
  await p.getByRole("button", { name: "Run the sweep" }).click();
  await expect(p.getByRole("heading", { name: "Walk-forward" })).toBeVisible({ timeout: 60_000 });
  await p.getByRole("table", { name: "Results by setting" }).getByRole("button").first().click();
  await p.getByRole("button", { name: "Use these settings" }).click();
  await expect.poll(() => total(p)).not.toBe(before); await expect(p.locator(".cm-content")).not.toContainText("stop 2 * atr14");
  await stage(p, "Stress test");
  await p.getByRole("button", { name: "Several markets" }).click(); await p.getByRole("button", { name: "Test 4 markets" }).click(); await expect(p.getByText(/Profitable on \d of 4/)).toBeVisible({ timeout: 60_000 });
  await p.getByRole("button", { name: "Luck" }).click(); await expect(p.getByText("Typical worst drawdown")).toBeVisible();
  await p.getByRole("button", { name: "Prop challenge" }).click(); await p.getByRole("button", { name: /^0.5% risk/ }).click(); await expect(p.getByText("Hit the daily limit")).toBeVisible();
  await p.getByLabel("Daily loss, %").fill("1"); await expect(p.getByRole("combobox", { name: "Challenge" })).toHaveText(/Custom/);
});

test("files: import a price CSV, export and re-import a strategy", async ({ page: p }, info) => {
  await create(p);
  let x = 100; const csv = ["time,open,high,low,close,Volume"]; for (let i = 0; i < 3000; i++) { const c = x + Math.sin(i / 9) * 0.6 + Math.sin(i * 7) * 0.2; csv.push(`${1735689600 + i * 3600},${x},${Math.max(x, c) + 0.1},${Math.min(x, c) - 0.1},${c},5`); x = c; }
  await p.getByRole("button", { name: "SIM-NAS100" }).click(); await p.getByRole("button", { name: "Your own CSV" }).click();
  await p.getByLabel("CSV file").setInputFiles({ name: "OANDA_GOLD, 60.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")) });
  await expect(p.getByRole("button", { name: "OANDA_GOLD-60" })).toBeVisible(); await expect(p.getByText(/3,000 bars/)).toBeVisible();
  await stage(p, "Deploy"); await expect(p.getByText("A CSV file has no live prices")).toBeVisible(); await expect(p.getByRole("button", { name: "Start paper trading" })).toBeDisabled();
  await expect(p.getByText("Saved", { exact: true })).toBeVisible(); await p.goto("/");
  await p.getByRole("row").nth(1).hover();
  const [file] = await Promise.all([p.waitForEvent("download"), p.getByRole("button", { name: /^Export/ }).first().click()]), path = info.outputPath("s.json"); await file.saveAs(path);
  await p.getByLabel("Strategy file").setInputFiles(path); await p.waitForURL(/\/s\/?\?id=/); await expect(p.getByText(/3,000 bars/)).toBeVisible();
  await p.goto("/"); await p.getByLabel("Strategy file").setInputFiles({ name: "x.json", mimeType: "application/json", buffer: Buffer.from("{}") }); await expect(p.getByText("isn't a strategy exported")).toBeVisible();
});

test("paper: runs, trades by itself, closes by hand, journal, stop, delete", async ({ page: p }) => {
  await create(p);
  await p.getByRole("combobox", { name: "Timeframe" }).click(); await p.getByRole("option", { name: "1m", exact: true }).click(); await rules(p, HOLD()); await expect(p.getByText(/Rules are valid/)).toBeVisible();
  await stage(p, "Deploy"); await p.getByRole("button", { name: "Start paper trading" }).click(); await p.waitForURL(/\/live\/view/);
  await expect(p.getByText("No open trade")).toBeVisible(); await expect(p.getByText("Long from")).toBeVisible({ timeout: 90_000 });
  await p.getByRole("button", { name: "Pause new trades" }).click(); await expect(p.getByRole("button", { name: "Resume" })).toBeVisible();
  await p.getByRole("button", { name: "Close trade" }).click(); await p.getByRole("dialog").getByRole("button", { name: "Close trade" }).click(); await expect(p.getByText("No open trade")).toBeVisible();
  await p.getByRole("button", { name: "Journal" }).click(); await p.getByRole("button", { name: /Add a note/ }).click(); await p.getByLabel("Note").fill("Closed early to test"); await p.getByRole("dialog").getByRole("button", { name: "choppy" }).click(); await p.getByRole("button", { name: "Save note" }).click();
  await expect(p.getByText("Closed early to test")).toBeVisible(); await expect(p.getByRole("button", { name: /^choppy/ })).toContainText("1 trade");
  await p.getByRole("button", { name: "Stop", exact: true }).click(); await p.getByRole("dialog").getByRole("button", { name: "Stop", exact: true }).click(); await p.getByRole("button", { name: "Delete" }).click(); await p.getByRole("dialog").getByRole("button", { name: "Delete" }).click(); await p.waitForURL("**/live");
});

test("broker: refuses a bad key, then trades with the stop resting at the exchange", async ({ page: p, request }) => {
  const state = async () => (await request.get("http://127.0.0.1:4300/state")).json() as Promise<{ position: number; algos: Record<string, string>[]; orders: Record<string, string>[] }>;
  await p.goto("/connections"); await p.getByRole("button", { name: /Connect Binance/ }).click();
  await p.getByLabel("API key").fill("wrong"); await p.getByLabel("Secret key").fill("wrong"); await p.getByRole("button", { name: "Check and connect" }).click(); await expect(p.getByRole("alert").filter({ hasText: "API-key" })).toBeVisible();
  await p.getByLabel("API key").fill("e2e-key-1234"); await p.getByLabel("Secret key").fill("e2e-secret"); await p.getByRole("button", { name: "Check and connect" }).click(); await expect(p.getByText("Connected. Balance 25,000 USDT")).toBeVisible(); await expect(p.getByText("ends in 1234")).toBeVisible();
  await create(p); await p.getByRole("button", { name: "SIM-NAS100" }).click(); await p.getByRole("button", { name: "Binance futures" }).click(); await p.getByRole("button", { name: /^BTCUSDT/ }).click();
  await p.getByRole("combobox", { name: "Timeframe" }).click(); await p.getByRole("option", { name: "1m", exact: true }).click(); await rules(p, HOLD("target 10%\n")); await expect(p.getByText(/Rules are valid/)).toBeVisible();
  await stage(p, "Deploy"); await p.getByRole("radio", { name: /Binance futures/ }).click(); await p.getByRole("button", { name: "Start on practice account" }).click(); await p.waitForURL(/\/live\/view/);
  await expect(p.getByText("Long from")).toBeVisible({ timeout: 100_000 });
  const s = await state(); expect(s.position).toBeGreaterThan(0); expect(s.algos.map((a) => a.type).sort()).toEqual(["STOP_MARKET", "TAKE_PROFIT_MARKET"]); expect(s.algos.every((a) => a.reduceOnly === "true" && Number(a.quantity) === s.position)).toBe(true);
  await p.goto("/live"); await p.getByRole("button", { name: "Close and stop everything" }).click(); await p.getByRole("dialog").getByRole("button", { name: "Close and stop everything" }).click(); await expect(p.getByText("Everything is closed and stopped")).toBeVisible({ timeout: 20_000 });
  const e = await state(); expect(e.position).toBe(0); expect(e.algos).toHaveLength(0);
});

test("TradingView alerts: private address, stop required", async ({ page: p, request }) => {
  await create(p); await stage(p, "Deploy"); await p.getByRole("radio", { name: /TradingView alerts/ }).click(); await p.getByRole("button", { name: "Start paper trading" }).click(); await p.waitForURL(/\/live\/view/);
  const path = new URL((await p.locator("code").first().innerText()).replace("YOUR-PUBLIC-ADDRESS", "x")).pathname, send = async (data: object) => ((await (await request.post(`http://127.0.0.1:4200${path}`, { data })).json()) as { result: string }).result;
  expect(await send({ action: "buy" })).toMatch(/needs a stop/); expect(await send({ action: "buy", stop: 1000 })).toBe("Opened"); await expect(p.getByText("Long from")).toBeVisible(); expect(await send({ action: "close" })).toBe("Closed"); await expect(p.getByText("No open trade")).toBeVisible();
});

test("closed to other hosts and other websites", async ({ request }) => {
  expect((await request.get("/api/engine/status", { headers: { host: "evil.example" } })).status()).toBe(403);
  expect((await request.post("/api/engine/deployments/stop-all", { headers: { origin: "https://evil.example" } })).status()).toBe(403);
  expect((await request.get("http://127.0.0.1:4200/strategies")).status()).toBe(401);
});

test("draw trades on the chart, drag them, learn rules, and keep several photos", async ({ page: p }) => {
  await create(p, "Trend pullback"); const before = await total(p);
  // Several photos at once, one of them huge and one not a photo.
  const png = await p.evaluate(() => { const c = document.createElement("canvas"); c.width = 3000; c.height = 2000; const g = c.getContext("2d")!; g.fillStyle = "#135"; g.fillRect(0, 0, 3000, 2000); return c.toDataURL("image/png").split(",")[1]; }), img = (name: string) => ({ name, mimeType: "image/png", buffer: Buffer.from(png, "base64") });
  await p.getByLabel("Chart photos", { exact: true }).setInputFiles([img("one.png"), img("two.png"), img("three.png")]); await expect(p.getByRole("button", { name: /^Open / })).toHaveCount(3);
  await p.getByLabel("Chart photos", { exact: true }).setInputFiles([{ name: "bad.png", mimeType: "image/png", buffer: Buffer.from("nope") }]); await expect(p.getByText("bad.png can't be opened")).toBeVisible();
  await p.getByRole("button", { name: "Remove two.png" }).click(); await p.getByRole("button", { name: "Open one.png" }).click(); await expect(p.getByRole("dialog").getByRole("img")).toBeVisible(); await p.keyboard.press("Escape");
  await expect(p.getByText("Photos are kept here for reference")).toBeVisible();

  await p.getByRole("button", { name: "Draw trades" }).click(); const chart = p.getByTestId("draw-chart"); await expect(chart.locator("canvas").first()).toBeVisible(); await p.waitForTimeout(500);
  const b = (await chart.boundingBox())!, spots: [string, number][] = [["Long", 0.15], ["Short", 0.3], ["Long", 0.45], ["Short", 0.6]];
  for (const [side, x] of spots) { await p.getByRole("button", { name: side, exact: true }).click(); await p.mouse.click(b.x + b.width * x, b.y + b.height * 0.5); await expect(p.getByText("Drag the dots")).toBeVisible(); }
  await expect(p.getByRole("heading", { name: /^4 drawn/ })).toBeVisible();
  // Drag the stop of the selected trade; the number has to follow and the chart must not pan.
  const strip = p.getByLabel("Note").locator(".."), stop = () => strip.locator("b").nth(1).innerText(), s0 = await stop();
  const spot = await p.evaluate(() => (window as unknown as { __draw?: () => { x: number; y: number } | null }).__draw?.() ?? null); expect(spot).not.toBeNull();
  await p.mouse.move(b.x + spot!.x, b.y + spot!.y); await p.mouse.down(); await p.mouse.move(b.x + spot!.x, b.y + spot!.y - 40, { steps: 6 }); await p.mouse.up(); await expect.poll(stop).not.toBe(s0);
  // A new trade can go on top of an existing box.
  await p.getByRole("button", { name: "Long", exact: true }).click(); await p.mouse.click(b.x + b.width * 0.62, b.y + b.height * 0.5); await expect(p.getByRole("heading", { name: /^5 drawn/ })).toBeVisible();
  await p.getByLabel("Note").fill("rejection at the high"); await expect(p.getByText("Saved", { exact: true })).toBeVisible();
  // Add twelve marked at a 9/21 EMA cross, the way a trader who trades that setup would.
  const path = `/api/engine/strategies/${new URL(p.url()).searchParams.get("id")}`, saved = await (await p.request.get(path)).json(); expect(saved.drawings).toHaveLength(5); expect(saved.drawings.at(-2).note + saved.drawings.at(-1).note).toBe("rejection at the high");
  const m = saved.drawings[0], now = Date.now(), raw = await (await p.request.get(`/api/engine/bars?source=${m.source}&symbol=${m.symbol}&tf=${m.tf}&from=${now - 90 * 864e5}&to=${now}`)).body(), f = new Float64Array(raw.buffer.slice(raw.byteOffset, raw.byteOffset + raw.length)), n = f.length / 6, marks: object[] = [];
  for (let i = 1, x = f[4 * n], y = x; i < n && marks.length < 12; i++) { const c = f[4 * n + i], x1 = x + (c - x) * 0.2, y1 = y + (c - y) / 11; if (i > 300 && (x > y) !== (x1 > y1)) marks.push({ ...m, id: `ema-cross-${i}`, side: x1 > y1 ? "long" : "short", t: f[i], entry: c, stop: x1 > y1 ? c * 0.997 : c * 1.003, target: null, note: "" }); x = x1; y = y1; }
  expect(marks).toHaveLength(12); expect((await p.request.put(path, { data: { ...saved, drawings: [...saved.drawings, ...marks] }, headers: { origin: "http://localhost:3100" } })).ok()).toBe(true);
  await p.reload(); await expect(p.getByRole("heading", { name: /^17 drawn/ })).toBeVisible({ timeout: 20_000 }); await p.getByRole("button", { name: "Learn the rules" }).click();
  await expect(p.getByText("What your drawings have in common")).toBeVisible(); await expect(p.getByText("The 9 EMA crosses the 21 EMA")).toBeVisible();
  await p.getByRole("button", { name: "Use these rules" }).click(); await expect(p.locator(".cm-content")).toContainText("Learned from 17 drawn trades"); await expect.poll(() => total(p)).not.toBe(before);
  await expect(p.getByText("Saved", { exact: true })).toBeVisible(); await p.reload();
  await expect(p.getByRole("button", { name: /Draw trades\s*17/ })).toBeVisible({ timeout: 20_000 }); await expect(p.getByRole("button", { name: /^Open / })).toHaveCount(2);
  await p.getByRole("button", { name: "Versions" }).click(); await expect(p.getByText("Before learning from drawings")).toBeVisible();
});

const addRule = async (p: Page, extra: string) => { const c = p.locator(".cm-content"); await c.click(); await p.keyboard.press("ControlOrMeta+End"); await p.keyboard.type(`\n${extra}`); await p.keyboard.press("Escape"); };
test("partial profits, adds and the news filter work from Build to Replay", async ({ page: p }) => {
  await create(p, "Trend pullback"); const before = await total(p);
  await addRule(p, "take 50% at 1R"); await expect.poll(() => total(p)).not.toBe(before); const half = await total(p);
  await addRule(p, "add 30% at -0.5R"); await expect.poll(() => total(p)).not.toBe(half);
  await addRule(p, "avoid news 60 minutes"); await addRule(p, "close before news"); await expect(p.getByText("Rules are valid")).toBeVisible();
  await addRule(p, "take 90% at 2R"); await expect(p.getByText(/add up to 140%/).first()).toBeVisible(); await p.keyboard.press("ControlOrMeta+z"); await p.keyboard.press("ControlOrMeta+z");
  await p.locator(".cm-content").click(); await p.keyboard.press("ControlOrMeta+a"); await p.keyboard.type('long when ema(9) crosses above ema(21)\nstop 2 * atr(14)\ntarget 3R\ntake 50% at 1R\nadd 40% at -0.4R'); await expect(p.getByText("Rules are valid")).toBeVisible(); await p.waitForTimeout(600);
  await stage(p, "Replay"); const rows = p.getByRole("complementary", { name: "Trades" }).getByRole("button"); let found = "";
  for (let i = 0; i < 12 && !found; i++) { await rows.nth(i).click(); const t = await p.locator("text=/after \\d+ bars?, peak/").innerText(); if (/50% taken off early/.test(t)) found = t; }
  expect(found).toMatch(/taken off early/); await p.waitForTimeout(400); await p.screenshot({ path: "/tmp/shots/partial.png" });
});
test("search: refuses simulated prices, runs on real ones, and says plainly what survived", async ({ page: p }) => {
  await create(p, "Trend pullback"); await p.getByRole("button", { name: "Find for me" }).click(); await expect(p.getByText("This runs on real prices only")).toBeVisible(); await expect(p.getByRole("button", { name: "Search", exact: true })).toHaveCount(0);
  await p.getByRole("button", { name: "SIM-NAS100" }).click(); await p.getByRole("button", { name: "Bitstamp, 10+ years" }).click(); await p.getByRole("button", { name: /^BTCUSD/ }).click();
  await p.getByRole("combobox", { name: "Timeframe" }).click(); await p.getByRole("option", { name: "1h" }).click(); await p.getByRole("combobox", { name: "History" }).click(); await p.getByRole("option", { name: "10 years" }).click();
  await expect(p.getByText(/of prices are loaded/)).toBeVisible({ timeout: 60_000 }); await p.getByRole("radio", { name: /Quick/ }).or(p.getByRole("button", { name: /Quick/ })).first().click(); await p.getByRole("button", { name: "Search", exact: true }).click();
  await expect(p.getByRole("heading", { name: /Nothing passed|passed every check/ })).toBeVisible({ timeout: 120_000 }); await p.getByText("Show the best that were rejected").click(); await expect(p.getByText(/No better than luck|Failed on the unseen years/).first()).toBeVisible(); await p.screenshot({ path: "/tmp/shots/find.png", fullPage: true });
  await expect(p.getByText("You have searched this market 1 time.")).toBeVisible(); await p.getByRole("button", { name: "Back to Build" }).click(); await expect(p.getByText(/has no prices from this source before/)).toBeVisible();
});
test("several markets: tested one by one, together on one account, then traded as a group", async ({ page: p }) => {
  await create(p, "Trend pullback"); await stage(p, "Stress test"); await p.getByRole("button", { name: "Several markets" }).or(p.getByRole("radio", { name: "Several markets" })).first().click(); await p.getByRole("button", { name: /^Test \d+ markets/ }).click();
  await expect(p.getByText(/Profitable on \d of 4 markets/)).toBeVisible({ timeout: 60_000 }); await p.getByRole("combobox", { name: "Most trades open at once" }).click(); await p.getByRole("option", { name: "2", exact: true }).click(); await p.getByRole("button", { name: "Test them together" }).click();
  await expect(p.getByText("Most open at once")).toBeVisible({ timeout: 30_000 }); await expect(p.getByText(/Average link/)).toBeVisible(); await p.getByRole("button", { name: "Use this group" }).click(); await expect(p.getByRole("button", { name: "Ready to deploy together" })).toBeDisabled(); await p.screenshot({ path: "/tmp/shots/together.png", fullPage: true });
  await stage(p, "Deploy"); await expect(p.getByRole("radio", { name: /4 markets together/ })).toBeVisible(); await p.getByRole("radio", { name: /4 markets together/ }).click(); await p.screenshot({ path: "/tmp/shots/deploy-group.png" }); await p.getByRole("button", { name: "Start paper trading" }).click(); await p.waitForURL(/\/live/);
  const g = p.getByRole("region", { name: /Trend pullback, 4 markets/ }); await expect(g).toBeVisible(); await expect(g.getByText(/of at most 2 open/)).toBeVisible(); await expect(g.getByRole("link")).toHaveCount(4); await p.waitForTimeout(1500); await p.screenshot({ path: "/tmp/shots/group.png" });
  await g.getByRole("button", { name: "Stop group" }).click(); await p.getByRole("button", { name: "Close and stop the group" }).click(); await expect(g).toHaveCount(0);
});
test("scanner: finds setups across markets and opens one as a strategy", async ({ page: p }) => {
  await create(p, "Trend pullback"); await p.goto("/scan"); await expect(p.getByText(/of 20 markets|in 20 markets/)).toBeVisible({ timeout: 60_000 }); await expect(p.getByText(/^(Uptrend|Downtrend|No clear trend), RSI/).first()).toBeVisible(); await p.screenshot({ path: "/tmp/shots/scan.png" });
  await p.getByRole("combobox", { name: "Look for" }).click(); await p.getByRole("option", { name: "My strategy: Trend pullback" }).first().click(); await expect(p.getByText(/Updates by itself/)).toBeVisible();
  await p.getByRole("combobox", { name: "Look for" }).click(); await p.getByRole("option", { name: "Any common setup" }).click(); await p.getByRole("button", { name: /^Test .* on / }).first().click(); await p.waitForURL(/\/s\/?\?id=/); await expect(p.locator(".cm-content")).toContainText("stop 2 * atr14"); await total(p);
});

test("prop firm guard: set at deploy, seen on Live, edited, and it stops a trade", async ({ page: p, request }) => {
  await create(p); await rules(p, HOLD()); await expect(p.getByText("Saved", { exact: true })).toBeVisible(); await stage(p, "Deploy");
  await p.getByRole("switch", { name: "Prop firm guard" }).click();
  await expect(p.getByText("Stops after losing 400")).toBeVisible(); await expect(p.getByText("Stops after losing 800")).toBeVisible();
  await p.getByLabel("Daily loss limit, %").fill("0"); await expect(p.getByText("Fill in the guard's numbers")).toBeVisible(); await p.getByLabel("Daily loss limit, %").fill("5");
  await p.getByRole("button", { name: "Start paper trading" }).click(); await p.waitForURL(/\/live\/view/);
  await p.goto("/live"); const g = p.getByRole("region", { name: /Prop firm guard/ }).or(p.locator("section[aria-label^='Prop firm guard']")).first();
  await expect(g.getByText("Watching")).toBeVisible({ timeout: 20_000 }); await expect(g.getByRole("meter", { name: "Today" })).toBeVisible(); await expect(g.getByText("Stops at 9,600")).toBeVisible();
  // Losses from earlier today are counted once they are entered, and trading stops at once.
  const [x] = (await (await request.get("/api/engine/guards")).json()) as { key: string; label: string; config: object }[];
  await request.put(`/api/engine/guards/${encodeURIComponent(x.key)}`, { data: { label: x.label, config: x.config, dayStart: 10_450 }, headers: { origin: "http://localhost:3100" } });
  await expect(g.getByText(/Stopped for today/)).toBeVisible({ timeout: 20_000 });
  await g.getByRole("button", { name: "Reset" }).click(); await p.getByRole("button", { name: "Reset guard" }).click(); await expect(g.getByText("Watching")).toBeVisible({ timeout: 20_000 });
  await p.getByRole("button", { name: "Close and stop everything" }).click(); await p.getByRole("dialog").getByRole("button", { name: "Close and stop everything" }).click(); await expect(p.getByText("Everything is closed and stopped")).toBeVisible();
});

test("cTrader: application keys, sign-in, pick an account, trade with the stop at the broker", async ({ page: p, request }) => {
  await p.goto("/connections"); await p.getByRole("button", { name: /^Connect cTrader/ }).click();
  await expect(p.getByText("http://localhost:3100/ctrader")).toBeVisible();
  await p.getByLabel("Client ID").fill("fake-client-id"); await p.getByLabel("Client secret").fill("fake-client-secret"); await p.getByRole("button", { name: "Save and sign in" }).click();
  await p.waitForURL(/\/ctrader$/); await expect(p.getByText("account 9001")).toBeVisible(); await expect(p.getByText("account 9002")).toBeVisible();
  expect(p.url()).not.toContain("code");
  await p.getByRole("listitem").filter({ hasText: "9001" }).getByRole("button", { name: "Connect" }).click(); await expect(p.getByText("Connected. Balance 50,000 USD")).toBeVisible();
  // Somebody else's link must not connect their account.
  await p.goto("/ctrader?code=stolen"); await expect(p.getByText("wasn't started from this browser tab")).toBeVisible();
  expect(JSON.stringify(await (await request.get("/api/engine/connections")).json())).not.toMatch(/secret|access-|refresh-/);
  await create(p); await rules(p, HOLD()); await expect(p.getByText("Saved", { exact: true })).toBeVisible();
  await p.getByRole("button", { name: /SIM-/ }).first().click(); await p.getByRole("dialog").getByRole("button", { name: "cTrader" }).click(); await p.getByRole("dialog").getByRole("button", { name: /^BTCUSD/ }).click();
  await p.getByRole("combobox", { name: "Timeframe" }).click(); await p.getByRole("option", { name: "1m", exact: true }).click(); await expect(p.getByText(/Rules are valid/)).toBeVisible();
  await stage(p, "Deploy"); await p.getByRole("radio", { name: /FakeBroker 9001/ }).click(); await p.getByRole("button", { name: "Start on practice account" }).click(); await p.waitForURL(/\/live\/view/);
  const broker = async () => (await (await request.get("http://127.0.0.1:4310/state")).json()) as { positions: { stopLoss?: number; price: number }[]; orders: { relativeStopLoss?: number }[] };
  await expect(p.getByRole("button", { name: "Close trade" })).toBeVisible({ timeout: 100_000 });
  const s = await broker(); expect(s.positions).toHaveLength(1); expect(s.positions[0].stopLoss! / s.positions[0].price).toBeCloseTo(0.95, 2); expect(s.orders[0].relativeStopLoss).toBeGreaterThan(0);
  await p.getByRole("button", { name: "Pause new trades" }).click(); await p.getByRole("button", { name: "Close trade" }).click(); await p.getByRole("dialog").getByRole("button", { name: "Close trade" }).click(); await expect(p.getByText("No open trade")).toBeVisible();
  expect((await broker()).positions).toHaveLength(0);
});

test("news: the calendar and crypto headlines, with safe links", async ({ page: p }) => {
  await p.goto("/news"); await expect(p.getByRole("link", { name: /Bitcoin holds steady/ })).toHaveAttribute("rel", /noopener/); await expect(p.getByText("Bad link")).toHaveCount(0);
  await p.getByRole("group", { name: "Coin" }).getByRole("button", { name: "ETH" }).click(); await expect(p.getByText("Bitcoin holds steady")).toHaveCount(0); await expect(p.getByText("Ethereum upgrade goes live")).toBeVisible();
  await p.getByRole("button", { name: "Japan" }).click(); await expect(p.getByText("Bank of Japan rate decision").first()).toBeVisible(); await expect(p.getByText("Fed rate decision")).toHaveCount(0);
});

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
  await p.getByRole("button", { name: "Export to TradingView" }).click();
  await expect(p.getByText("//@version=6")).toBeVisible();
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
  await p.getByRole("button", { name: "Other markets" }).click(); await p.getByRole("button", { name: "Test 4 markets" }).click(); await expect(p.getByText(/Profitable on \d of 4/)).toBeVisible({ timeout: 60_000 });
  await p.getByRole("button", { name: "Luck" }).click(); await expect(p.getByText("Typical worst drawdown")).toBeVisible();
  await p.getByRole("button", { name: "Prop challenge" }).click(); await p.getByRole("button", { name: /^0.5% risk/ }).click(); await expect(p.getByText("Hit the daily limit")).toBeVisible();
  await p.getByLabel("Daily loss, %").fill("1"); await expect(p.getByRole("combobox", { name: "Challenge" })).toHaveText(/Custom/);
});

test("files: import a price CSV, export and re-import a strategy", async ({ page: p }, info) => {
  await create(p);
  let x = 100; const csv = ["time,open,high,low,close,Volume"]; for (let i = 0; i < 3000; i++) { const c = x + Math.sin(i / 9) * 0.6 + Math.sin(i * 7) * 0.2; csv.push(`${1735689600 + i * 3600},${x},${Math.max(x, c) + 0.1},${Math.min(x, c) - 0.1},${c},5`); x = c; }
  await p.getByRole("button", { name: "SIM-NAS100" }).click(); await p.getByRole("button", { name: "Your own CSV" }).click();
  await p.locator('input[type="file"]').setInputFiles({ name: "OANDA_GOLD, 60.csv", mimeType: "text/csv", buffer: Buffer.from(csv.join("\n")) });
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

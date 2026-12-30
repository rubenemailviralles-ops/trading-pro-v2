import { expect, test, type Page } from "@playwright/test";
test.beforeEach(({ page }) => page.addInitScript(() => localStorage.setItem("tp-mode", "simple")));
test.use({ viewport: { width: 412, height: 860 }, hasTouch: true, isMobile: true });
const saved = async (p: Page) => (await (await p.request.get(`/api/engine/strategies/${new URL(p.url()).searchParams.get("id")}`)).json()) as { script: string; shapes: { id: string; tool: string; label: string; pts: { t: number; p: number }[] }[] };
const start = async (p: Page, idea: string) => { await p.goto("/"); await p.fill("#idea", idea); await p.getByRole("button", { name: "Show me on a chart" }).click(); await p.waitForURL(/\/s\?id=/); await expect(p.getByTestId("strategy-chart").locator("canvas").first()).toBeVisible({ timeout: 40_000 }); };
const tapChart = async (p: Page, x: number, y: number) => { const b = (await p.getByTestId("strategy-chart").boundingBox())!; await p.touchscreen.tap(b.x + b.width * x, b.y + b.height * y); await p.waitForTimeout(150); };

test("Michael's Bands from the list become the system, with their settings", async ({ page: p }) => {
  const errors: string[] = []; p.on("pageerror", (e) => errors.push(e.message));
  await start(p, "Trade BTC on 15m. Buy when RSI crosses above 30, stop 2 ATR, target 2R");
  await p.getByRole("button", { name: "Indicators" }).click(); const d = p.getByRole("dialog"); await d.getByLabel("Search indicators").fill("micheals"); await d.getByRole("button", { name: "Michael's Bands" }).click();
  await expect(d.getByLabel("Fast EMA")).toHaveValue("12"); await expect(d.getByLabel("Slow EMA")).toHaveValue("21"); await d.getByText("Only buy while the bands are green").click();
  await expect(d.getByLabel("Your system will be")).toContainText("RSI(14) crosses above 30 and the fast line of Michael's Bands is above the slow line of Michael's Bands"); await p.screenshot({ path: "test-results/studio/1-michaels.png" });
  await d.getByRole("button", { name: "Add to my system" }).click(); await expect(p.getByRole("region", { name: "How I understood it" })).toContainText("fast line of Michael's Bands"); await expect(p.getByTestId("strategy-chart")).toContainText("michaels fast"); await p.waitForTimeout(1200); await p.getByTestId("strategy-chart").scrollIntoViewIfNeeded(); await p.screenshot({ path: "test-results/studio/2-bands.png" });
  await expect.poll(async () => (await saved(p)).script).toMatch(/my_michaels_fast = michaels_fast\(12\)[\s\S]*and my_michaels_fast > my_michaels_slow/);
  // Change a setting, then take it out again: the rule that used it goes too.
  await p.getByRole("button", { name: "Indicators" }).click(); await d.getByLabel("my_michaels_fast setting 1").fill("10"); await d.getByLabel("my_michaels_fast setting 1").blur(); await expect.poll(async () => (await saved(p)).script).toContain("michaels_fast(10)");
  await d.getByRole("button", { name: "Remove my_michaels_fast" }).click(); await expect.poll(async () => (await saved(p)).script).not.toMatch(/michaels_fast/); expect((await saved(p)).script).toMatch(/long when rsi14 crosses above 30/);
  expect(errors).toEqual([]);
});

test("a drawn line becomes the rule, follows when dragged, and survives a reload", async ({ page: p }) => {
  const errors: string[] = []; p.on("pageerror", (e) => errors.push(e.message));
  await start(p, "Trade BTC on 15m. Buy when RSI crosses above 30, stop 2 ATR, target 2R");
  await p.getByRole("button", { name: "Draw", exact: false }).filter({ hasText: /^Draw/ }).click(); const bar = p.getByTestId("studio-bar"); await expect(bar).toBeVisible();
  await bar.getByRole("button", { name: "Trend line" }).click(); await expect(bar.getByRole("status")).toContainText("Tap point 1 of 2"); await tapChart(p, 0.15, 0.55); await tapChart(p, 0.5, 0.45);
  await expect(bar.getByLabel("Name of this drawing")).toHaveValue("Trend line 1"); await p.screenshot({ path: "test-results/studio/3-line.png" });
  await bar.getByRole("button", { name: "Use in my system" }).click(); const d = p.getByRole("dialog"); await d.getByText("Buy when price closes above it", { exact: true }).click(); await d.getByLabel("How to combine").click(); await p.getByRole("option", { name: /Instead of it/ }).click();
  await expect(d.getByLabel("Your system will be")).toContainText("price crosses above the trend line you drew"); await p.screenshot({ path: "test-results/studio/4-use.png" }); await d.getByRole("button", { name: "Add to my system" }).click();
  await expect.poll(async () => (await saved(p)).script).toMatch(/trendline1 = line\("[\d -:]+", [\d.]+, "[\d -:]+", [\d.]+\)[\s\S]*long when close crosses above trendline1/); const a = await saved(p);
  // Drag its second point down: the rule gets the new price.
  const spot = await p.evaluate((id) => (window as unknown as { __shapes: (id: string) => { x: number; y: number }[] }).__shapes(id)[1], a.shapes[0].id), c = (await p.getByTestId("strategy-chart").locator("canvas").first().boundingBox())!;
  await p.mouse.move(c.x + spot.x, c.y + spot.y); await p.mouse.down(); await p.mouse.move(c.x + spot.x, c.y + spot.y + 40, { steps: 4 }); await p.mouse.move(c.x + spot.x, c.y + spot.y + 70, { steps: 4 }); await p.mouse.up();
  await expect.poll(async () => (await saved(p)).script).not.toBe(a.script); const b = await saved(p); expect(b.shapes[0].pts[1].p).toBeLessThan(a.shapes[0].pts[1].p); expect(b.script).toContain(String(Number(b.shapes[0].pts[1].p.toPrecision(9))));
  await bar.getByRole("button", { name: "Undo" }).click(); await expect.poll(async () => (await saved(p)).script).toBe(a.script);
  await bar.getByRole("button", { name: "Done" }).click(); await expect(p.getByText("Your rules use what you drew.")).toBeVisible();
  // Said in words: this very line.
  await p.getByRole("textbox", { name: "Your strategy" }).fill("Sell when price breaks below my trend line, stop 1%, target 2R"); await p.getByRole("button", { name: "Show me again" }).click(); await expect(p.getByRole("region", { name: "How I understood it" })).toContainText("price crosses below the trend line you drew"); await expect.poll(async () => (await saved(p)).script).toMatch(/short when close crosses below trendline1/);
  await p.reload(); await expect(p.getByRole("region", { name: "How I understood it" })).toContainText("trend line you drew"); expect((await saved(p)).shapes).toHaveLength(1);
  // Deleting it takes the rule along, and says so.
  await p.getByRole("button", { name: /^Draw/ }).click(); await tapSpot(p, a.shapes[0].id); await bar.getByRole("button", { name: "Delete Trend line 1" }).click(); await expect(p.getByText("Trend line 1 was part of your system")).toBeVisible(); await expect.poll(async () => (await saved(p)).script).not.toContain("trendline1");
  expect(errors).toEqual([]);
});
async function tapSpot(p: Page, id: string) { await p.waitForTimeout(600); const s = await p.evaluate((x) => (window as unknown as { __shapes: (id: string) => { x: number; y: number }[] }).__shapes(x), id), c = (await p.getByTestId("strategy-chart").locator("canvas").first().boundingBox())!, on = s.find((q) => q.x > 5 && q.x < c.width - 70 && q.y > 5 && q.y < c.height - 5); if (!on) throw new Error(`Not on screen: ${JSON.stringify(s)}`); await p.touchscreen.tap(c.x + on.x, c.y + on.y); }

test("every drawing tool can be placed and painted by touch", async ({ page: p }) => {
  test.setTimeout(300_000); const errors: string[] = []; p.on("pageerror", (e) => errors.push(e.message));
  await start(p, "Trade BTC on 15m. Buy when RSI crosses above 30, stop 2 ATR, target 2R"); await p.getByRole("button", { name: /^Draw/ }).click(); const bar = p.getByTestId("studio-bar"), d = p.getByRole("dialog");
  await bar.getByRole("button", { name: /^All \d+ tools/ }).click(); const names = await d.locator("section button").allInnerTexts(); expect(names.length).toBeGreaterThan(80); await p.screenshot({ path: "test-results/studio/5-tools.png" }); await p.keyboard.press("Escape");
  for (const [k, n] of names.entries()) {
    await bar.getByRole("button", { name: /^All \d+ tools/ }).click(); await d.getByRole("button", { name: n, exact: true }).click(); const say = await bar.getByRole("status").innerText();
    if (/finger/.test(say)) { const b = (await p.getByTestId("strategy-chart").boundingBox())!; await p.mouse.move(b.x + 80, b.y + 300); await p.mouse.down(); await p.mouse.move(b.x + 160, b.y + 340, { steps: 5 }); await p.mouse.move(b.x + 220, b.y + 290, { steps: 5 }); await p.mouse.up(); }
    else for (let i = 0; i < 8; i++) { if (!(await bar.getByRole("status").count())) break; await tapChart(p, 0.12 + i * 0.09, [0.5, 0.36, 0.45, 0.3, 0.42, 0.34, 0.48, 0.4][i]); if (/Tap each/.test(say) && i === 3) { await bar.getByRole("button", { name: "Done" }).first().click(); break; } }
    await expect(bar.getByLabel("Name of this drawing"), n).toHaveValue(new RegExp(`^${n.replace(/[()]/g, "\\$&")} 1$`)); await p.waitForTimeout(60);
    if (k % 8 === 3 || /Elliott imp|Fib spiral|Head/.test(n)) await p.screenshot({ path: `test-results/studio/tool-${n.replace(/\W+/g, "-")}.png` });
    // One at a time keeps the pictures readable.
    if (n !== names.at(-1)) await bar.getByRole("button", { name: /^Delete / }).click();
  }
  expect(errors).toEqual([]);
});

test("a sweep strategy told in steps is understood, switches to its chart, and trades", async ({ page: p }) => {
  await start(p, "looking for liq sweep on 4h and then going to 5 minite afther liquidity sweep and looking for a fvg to enter if we are thinking sweep will reverse");
  const s = p.getByRole("region", { name: "How I understood it" }); await expect(s).toContainText("price sweeps the last swing low on the 4h chart and closes back above it, then price comes back into the bullish fair value gap"); await expect(s.getByText("didn't understand")).toHaveCount(0);
  await expect(p.getByRole("group", { name: "Chart timeframe" }).getByRole("button", { name: "5m", exact: true })).toHaveAttribute("aria-pressed", "true"); await expect(p.getByText(/Example \d+ of \d+/)).toBeVisible({ timeout: 40_000 }); await expect.poll(async () => (await saved(p)).script).toMatch(/new_bull_fvg/);
  // Whatever the length of the trade, its candles are on the screen.
  const candles = () => p.getByTestId("strategy-chart").evaluate((el) => { let n = 0; for (const c of el.querySelectorAll("canvas")) { const x = c.getContext("2d"); if (!x || !c.width) continue; const d = x.getImageData(0, 0, c.width, c.height).data; for (let i = 0; i < d.length; i += 4) if (d[i + 3] === 255 && ((d[i] === 38 && d[i + 1] === 166 && d[i + 2] === 154) || (d[i] === 239 && d[i + 1] === 83 && d[i + 2] === 80))) n++; } return n; });
  await expect.poll(candles, { timeout: 30_000 }).toBeGreaterThan(300); await p.waitForTimeout(1000); await p.getByRole("button", { name: "Earlier example" }).scrollIntoViewIfNeeded(); await p.screenshot({ path: "test-results/studio/6-sweep.png" });
  for (let k = 0; k < 40; k++) { expect(await candles(), `example ${k} back`).toBeGreaterThan(300); await p.getByRole("button", { name: "Earlier example" }).click(); await p.waitForTimeout(60); }
});

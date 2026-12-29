import { expect, test, type Page } from "@playwright/test";

const SIZES = { "small phone": [360, 640], phone: [390, 844], "large phone": [430, 932], "phone sideways": [844, 390], tablet: [820, 1180], "tablet sideways": [1180, 820] } as const;

/** Anything wider than the screen that isn't a deliberate sideways scroller, and any control too small for a finger. */
const audit = (p: Page) => p.evaluate(() => {
  const out: string[] = [], root = document.documentElement;
  if (root.scrollWidth > innerWidth) out.push(`page is ${root.scrollWidth}px wide`);
  const name = (e: Element) => `${e.tagName.toLowerCase()} "${(e.getAttribute("aria-label") ?? e.textContent ?? "").trim().slice(0, 30)}"`;
  for (const e of document.querySelectorAll<HTMLElement>("main, main *")) { const s = getComputedStyle(e); if (/auto|scroll/.test(s.overflowX) && !e.className.toString().includes("overflow-x-auto") && !e.closest(".cm-editor") && e.scrollWidth > e.clientWidth + 1) out.push(`${name(e)} scrolls sideways by ${e.scrollWidth - e.clientWidth}px`); }
  for (const e of document.querySelectorAll<HTMLElement>("nav a, nav button, main button")) { const r = e.getBoundingClientRect(); if (r.width && r.height && r.top < innerHeight && r.bottom > 0 && r.height < 32 && !e.closest("dt, li, table, p, .cm-editor") && !e.className.includes("text-sel")) out.push(`${name(e)} is only ${Math.round(r.height)}px tall`); }
  return out;
});

test("every screen fits every device, by touch", async ({ page: p }) => {
  test.setTimeout(400_000);
  const errors: string[] = []; p.on("pageerror", (e) => errors.push(e.message));
  await p.goto("/"); const add = p.getByRole("button", { name: /^New( strategy)?$/ }), first = p.getByRole("button", { name: "Write your first strategy" }); await expect(add.or(first).first()).toBeVisible(); if (await add.first().isVisible()) await add.first().tap(); await p.getByRole("button", { name: /^Trend pullback/ }).last().tap(); await p.waitForURL(/\/s\/?\?id=/); const u = new URL(p.url()), s = `/s?id=${u.searchParams.get("id")}`;
  for (const [device, [width, height]] of Object.entries(SIZES)) {
    await p.setViewportSize({ width, height });
    for (const path of ["/", `${s}&view=build`, `${s}&view=replay`, `${s}&view=analyze`, `${s}&view=stress`, `${s}&view=deploy`, `${s}&view=draw`, `${s}&view=find`, "/scan", "/live", "/news", "/connections"]) {
      await p.goto(path); await p.waitForTimeout(1300);
      if (path.includes("deploy")) { await p.getByRole("switch", { name: "Prop firm guard" }).tap(); await p.waitForTimeout(200); }
      if (path.includes("replay")) { const b = await p.getByRole("button", { name: "Play", exact: true }).boundingBox(); expect(b && b.y + b.height <= height, `${device}: play button is on screen`).toBe(true); }
      expect(await audit(p), `${device} ${path.replace(s, "strategy")}`).toEqual([]);
    }
  }
  // The guided page, with a result on it.
  await p.addInitScript(() => localStorage.setItem("tp-mode", "simple"));
  for (const [device, [width, height]] of Object.entries(SIZES)) { await p.setViewportSize({ width, height }); await p.goto("/"); await p.waitForTimeout(800); expect(await audit(p), `${device} guided home`).toEqual([]); await p.goto(s); await expect(p.getByTestId("strategy-chart")).toBeVisible({ timeout: 30_000 }); if (device === "small phone") { await p.getByRole("button", { name: "Test it on 100 trades" }).tap(); await expect(p.getByRole("region", { name: "Test result" })).toBeVisible({ timeout: 60_000 }); } for (const part of ["Your strategy", "How I understood it", "Test it", "Run it live"]) { await p.getByRole("region", { name: part, exact: true }).scrollIntoViewIfNeeded(); expect(await audit(p), `${device} ${part}`).toEqual([]); } }
  expect(errors).toEqual([]);
});

test("one-handed phone flow: replay a trade, filter, run a sweep", async ({ page: p }) => {
  await p.setViewportSize({ width: 390, height: 844 }); await p.goto("/"); await p.getByRole("link", { name: "Trend pullback" }).first().tap(); await p.waitForURL(/\/s\/?\?id=/);
  const nav = p.getByRole("navigation", { name: "Strategy stages" }).last(), go = (n: string) => nav.getByRole("button", { name: n }).tap();
  await expect(p.getByRole("button", { name: "Show the result" })).toContainText("trades", { timeout: 20_000 });
  await go("Replay"); await p.getByRole("button", { name: /\d+ \/ \d+/ }).tap(); await p.getByRole("dialog").getByRole("button", { name: /^(Long|Short)/ }).nth(2).tap(); await expect(p.getByRole("dialog")).toHaveCount(0); await p.getByRole("button", { name: "Play this trade" }).tap(); await expect(p.getByRole("button", { name: "Pause" })).toBeVisible(); await p.getByRole("button", { name: "Pause" }).tap();
  await go("Analyze"); await p.getByRole("button", { name: "Filters" }).tap(); await p.getByRole("button", { name: "Long", exact: true }).tap(); await p.getByRole("button", { name: /^Show \d+/ }).tap(); await expect(p.getByText("Whole test").last()).toBeVisible();
  await p.getByRole("button", { name: "Win rate" }).tap(); await expect(p.getByText("Share of trades that ended above zero")).toBeVisible(); await p.keyboard.press("Escape");
  await go("Stress"); await p.getByRole("button", { name: "Run the sweep" }).tap(); await expect(p.getByRole("heading", { name: "Walk-forward" })).toBeVisible({ timeout: 60_000 });
});

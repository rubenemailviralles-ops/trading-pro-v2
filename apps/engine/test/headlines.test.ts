import { expect, test } from "vitest";
import { Headlines } from "../src/data/headlines";

test("headlines: cached, one dead site is named, and its last stories stay", async () => {
  let calls = 0, dead = false; const now = Date.now(), feed = (t: string) => `<item><title>${t}</title><link>https://x.com/${t}</link><pubDate>${new Date(now - 60_000).toUTCString()}</pubDate></item>`;
  const h = new Headlines((async (u: string) => { calls++; if (dead && u.includes("a")) throw new Error("down"); return new Response(feed(u)); }) as typeof fetch, [{ name: "A", url: "a" }, { name: "B", url: "b" }]);
  expect((await Promise.all([h.get(now), h.get(now)]))[1].items).toHaveLength(2); expect(calls).toBe(2); await h.get(now + 200_000); expect(calls).toBe(2);
  dead = true; const r = await h.get(now + 400_000); expect(r.missing).toEqual(["A"]); expect(r.items).toHaveLength(2);
  await expect(new Headlines((async () => new Response("no", { status: 403 })) as unknown as typeof fetch).get()).rejects.toThrow(/could be reached/);
});

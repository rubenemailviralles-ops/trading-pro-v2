import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { expect, test } from "vitest";
import { compile } from "@tp/core";
import { translateWithAi } from "../src/ai";
import { bitstampFeed } from "../src/data/feeds";
import { DataService } from "../src/data/service";
import { Db } from "../src/db";
import type { Fetch } from "../src/http";
import { Notifier, channelInput } from "../src/notify/notifier";
import { Vault } from "../src/vault/vault";

const reply = (text: string) => new Response(JSON.stringify({ content: [{ type: "text", text }] }));
test("Claude's script is compiled, and compiler errors go back for a second try", async () => {
  const sent: { messages: { content: string }[] }[] = [];
  const answers = ['{"script":"long when nope > 1\\nstop 1%"}', 'Here you go: {"script":"long when close > ema(20)\\nstop 2 * atr(14)","assumptions":["Stop"],"unread":[]}'];
  const f: Fetch = async (_u, init) => { sent.push(JSON.parse(String(init!.body))); return reply(answers[sent.length - 1]); };
  const t = await translateWithAi("buy above the 20 ema", "k", "m", f);
  expect(t).toMatchObject({ by: "ai", assumptions: ["Stop"] }); expect(compile(t.script).ok).toBe(true);
  expect(sent[1].messages.at(-1)!.content).toMatch(/"nope" isn't defined/);
});
test("three bad answers fall back to the built-in reader and say so", async () => {
  const t = await translateWithAi("buy when rsi crosses above 30", "k", "m", async () => reply("sorry"));
  expect(t.by).toBe("rules"); expect(t.assumptions[0]).toMatch(/did not compile/); expect(compile(t.script).ok).toBe(true);
});
test("notifications: each channel gets its own format, only for chosen events, and a failure is reported not thrown", async () => {
  const db = new Db(join(mkdtempSync(join(tmpdir(), "tp-")), "t.db")), calls: { url: string; body: Record<string, unknown> }[] = [];
  const n = new Notifier(db, new Vault("k".repeat(40)), async (u, i) => { calls.push({ url: String(u), body: JSON.parse(String(i!.body)) }); return String(u).includes("broken") ? new Response("no", { status: 404 }) : new Response("{}"); });
  const add = (x: object) => n.add(channelInput.parse({ label: "x", kinds: ["closed"], ...x }));
  add({ type: "webhook", url: "https://discord.com/api/webhooks/1/a" }); add({ type: "webhook", url: "https://hooks.slack.com/services/a" }); add({ type: "webhook", url: "https://example.com/h" }); add({ type: "telegram", botToken: "123:abc", chatId: "9" }); add({ type: "webhook", label: "Broken one", url: "https://broken.example/h" });
  n.emit({ kind: "opened", title: "in", body: "b", deploymentId: "d", r: null }); expect(calls).toHaveLength(0);
  n.emit({ kind: "closed", title: "Bot: won +2.00R", body: "Target", deploymentId: "d", r: 2 }); await new Promise((r) => setTimeout(r, 50));
  const at = (s: string) => calls.find((c) => c.url.includes(s))!.body;
  expect(at("discord")).toMatchObject({ content: "Bot: won +2.00R\nTarget" }); expect(at("slack")).toEqual({ text: "Bot: won +2.00R\nTarget" }); expect(at("example.com")).toMatchObject({ event: "closed", r: 2 }); expect(at("telegram")).toMatchObject({ chat_id: "9" });
  expect(db.events()[0].title).toBe("Notification to Broken one failed");
  expect(channelInput.safeParse({ type: "webhook", label: "x", kinds: ["closed"], url: "http://plain.example" }).success).toBe(false);
});
test("photos and drawn trades are sent to Claude, and unreadable photos are never silently replaced by a guess", async () => {
  let sent: { messages: { content: { type: string; source?: { data: string; media_type: string }; text?: string }[] }[] } | null = null;
  const t = await translateWithAi("", "k", "m", async (_u, i) => { sent = JSON.parse(String(i!.body)); return reply('{"script":"long when close > ema(20)\\nstop 1%"}'); }, ["data:image/jpeg;base64,AAAA", "data:image/jpeg;base64,BBBB"], ["RSI crosses back through 30 (8 of 9 drawn trades)"]);
  const c = sent!.messages[0].content; expect(t.by).toBe("ai"); expect(c.map((x) => x.type)).toEqual(["image", "image", "text"]); expect(c[1].source).toMatchObject({ data: "BBBB", media_type: "image/jpeg" }); expect(c[2].text).toMatch(/8 of 9 drawn/);
  await expect(translateWithAi("", "k", "m", async () => reply("no"), ["data:image/jpeg;base64,AAAA"])).rejects.toThrow(/did not compile/);
});
test("Bitstamp history: whole pages, no invented bars, retries when busy, cached afterwards", async () => {
  const ms = 900_000, to = Math.floor(Date.now() / ms) * ms - 60 * 86_400_000, from = to - 3000 * ms; let calls = 0;
  const f = (async (u: string | URL | Request) => {
    const q = new URL(String(u)).searchParams, a = Number(q.get("start")), b = Number(q.get("end")); calls++;
    if (calls === 2) return new Response(JSON.stringify({ message: "slow down" }), { status: 429 });
    const ohlc = []; for (let t = a; t <= b; t += 900) ohlc.push({ timestamp: String(t), open: "1", high: "2", low: "0.5", close: "1.5", volume: (t / 900) % 10 === 0 ? "0.0" : "3" });
    expect(ohlc.length).toBeLessThanOrEqual(1000); return new Response(JSON.stringify({ data: { ohlc } }));
  }) as typeof fetch;
  const d = new DataService({ bitstamp: bitstampFeed(f) }, mkdtempSync(join(tmpdir(), "tp-")), 1), bars = await d.history("bitstamp", "BTCUSD", "15m", from, to);
  const want = Array.from({ length: 3000 }, (_, i) => from + i * ms).filter((t) => (t / ms) % 10 !== 0); expect(bars.map((b) => b.t)).toEqual(want);
  const n = calls; expect(await d.history("bitstamp", "BTCUSD", "15m", from, to)).toHaveLength(want.length); expect(calls - n).toBeLessThanOrEqual(3);
});

import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, expect, test } from "vitest";
import { Connections } from "../src/connections";
import { demoFeed, type Feed } from "../src/data/feeds";
import { DataService } from "../src/data/service";
import { Db } from "../src/db";
import { Manager } from "../src/live/manager";
import { Notifier } from "../src/notify/notifier";
import { createServer } from "../src/server";
import { Vault } from "../src/vault/vault";

const dir = mkdtempSync(join(tmpdir(), "tp-")), db = new Db(join(dir, "t.db")), vault = new Vault("k".repeat(40));
let fetched = 0;
const counting: Feed = { async bars(_s, _tf, from, to) { fetched++; const out = []; for (let t = from; t < to; t += 3_600_000) out.push({ t, o: 1, h: 1, l: 1, c: 1, v: 1 }); return out; } };
const conns = new Connections(db, vault), notify = new Notifier(db, vault), data = new DataService({ demo: demoFeed, binance: counting }, join(dir, "bars"));
const manager = new Manager(db, data, conns, notify, false);
const app = createServer({ db, data, conns, notify, manager, token: "tok", allowLive: false, publicUrl: "", anthropicKey: "", aiModel: "" });
const call = async (method: string, path: string, body?: unknown, auth = "Bearer tok") => {
  const r = await app.request(path, { method, headers: { authorization: auth, "content-type": "application/json" }, body: body ? JSON.stringify(body) : undefined });
  return { status: r.status, body: r.headers.get("content-type")?.includes("json") ? await r.json() : new Float64Array(await r.arrayBuffer()) };
};
afterAll(() => manager.shutdown());
const dep = { name: "My bot", mode: "script", script: "long when close > open\nstop 1%", source: "demo", symbol: "SIM-BTCUSD", tf: "1m", costs: { commissionBps: 0, slippageBps: 0 }, connectionId: null, riskPct: 1, maxDailyLossR: 3, startEquity: 10000 };

test("nothing but the webhook answers without the token", async () => {
  for (const p of ["/status", "/connections", "/deployments", "/bars", "/stream", "/nope"]) expect((await call("GET", p, undefined, "")).status, p).toBe(401);
  expect((await call("POST", "/hooks/tradingview/guess", { action: "buy" }, "")).status).toBe(404);
});
test("finished history is downloaded once", async () => {
  const q = `/bars?source=binance&symbol=BTCUSDT&tf=1h&from=${Date.UTC(2022, 0, 1)}&to=${Date.UTC(2022, 5, 1)}`;
  const a = await call("GET", q), n = fetched, b = await call("GET", q);
  expect(fetched).toBe(n); expect(b.body).toEqual(a.body); expect((a.body as Float64Array).length / 6).toBe(151 * 24);
});
test("history never includes a bar that is still forming", async () => {
  for (const [source, symbol, tf, ms] of [["demo", "SIM-BTCUSD", "1h", 3_600_000], ["binance", "BTCUSDT", "1h", 3_600_000]] as const) {
    const now = Date.now(), a = (await call("GET", `/bars?source=${source}&symbol=${symbol}&tf=${tf}&from=${now - 86_400_000}&to=${now}`)).body as Float64Array, n = a.length / 6;
    expect(n).toBeGreaterThan(20); expect(a[n - 1] + ms).toBeLessThanOrEqual(Date.now()); expect(a[n - 1] + 2 * ms).toBeGreaterThan(now);
    if (source === "demo") { const whole = (await demoFeed.bars(symbol, tf, a[n - 1], a[n - 1] + ms))[0]; expect([a[2 * n - 1], a[5 * n - 1]]).toEqual([whole.o, whole.c]); }
  }
});
test("symbols can't escape the cache folder", async () => expect((await call("GET", "/bars?source=binance&symbol=..&tf=1h&from=1&to=2")).status).toBe(400));
test("bad scripts and real money are refused before anything starts", async () => {
  expect((await call("POST", "/deployments", { ...dep, script: "long when close" })).status).toBe(400);
  const id = conns.add({ provider: "binance", env: "live", label: "x", keyId: "abcd1234", secret: "topsecret" }).id;
  expect((await call("POST", "/deployments", { ...dep, source: "binance", connectionId: id })).body.error).toMatch(/switched off/);
  expect(JSON.stringify((await call("GET", "/connections")).body)).not.toMatch(/topsecret|abcd1234/);
});
test("deploy, pause, stop, delete", async () => {
  const { body } = await call("POST", "/deployments", dep);
  await new Promise((r) => setTimeout(r, 1500));
  const one = await call("GET", `/deployments/${body.id}`);
  expect(one.body.live).toMatchObject({ health: "ok" });
  expect((await call("DELETE", `/deployments/${body.id}`)).status).toBe(409);
  await call("POST", `/deployments/${body.id}/pause`);
  expect((await call("POST", "/deployments/stop-all")).body.failed).toEqual([]);
  expect((await call("DELETE", `/deployments/${body.id}`)).status).toBe(200);
}, 15_000);
test("webhook deployment opens a paper trade from an alert", async () => {
  const { body } = await call("POST", "/deployments", { ...dep, mode: "webhook", script: "" });
  const r = await call("POST", `/hooks/tradingview/${body.hookToken}`, { action: "buy", stop: "1000" }, "");
  expect(r.body.result).toBe("Opened");
  await manager.stopAll();
}, 15_000);

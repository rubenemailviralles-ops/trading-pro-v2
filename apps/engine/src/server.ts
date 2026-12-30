import { timingSafeEqual } from "node:crypto";
import { Hono } from "hono";
import { bodyLimit } from "hono/body-limit";
import { streamSSE } from "hono/streaming";
import { z } from "zod";
import { TIMEFRAMES, TOOLS, compile, translate, type Timeframe, type ToolId } from "@tp/core";
import { translateWithAi } from "./ai";
import { makeBroker } from "./brokers";
import { connectionInput, type Connections } from "./connections";
import { SYMBOLS } from "./data/feeds";
import type { Headlines } from "./data/headlines";
import type { DataService } from "./data/service";
import type { Db } from "./db";
import { AppError } from "./http";
import { accountTrades, closeAccountTrade } from "./live/account-trades";
import { guardKey } from "./live/guard";
import type { Manager } from "./live/manager";
import { channelInput, type Notifier } from "./notify/notifier";

export interface ServerDeps {
  headlines?: Headlines; db: Db; data: DataService; conns: Connections; notify: Notifier; manager: Manager;
  token: string; allowLive: boolean; publicUrl: string; anthropicKey: string; aiModel: string; ctraderSignIn?: string;
}

const tf = z.enum(TIMEFRAMES);
const costs = z.object({ commissionBps: z.number().min(0).max(200), slippageBps: z.number().min(0).max(200) });
const symbol = z.string().trim().regex(/^[A-Za-z0-9._-]{1,30}$/, "That symbol has characters no market uses");
const basket = z.object({ symbols: z.array(symbol).max(40), maxOpen: z.number().int().min(1).max(40) }).nullable();
const strategyBody = z.object({
  name: z.string().trim().min(1).max(80), description: z.string().max(5000).default(""), script: z.string().max(20_000),
  source: z.string().max(20), symbol, tf, costs,
  basket: basket.default(null),
  tests: z.array(z.object({ id: z.string().max(64), at: z.number(), asked: z.number(), trades: z.number(), source: z.string().max(20), markets: z.array(z.string().max(30)).max(40), tf, riskPct: z.number(), costs, balance: z.number(), end: z.number(), fees: z.number(), winRate: z.number(), profitFactor: z.number().nullable(), totalR: z.number(), avgR: z.number(), stdR: z.number(), tradesPerWeek: z.number(), maxDrawdownPct: z.number(), from: z.number(), to: z.number(), curve: z.array(z.number()).max(120), script: z.string().max(20_000) })).max(20).default([]),
  drawings: z.array(z.object({ id: z.string().max(64), side: z.enum(["long", "short"]), t: z.number(), entry: z.number().positive(), stop: z.number().positive(), target: z.number().positive().nullable(), note: z.string().max(200), source: z.string().max(20), symbol: z.string().max(30), tf: z.string().max(4) })).max(200).default([]),
  shapes: z.array(z.object({ id: z.string().max(64), tool: z.enum(Object.keys(TOOLS) as [ToolId, ...ToolId[]]), pts: z.array(z.object({ t: z.number(), p: z.number() })).min(1).max(300), label: z.string().max(60), ref: z.string().regex(/^[a-z][a-z0-9]{0,30}$/), color: z.number().int().min(0).max(9).optional(), text: z.string().max(300).optional(), source: z.string().max(20), symbol: z.string().max(30), tf: z.string().max(4) })).max(200).default([]),
  summary: z.object({ trades: z.number(), totalR: z.number(), winRate: z.number(), profitFactor: z.number().nullable(), maxDrawdownR: z.number(), from: z.number(), to: z.number(), curve: z.array(z.number()).max(120) }).nullable().default(null),
});
const zone = z.string().max(60).refine((t) => { try { new Intl.DateTimeFormat("en", { timeZone: t }); return true; } catch { return false; } }, "Unknown time zone");
const guardBody = z.object({
  label: z.string().trim().min(1).max(80), dayStart: z.number().positive().max(1e10).optional(),
  config: z.object({ size: z.number().positive().max(1e10), dailyPct: z.number().positive().max(100), maxPct: z.number().positive().max(100), drawdown: z.enum(["static", "trailing"]), tz: zone, stopAt: z.number().min(0.1).max(0.95) }),
});
const deployBody = z.object({
  guard: guardBody.optional(),
  strategyId: z.string().max(64).optional(), name: z.string().trim().min(1).max(80), script: z.string().max(20_000).default(""), mode: z.enum(["script", "webhook"]),
  source: z.enum(["demo", "binance", "bitstamp", "bybit", "oanda", "alpaca", "ctrader"]), symbol, tf, costs, connectionId: z.string().max(64).nullable(),
  riskPct: z.number().positive().max(10), maxDailyLossR: z.number().positive().max(100), startEquity: z.number().positive().max(1e9), confirm: z.string().max(80).optional(),
  expected: z.object({ trades: z.number(), avgR: z.number(), stdR: z.number(), winRate: z.number(), tradesPerWeek: z.number() }).nullable().optional(),
});
// TradingView sends placeholders as strings, so numbers are coerced.
const price = z.coerce.number().positive().optional();
const hookBody = z.object({ action: z.enum(["buy", "sell", "close", "stop"]), stop: price, target: price });

const same = (a: string, b: string) => { const x = Buffer.from(a), y = Buffer.from(b); return x.length === y.length && timingSafeEqual(x, y); };

export function createServer(d: ServerDeps): Hono {
  const app = new Hono();
  app.onError((e, c) => {
    if (e instanceof AppError) return c.json({ error: e.message }, e.status);
    if (e instanceof z.ZodError) { const i = e.issues[0]; return c.json({ error: `${i.path.length ? `${i.path.join(".")}: ` : ""}${i.message}` }, 400); }
    if (e instanceof SyntaxError) return c.json({ error: "The request body is not valid JSON" }, 400);
    console.error(e);
    return c.json({ error: e.message || "The engine hit an unexpected error" }, 500);
  });
  // Only the route that takes photos accepts large requests.
  const small = bodyLimit({ maxSize: 1_000_000 }), large = bodyLimit({ maxSize: 12_000_000 });
  app.use((c, next) => (c.req.path === "/translate" ? large : small)(c, next));

  // The only route reachable without the engine token. Each deployment has its own unguessable address.
  app.post("/hooks/tradingview/:token", async (c) => {
    const r = d.manager.byHook(c.req.param("token"));
    if (!r) return c.json({ error: "Unknown address" }, 404);
    return c.json({ result: await r.signal(hookBody.parse(JSON.parse(await c.req.text()))) });
  });

  app.use("*", async (c, next) => {
    if (!same(c.req.header("authorization") ?? "", `Bearer ${d.token}`)) return c.json({ error: "Not authorised" }, 401);
    await next();
  });

  app.get("/status", (c) => c.json({ ok: true, allowLive: d.allowLive, ai: !!d.anthropicKey, publicUrl: d.publicUrl }));
  app.get("/sources", async (c) => {
    const have = d.conns.list(), ct = have.some((x) => x.provider === "ctrader") ? d.conns.forData("ctrader") : null;
    // Every cTrader broker has its own list of markets, so ask, but never keep the page waiting for it.
    const theirs = ct?.provider === "ctrader" ? await Promise.race([d.conns.ctrader.account({ env: ct.env, accountId: Number(ct.accountId), grantId: ct.grantId }).symbols().catch(() => null), new Promise<null>((ok) => setTimeout(() => ok(null), 6000).unref())]) : null;
    return c.json(Object.entries(SYMBOLS).map(([id, s]) => ({ id, ...s, ...(id === "ctrader" && theirs?.length && { symbols: theirs.slice(0, 40), more: theirs.slice(40) }), connected: !s.needsKey || have.some((x) => x.provider === id) })));
  });
  /** Binary columns: 100k bars are 4.8 MB here against roughly 10 MB of JSON, and need no parsing. */
  app.get("/bars", async (c) => {
    const q = z.object({ source: z.string(), symbol, tf, from: z.coerce.number(), to: z.coerce.number() }).parse(c.req.query());
    if (!(q.to > q.from)) throw new AppError("The end date must be after the start date");
    const bars = await d.data.history(q.source, q.symbol, q.tf as Timeframe, q.from, q.to);
    const n = bars.length, a = new Float64Array(n * 6);
    bars.forEach((b, i) => { a[i] = b.t; a[n + i] = b.o; a[2 * n + i] = b.h; a[3 * n + i] = b.l; a[4 * n + i] = b.c; a[5 * n + i] = b.v; });
    return c.body(a.buffer as ArrayBuffer, 200, { "Content-Type": "application/octet-stream" });
  });
  app.post("/translate", async (c) => {
    const { text, photos, seen } = z.object({
      text: z.string().trim().max(5000), photos: z.array(z.string().max(3_000_000).regex(/^data:image\/jpeg;base64,[A-Za-z0-9+/=]+$/, "Photos must be JPEG")).max(8).default([]), seen: z.array(z.string().max(300)).max(12).default([]),
    }).parse(await c.req.json());
    if (text.length < 3 && !photos.length) throw new AppError("Describe the strategy or add a chart photo first");
    if (!d.anthropicKey) return c.json(translate(text));
    try { return c.json(await translateWithAi(text, d.anthropicKey, d.aiModel, fetch, photos, seen)); }
    catch (e) {
      // Photos can't be read without the model, so say so rather than guess.
      if (photos.length) throw new AppError(`Claude could not read the photos: ${(e as Error).message}`, 502);
      const t = translate(text); return c.json({ ...t, assumptions: [`The AI model was unavailable (${(e as Error).message}), so this came from the built-in reader`, ...t.assumptions] }); }
  });

  app.get("/strategies", (c) => c.json(d.db.strategies()));
  app.get("/strategies/:id", (c) => { const s = d.db.strategy(c.req.param("id")); if (!s) throw new AppError("That strategy doesn't exist", 404); return c.json(s); });
  app.put("/strategies/:id", async (c) => {
    const id = z.string().regex(/^[\w-]{8,64}$/).parse(c.req.param("id")), now = Date.now(), old = d.db.strategy(id);
    const s = { ...strategyBody.parse(await c.req.json()), id, createdAt: old?.createdAt ?? now, updatedAt: now };
    d.db.saveStrategy(s);
    return c.json(s);
  });
  app.delete("/strategies/:id", (c) => { d.db.deleteStrategy(c.req.param("id")); return c.json({ ok: true }); });

  app.get("/strategies/:id/versions", (c) => c.json(d.db.versions(c.req.param("id"))));
  app.post("/strategies/:id/versions", async (c) => {
    const s = d.db.strategy(c.req.param("id"));
    if (!s) throw new AppError("That strategy doesn't exist", 404);
    const b = z.object({ note: z.string().trim().max(200).default(""), script: z.string().max(20_000) }).parse(await c.req.json());
    return c.json(d.db.addVersion(s.id, { at: Date.now(), note: b.note, script: b.script, symbol: s.symbol, tf: s.tf, summary: s.script === b.script ? s.summary : null }));
  });
  app.delete("/strategies/:id/versions/:v", (c) => { d.db.deleteVersion(c.req.param("id"), Number(c.req.param("v"))); return c.json({ ok: true }); });

  app.get("/connections", (c) => c.json(d.conns.list()));
  app.post("/connections", async (c) => {
    let x = connectionInput.parse(await c.req.json());
    if (x.provider === "ctrader") { const a = await d.conns.ctraderAccount(x.grantId, x.accountId); x = { ...x, env: a.env, login: a.login }; }
    // Prove the key works before storing it.
    const b = makeBroker({ ...x, id: "new" }, d.conns.ctrader), note = (await b.checkKey?.())?.note ?? "", account = await b.account();
    return c.json({ connection: d.conns.add(x), account, note });
  });
  app.get("/ctrader", (c) => c.json({ app: d.conns.ctraderApp(), signIn: d.ctraderSignIn ?? "https://id.ctrader.com/my/settings/openapi/grantingaccess/" }));
  app.put("/ctrader", async (c) => { d.conns.setCtraderApp(z.object({ clientId: z.string().trim().min(1).max(300), clientSecret: z.string().trim().min(1).max(300) }).parse(await c.req.json())); return c.json({ ok: true }); });
  app.delete("/ctrader", (c) => {
    if (d.conns.list().some((x) => x.provider === "ctrader")) throw new AppError("Remove the cTrader accounts first", 409);
    d.conns.removeCtraderApp(); return c.json({ ok: true });
  });
  app.post("/ctrader/sign-in", async (c) => { const x = z.object({ code: z.string().min(1).max(2000), redirect: z.url().max(500) }).parse(await c.req.json()); return c.json(await d.conns.ctraderSignIn(x.code, x.redirect)); });
  app.post("/connections/:id/test", async (c) => c.json(await makeBroker(d.conns.get(c.req.param("id")), d.conns.ctrader).account()));
  app.delete("/connections/:id", (c) => {
    const id = c.req.param("id"), used = d.db.deployments().find((x) => x.connectionId === id && x.status !== "stopped");
    if (used) throw new AppError(`${used.name} is trading through this connection. Stop it first`, 409);
    d.conns.remove(id); d.manager.guards.remove(`conn:${id}`);
    return c.json({ ok: true });
  });

  app.get("/account-trades", async (c) => c.json(await accountTrades(d.conns.list(), (id) => makeBroker(d.conns.get(id), d.conns.ctrader), () => d.db.deployments())));
  app.post("/account-trades/close", async (c) => { const x = z.object({ connectionId: z.string().max(64), id: z.string().max(64) }).parse(await c.req.json()); await closeAccountTrade(makeBroker(d.conns.get(x.connectionId), d.conns.ctrader), x.connectionId, x.id, d.db.deployments()); return c.json({ ok: true }); });
  app.get("/headlines", async (c) => { if (!d.headlines) throw new AppError("Headlines are not set up", 404); return c.json(await d.headlines.get()); });
  app.get("/guards", (c) => c.json(d.manager.guards.list()));
  app.put("/guards/:key", async (c) => {
    const key = c.req.param("key"), known = d.db.deployments().some((x) => guardKey(x) === key) || d.conns.list().some((x) => `conn:${x.id}` === key);
    if (!known) throw new AppError("There is no account with that name to guard", 404);
    d.manager.guards.set(key, guardBody.parse(await c.req.json()));
    return c.json({ ok: true });
  });
  app.post("/guards/:key/reset", (c) => { const g = d.manager.guards.get(c.req.param("key")); if (!g) throw new AppError("That guard doesn't exist", 404); g.reset(); return c.json({ ok: true }); });
  app.delete("/guards/:key", (c) => { d.manager.guards.remove(c.req.param("key")); return c.json({ ok: true }); });

  app.get("/channels", (c) => c.json(d.notify.list()));
  app.post("/channels", async (c) => c.json(d.notify.add(channelInput.parse(await c.req.json()))));
  app.post("/channels/:id/test", async (c) => { await d.notify.test(c.req.param("id")); return c.json({ ok: true }); });
  app.delete("/channels/:id", (c) => { d.notify.remove(c.req.param("id")); return c.json({ ok: true }); });

  app.get("/deployments", (c) => c.json(d.manager.list()));
  app.post("/deployments", async (c) => {
    const x = deployBody.parse(await c.req.json());
    if (x.mode === "script") { const r = compile(x.script); if (!r.ok) throw new AppError(`Line ${r.errors[0].line}: ${r.errors[0].message}`); }
    return c.json(d.manager.deploy(x));
  });
  app.post("/deployments/together", async (c) => {
    const raw = await c.req.json(), x = deployBody.parse({ ...raw, symbol: raw?.markets?.[0]?.symbol });
    const t = z.object({ markets: z.array(z.object({ symbol, costs, expected: deployBody.shape.expected })).min(2, "Pick at least two markets").max(40), maxOpen: z.number().int().min(1).max(40) }).parse(raw);
    if (x.mode !== "script") throw new AppError("TradingView alerts trade one market each");
    if (new Set(t.markets.map((m) => m.symbol)).size !== t.markets.length) throw new AppError("The same market is listed twice");
    const r = compile(x.script); if (!r.ok) throw new AppError(`Line ${r.errors[0].line}: ${r.errors[0].message}`);
    return c.json(await d.manager.deployTogether(x, t));
  });
  app.post("/deployments/stop-all", async (c) => c.json(await d.manager.stopAll()));
  app.get("/deployments/:id", (c) => {
    const x = d.manager.list().find((y) => y.deployment.id === c.req.param("id"));
    if (!x) throw new AppError("That deployment doesn't exist", 404);
    return c.json({ ...x, trades: d.db.trades(x.deployment.id), events: d.db.events(50, x.deployment.id) });
  });
  app.get("/deployments/:id/bars", (c) => c.json(d.manager.runner(c.req.param("id")).history()));
  app.post("/deployments/:id/:action{pause|resume|close|stop}", async (c) => {
    const { id, action } = c.req.param();
    if (action === "stop") await d.manager.stop(id);
    else if (action === "close") await d.manager.runner(id).flatten();
    else await d.manager.runner(id).setStatus(action === "pause" ? "paused" : "running");
    return c.json({ ok: true });
  });
  app.put("/deployments/:id/trades/:seq", async (c) => {
    const x = z.object({ note: z.string().max(2000), tags: z.array(z.string().trim().min(1).max(30)).max(10) }).parse(await c.req.json());
    const t = d.db.annotate(c.req.param("id"), Number(c.req.param("seq")), { note: x.note, tags: [...new Set(x.tags)] });
    if (!t) throw new AppError("That trade doesn't exist", 404);
    return c.json(t);
  });
  app.delete("/deployments/:id", (c) => {
    const x = d.db.deployments().find((y) => y.id === c.req.param("id"));
    if (x && x.status !== "stopped") throw new AppError("Stop it before deleting it", 409);
    if (x) { d.db.deleteDeployment(x.id); d.manager.guards.tidy(); }
    return c.json({ ok: true });
  });

  app.get("/events", (c) => c.json(d.db.events(100)));
  app.post("/events/read", (c) => { d.db.markRead(); return c.json({ ok: true }); });
  app.get("/stream", (c) => streamSSE(c, async (s) => {
    const offs = [
      d.manager.subscribe((x) => void s.writeSSE({ event: "snapshot", data: JSON.stringify(x) })),
      d.notify.subscribe((x) => void s.writeSSE({ event: "event", data: JSON.stringify(x) })),
    ];
    s.onAbort(() => offs.forEach((o) => o()));
    while (!s.aborted) { await s.writeSSE({ event: "ping", data: "1" }); await s.sleep(15_000); }
  }));
  return app;
}

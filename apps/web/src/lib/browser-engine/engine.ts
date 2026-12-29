/**
 * The engine for the browser edition. It answers the same requests as apps/engine and runs the same
 * live Runner, but stores everything in this browser. Trades are paper unless the person connects a broker
 * here, which needs a PIN (see keys.ts). In a browser, strategies only run while the app is open on the screen.
 * The Android app keeps this page running with the phone locked and calls __tpPulse to keep it on time.
 */
import { PUBLISHERS, headline, parseRss, mergeHeadlines, type Headline, type HeadlineList, BINANCE_MARKETS, BINANCE_NOTE, BITSTAMP_MARKETS, BITSTAMP_NOTE, BYBIT_MARKETS, BYBIT_NOTE, DEMO_SYMBOLS, realTrades, compile, tfToMs, translate, type Bar, type BitstampRow, type Costs, type Timeframe } from "@tp/core";
import { groupView } from "@tp/engine/group";
import { Guards, guardKey, guardView, type GuardInput, type GuardRow } from "@tp/engine/guard";
import { accountTrades, closeAccountTrade } from "@tp/engine/account-trades";
import { AlpacaBroker } from "@tp/engine/alpaca";
import { alpacaBars } from "@tp/engine/alpaca-prices";
import { BinanceBroker } from "@tp/engine/binance";
import type { Broker } from "@tp/engine/broker";
import { BybitBroker } from "@tp/engine/bybit";
import { bybitBars } from "@tp/engine/bybit-prices";
import { CtraderHub } from "@tp/engine/ctrader";
import { AppError } from "@tp/engine/http";
import { OandaBroker } from "@tp/engine/oanda";
import { oandaBars } from "@tp/engine/oanda-prices";
import { SYMBOLS } from "@tp/engine/symbols";
import { Runner, type Snapshot } from "@tp/engine/runner";
import { barStore } from "../idb";
import { brokerFetch, native } from "../native";
import { PhoneKeys, type PhoneConnection } from "./keys";
import type { DeploymentRow, EventRow, LiveTrade, StrategyRow, VersionRow } from "@tp/engine/types";

class HttpError extends Error { constructor(message: string, readonly status = 400) { super(message); } }

// ---------- Storage. Read fresh each time, so several tabs never overwrite each other with old copies.
const read = <T,>(k: string, or: T): T => { try { const v = localStorage.getItem(`tp:${k}`); return v ? (JSON.parse(v) as T) : or; } catch { return or; } };
function write(k: string, v: unknown): void {
  try { localStorage.setItem(`tp:${k}`, JSON.stringify(v)); }
  catch { throw new HttpError("This browser's storage is full or blocked. Delete old strategies, or leave private browsing"); }
}
const drop = (k: string) => localStorage.removeItem(`tp:${k}`);
const ids = (kind: string) => Object.keys(localStorage).filter((k) => k.startsWith(`tp:${kind}:`)).map((k) => k.slice(4 + kind.length));
const db = {
  strategies: () => ids("strategy").map((i) => read<StrategyRow | null>(`strategy:${i}`, null)).filter((s) => !!s).sort((a, b) => b.updatedAt - a.updatedAt),
  deployments: () => ids("deployment").map((i) => read<DeploymentRow | null>(`deployment:${i}`, null)).filter((s) => !!s).sort((a, b) => b.startedAt - a.startedAt),
  saveDeployment: (d: DeploymentRow) => write(`deployment:${d.id}`, d),
  trades: (d: string) => read<LiveTrade[]>(`trades:${d}`, []),
  closeTrade(d: DeploymentRow, t: LiveTrade) { write(`trades:${d.id}`, [...db.trades(d.id), t]); db.saveDeployment(d); },
  events: () => read<EventRow[]>("events", []),
  guards: () => read<GuardRow[]>("guards", []),
  saveGuard: (g: GuardRow) => write("guards", [...db.guards().filter((x) => x.key !== g.key), g]),
  deleteGuard: (key: string) => write("guards", db.guards().filter((x) => x.key !== key)),
};

// ---------- Updates to the page
type Listener = { snapshot(s: Snapshot): void; event(e: EventRow): void };
const listeners = new Set<Listener>();
export function subscribe(l: Listener): () => void { listeners.add(l); lead(); return () => void listeners.delete(l); }
const notify = {
  emit(e: Omit<EventRow, "id" | "read" | "at"> & { at?: number }): EventRow {
    const old = db.events(), row: EventRow = { ...e, at: e.at ?? Date.now(), id: (old[0]?.id ?? 0) + 1, read: false };
    write("events", [row, ...old].slice(0, 300));
    listeners.forEach((l) => l.event(row));
    if (row.kind !== "info" && row.kind !== "stop") native?.alert(row.title, row.body, row.kind === "error");
    return row;
  },
};

// ---------- Brokers
const DAY = 86_400_000;
const keys = new PhoneKeys();
/** The Android app opens the keys by itself. Nothing is answered before that, or the screens would show them as locked. */
const ready = keys.resume();
const hub = new CtraderHub(
  { app: () => { const a = keys.app(); if (!a) throw new HttpError("Enter your cTrader application's client ID and secret first"); return a; }, grant: (id) => keys.grant(id), saveGrant: (id, g) => keys.saveGrant(id, g) },
  { demo: "wss://demo.ctraderapi.com:5036", live: "wss://live.ctraderapi.com:5036", token: "https://openapi.ctrader.com/apps/token" }, brokerFetch);
const ctrader = (c: Extract<PhoneConnection, { provider: "ctrader" }>) => hub.account({ env: c.env, accountId: Number(c.accountId), grantId: c.grantId });
function makeBroker(c: PhoneConnection): Broker {
  switch (c.provider) {
    case "ctrader": return ctrader(c);
    case "oanda": return new OandaBroker(c, brokerFetch);
    case "bybit": return new BybitBroker(c, brokerFetch);
    case "binance": return new BinanceBroker(c, brokerFetch);
    case "alpaca": return new AlpacaBroker(c, brokerFetch);
  }
}
const allowLive = () => read("allowLive", false);
const busyOn = (id: string) => db.deployments().find((d) => d.connectionId === id && d.status !== "stopped");
/** Prices from the account a strategy trades on, or null when they are public. */
function ownBars(c: PhoneConnection, symbol: string, tf: Timeframe, from: number, to: number): Promise<Bar[]> | null {
  return c.provider === "ctrader" ? ctrader(c).bars(symbol, tf, from, to) : c.provider === "oanda" ? oandaBars(c, symbol, tf, from, to, brokerFetch) : c.provider === "alpaca" ? alpacaBars(c, symbol, tf, from, to, brokerFetch) : null;
}
/** Kept on this device in fixed pieces, because a finished stretch of history never changes. */
async function keptBars(name: string, get: (from: number, to: number) => Promise<Bar[]>, span: number, from: number, to: number): Promise<Float64Array> {
  const starts: number[] = [], parts: Float64Array[] = [];
  for (let t = Math.floor(from / span) * span; t < to; t += span) starts.push(t);
  let next = 0;
  await Promise.all(Array.from({ length: 3 }, async () => {
    while (next < starts.length) {
      const k = next++, start = starts[k], end = start + span, settled = end < Date.now() - 3_600_000, key = `${name}|${start}`;
      const saved = settled ? await barStore.get(key).catch(() => undefined) : undefined;
      if (saved) { parts[k] = saved; continue; }
      const rows = await get(start, Math.min(end, Date.now() + 1)), a = new Float64Array(rows.length * 6);
      rows.forEach((b, i) => a.set([b.t, b.o, b.h, b.l, b.c, b.v], i * 6)); parts[k] = a;
      if (settled) void barStore.put(key, a).catch(() => {});
    }
  }));
  const all: number[][] = []; parts.forEach((a, k) => { for (let i = 0; i < a.length; i += 6) if (a[i] >= from && a[i] < to && a[i] >= starts[k] && a[i] < starts[k] + span) all.push([a[i], a[i + 1], a[i + 2], a[i + 3], a[i + 4], a[i + 5]]); });
  const out = new Float64Array(all.length * 6); all.forEach((r, i) => { for (let k = 0; k < 6; k++) out[k * all.length + i] = r[k]; });
  return out;
}

// ---------- Prices
let feed: Worker | null = null, seq = 0;
const waiting = new Map<number, (a: Float64Array) => void>();
function demo(symbol: string, tf: Timeframe, from: number, to: number): Promise<Float64Array> {
  if (!DEMO_SYMBOLS[symbol]) throw new HttpError(`Unknown simulated market "${symbol}"`);
  if (!feed) {
    feed = new Worker(new URL("./feed.worker.ts", import.meta.url), { type: "module" });
    feed.onmessage = (e: MessageEvent<{ id: number; a: Float64Array }>) => { waiting.get(e.data.id)?.(e.data.a); waiting.delete(e.data.id); };
  }
  const id = ++seq;
  return new Promise((ok) => { waiting.set(id, ok); feed!.postMessage({ id, symbol, tf, from, to }); });
}
type Kline = [number, string, string, string, string, string];
async function binance(symbol: string, tf: Timeframe, from: number, to: number): Promise<Float64Array> {
  const ms = tfToMs(tf), page = 1500 * ms, starts: number[] = [];
  for (let t = Math.ceil(from / ms) * ms; t < to; t += page) starts.push(t);
  const parts: Kline[][] = new Array(starts.length);
  let next = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (next < starts.length) {
      const k = next++, q = new URLSearchParams({ symbol, interval: tf, startTime: String(starts[k]), endTime: String(Math.min(to, starts[k] + page) - 1), limit: "1500" });
      let r: Response;
      try { r = await brokerFetch(`https://fapi.binance.com/fapi/v1/klines?${q}`, { signal: AbortSignal.timeout(20_000) }); }
      catch { throw new HttpError("Binance can't be reached from this browser. It may be blocked in your region or by an extension", 502); }
      if (!r.ok) throw new HttpError(`Binance: ${((await r.json().catch(() => ({}))) as { msg?: string }).msg ?? `request refused (${r.status})`}`, 502);
      parts[k] = (await r.json()) as Kline[];
    }
  }));
  const rows = parts.flat(), n = rows.length, a = new Float64Array(n * 6);
  rows.forEach((r, i) => { for (let c = 0; c < 6; c++) a[c * n + i] = Number(r[c]); });
  return a;
}
/** Finished pages never change, so they are kept on this device and downloaded once. */
async function bitstamp(symbol: string, tf: Timeframe, from: number, to: number): Promise<Float64Array> {
  const ms = tfToMs(tf), page = 1000 * ms, starts: number[] = [];
  for (let t = Math.floor(from / page) * page; t < to; t += page) starts.push(t);
  const parts: Float64Array[] = new Array(starts.length), live = to - from < page;
  let next = 0;
  await Promise.all(Array.from({ length: 5 }, async () => {
    while (next < starts.length) {
      const k = next++, start = starts[k], end = start + page, settled = end < Date.now() - 3_600_000, key = `bitstamp|${symbol}|${tf}|${start}`;
      const saved = settled ? await barStore.get(key).catch(() => undefined) : undefined;
      if (saved) { parts[k] = saved; continue; }
      const q = new URLSearchParams({ step: String(ms / 1000), limit: "1000", start: String(Math.ceil((live ? Math.max(from, start) : start) / 1000)), end: String(Math.floor((Math.min(end, Date.now()) - 1) / 1000)) });
      let r: Response | null = null;
      for (let go = 1; ; go++) {
        try { r = await brokerFetch(`https://www.bitstamp.net/api/v2/ohlc/${encodeURIComponent(symbol.toLowerCase())}/?${q}`, { signal: AbortSignal.timeout(20_000) }); if (r.ok || (r.status < 500 && r.status !== 429)) break; } catch { r = null; }
        if (go >= 4) break;
        await new Promise((ok) => setTimeout(ok, 500 * 2 ** go));
      }
      if (!r) throw new HttpError("Bitstamp can't be reached from this browser. Link your server to use it, or pick Binance", 502);
      if (!r.ok) throw new HttpError(r.status === 404 ? `Bitstamp has no market called ${symbol}` : `Bitstamp refused the request (${r.status})`, 502);
      // Bitstamp ignores the start and sends the last thousand bars before the end, so a short page overlaps the one before it.
      const rows = realTrades(((await r.json()) as { data: { ohlc: BitstampRow[] } }).data.ohlc).filter((b) => b.t >= start && b.t < end), a = new Float64Array(rows.length * 6);
      rows.forEach((b, i) => a.set([b.t, b.o, b.h, b.l, b.c, b.v], i * 6));
      parts[k] = a;
      if (settled) void barStore.put(key, a).catch(() => {});
    }
  }));
  const rows: number[] = [];
  // Checked again here for pages saved on this device before that was known.
  parts.forEach((a, p) => { for (let i = 0; i < a.length; i += 6) if (a[i] >= from && a[i] < to && a[i] >= starts[p] && a[i] < starts[p] + page) rows.push(p, i); });
  const n = rows.length / 2, out = new Float64Array(n * 6);
  for (let i = 0; i < n; i++) for (let c = 0; c < 6; c++) out[c * n + i] = parts[rows[i * 2]][rows[i * 2 + 1] + c];
  return out;
}
const asColumns = (rows: Bar[]) => { const n = rows.length, a = new Float64Array(n * 6); rows.forEach((b, i) => [b.t, b.o, b.h, b.l, b.c, b.v].forEach((x, k) => (a[k * n + i] = x))); return a; };
async function columns(source: string, symbol: string, tf: Timeframe, from: number, to: number): Promise<Float64Array> {
  if (source === "demo") return demo(symbol, tf, from, Math.min(to, Date.now()));
  if (source === "binance") return binance(symbol.toUpperCase(), tf, from, to);
  if (source === "bitstamp") return bitstamp(symbol.toUpperCase(), tf, from, to);
  if (source === "bybit") {
    const id = symbol.toUpperCase(), ms = tfToMs(tf), get = (a: number, b: number) => bybitBars(id, tf, a, b, brokerFetch).catch((e: Error) => { throw native ? e : new HttpError(`${e.message}. If it keeps failing, this browser can't use Bybit directly. The Android app can`, 502); });
    // A running strategy asks for a few bars every few seconds, so it skips the pieces kept for backtests.
    return to - from < 1000 * ms ? asColumns(await get(from, to)) : keptBars(`bybit|${id}|${tf}`, get, Math.max(1000 * ms, 5 * DAY), from, to);
  }
  if (source === "oanda" || source === "ctrader" || source === "alpaca") {
    const c = keys.first(source);
    if (!c) throw new HttpError(keys.list().some((x) => x.provider === source) ? "Enter your PIN to load prices from your broker" : `Connect ${SYMBOLS[source].label} under Connections first`);
    return keptBars(`${c.provider}|${"accountId" in c ? c.accountId : c.keyId.slice(-6)}|${symbol}|${tf}`, (a, b) => ownBars(c, symbol, tf, a, b)!, 60 * DAY, from, to);
  }
  throw new HttpError("That data source needs the server version");
}
async function bars(source: string, symbol: string, tf: Timeframe, from: number, to: number): Promise<Bar[]> {
  const a = await columns(source, symbol, tf, from, to), n = a.length / 6;
  return Array.from({ length: n }, (_, i) => ({ t: a[i], o: a[n + i], h: a[2 * n + i], l: a[3 * n + i], c: a[4 * n + i], v: a[5 * n + i] }));
}
/** Finished bars only, as on the server: a bar still forming would change the result on every reload. */
async function history(source: string, symbol: string, tf: Timeframe, from: number, to: number): Promise<Float64Array> {
  const a = await columns(source, symbol, tf, from, to), n = a.length / 6, end = Date.now() - tfToMs(tf);
  let m = n;
  while (m > 0 && a[m - 1] > end) m--;
  if (m === n) return a;
  const out = new Float64Array(m * 6);
  for (let c = 0; c < 6; c++) out.set(a.subarray(c * n, c * n + m), c * m);
  return out;
}

// ---------- Headlines. Publishers don't let other sites read their feeds from a browser, so this uses a public service that gathers them.
async function headlines(): Promise<HeadlineList> {
  const now = Date.now(), old = read<HeadlineList | null>("headlines", null);
  if (old && now - old.at < 120_000) return old;
  const ask = (path: string) => fetch(`https://cryptocurrency.cv/api/${path}`, { signal: AbortSignal.timeout(15_000), referrerPolicy: "no-referrer" }).then((r) => { if (!r.ok) throw new Error(String(r.status)); return r; });
  const known = new Map(PUBLISHERS.map((p) => [p.name.toLowerCase(), p.name as string]));
  let fresh: Headline[] = [];
  try { fresh = parseRss((await (await ask("rss")).text()).slice(0, 2_000_000), null, now); } catch { /* Try the shorter list below. */ }
  if (!fresh.length) try {
    const rows = ((await (await ask("news?limit=20")).json()) as { articles?: { title?: unknown; link?: unknown; source?: unknown; pubDate?: unknown }[] }).articles ?? [];
    fresh = rows.map((a) => headline(String(a.title ?? "").trim(), String(a.link ?? ""), String(a.source ?? "").slice(0, 40), Date.parse(String(a.pubDate)), now)).filter((h): h is Headline => !!h);
  } catch { /* Handled just below. */ }
  // The service covers several languages, and this app is in English.
  fresh = fresh.filter((h) => /[a-z]{3}/i.test(h.title) && !/[\u3040-\u30ff\u3400-\u9fff\uac00-\ud7af]/.test(h.title)).map((h) => ({ ...h, source: known.get(h.source.toLowerCase()) ?? h.source }));
  if (!fresh.length) { if (old) return old; throw new HttpError("The public news service can't be reached from this browser right now. Try again in a minute, or link your server, which reads the news sites directly", 502); }
  // It sends about 20 at a time, so stories already seen stay for two days.
  const list: HeadlineList = { items: mergeHeadlines([fresh, (old?.items ?? []).filter((h) => now - h.at < 2 * DAY)]), at: now, missing: [] };
  write("headlines", list);
  return list;
}

// ---------- Paper trading. One tab at a time runs it; when that tab closes, the next one takes over.
const runners = new Map<string, Runner>();
let leader = false, asked = false, guards: Guards | null = null;
function guarded(): Guards {
  if (!leader || !guards) throw new HttpError("Paper trading is running in another tab. Use that one, or close it", 409);
  return guards;
}
function lead(): void {
  if (asked) return;
  asked = true;
  const start = async () => { await ready; leader = true; guards = new Guards(db, (kind, title, body) => void notify.emit({ kind, title, body, deploymentId: null, r: null }), async (id) => makeBroker(keys.get(id)).account(), (id) => runners.get(id)?.exposure() ?? null); for (const d of db.deployments()) if (d.status !== "stopped") launch(d);
    tellPhone();
    if (native && db.deployments().some((d) => d.connectionId && d.status !== "stopped" && !runners.has(d.id))) native.alert("Enter your PIN", "Your broker strategies are waiting for it in Trading Pro. Stops at your broker stay in place.", true);
  };
  if (!navigator.locks) { void start(); return; }
  void navigator.locks.request("trading-pro-engine", async () => { await start(); return new Promise<never>(() => {}); });
}
function launch(d: DeploymentRow): void {
  // A broker account waits for the PIN. Its stops are at the broker meanwhile.
  if (d.connectionId && (keys.state() !== "open" || !keys.list().some((c) => c.id === d.connectionId))) return;
  const conn = d.connectionId ? keys.get(d.connectionId) : null;
  const c = compile(d.script);
  if (!c.ok) return;
  const r = new Runner(d, c.strategy, { db, notify, broker: conn && makeBroker(conn), group: groupView(db, d), guard: () => guards?.for(d) ?? null, bars: (from, to) => (conn?.provider === "ctrader" ? ctrader(conn).live(d.symbol, d.tf, from, to) : conn && ownBars(conn, d.symbol, d.tf, from, to) || bars(d.source, d.symbol, d.tf, from, to)), onSnapshot: (s) => listeners.forEach((l) => l.snapshot(s)) });
  runners.set(d.id, r);
  void look(d.id, r);
}
/** When each strategy should next look at its market. The page's timer and the phone's pulse both check it. */
const next = new Map<string, number>();
async function look(id: string, r: Runner): Promise<void> {
  next.set(id, Infinity);
  await r.tick(); tellPhone();
  if (runners.get(id) !== r) { if (!runners.has(id)) next.delete(id); return; }
  const now = Date.now(), ms = tfToMs(r.d.tf), wait = Math.min(r.d.source === "demo" ? 1000 : 5000, (Math.floor(now / ms) + 1) * ms + 400 - now);
  next.set(id, now + wait); setTimeout(pulse, wait);
}
function pulse(): void { const now = Date.now(); for (const [id, r] of runners) if ((next.get(id) ?? 0) <= now) void look(id, r); }
let told = "";
/** The permanent notification: how many strategies need the phone awake, and what they hold. */
function tellPhone(): void {
  if (!native) return;
  const on = db.deployments().filter((d) => d.status !== "stopped" && runners.has(d.id)), held = on.flatMap((d) => { const p = runners.get(d.id)!.snapshot().position; return p ? [`${p.side} ${d.symbol} ${p.r >= 0 ? "+" : "−"}${Math.abs(p.r).toFixed(1)}R`] : []; });
  const text = held.length ? held.slice(0, 3).join(", ") : "Waiting for a signal", key = `${on.length}|${text}`;
  if (key === told) return;
  told = key; native.running(on.length, text);
}
if (native) window.__tpPulse = () => { if (leader) native!.beat(); pulse(); };
// Coming back to the app: look at the market at once instead of when the paused timer gets round to it.
if (typeof document !== "undefined") document.addEventListener("visibilitychange", () => { if (document.visibilityState === "visible") for (const [id, r] of runners) if (next.get(id) !== Infinity) void look(id, r); });
function runner(id: string): Runner {
  const r = runners.get(id);
  if (!r) throw new HttpError(leader ? (keys.state() === "locked" ? "Enter your PIN first" : "That deployment isn't running") : "Paper trading is running in another tab. Use that one, or close it", 409);
  return r;
}
async function stop(id: string) { await runner(id).setStatus("stopped"); runners.delete(id); tellPhone(); }
const list = () => db.deployments().map((d) => ({ deployment: d, live: runners.get(d.id)?.snapshot() ?? null }));

// ---------- The same requests the server answers
export async function handle(method: string, url: string, body?: unknown): Promise<Response> {
  await ready;
  try { const x = await route(method, url, body); return x instanceof Float64Array ? new Response(x as Float64Array<ArrayBuffer>) : Response.json(x); }
  catch (e) { return Response.json({ error: (e as Error).message }, { status: e instanceof HttpError || e instanceof AppError ? e.status : 400 }); }
}
async function route(method: string, url: string, body: unknown): Promise<unknown> {
  const [path, query] = url.split("?"), p = path.split("/").slice(1), q = new URLSearchParams(query), ok = { ok: true }, id = p[1];
  switch (`${method} ${p[0]}${p[2] ? `/${p[2]}` : ""}`) {
    case "GET status": return { ok: true, allowLive: allowLive(), ai: false, publicUrl: "", keys: keys.state() };
    case "PUT live-trading": {
      const b = body as { on: boolean; confirm?: string };
      if (b.on && b.confirm?.trim().toUpperCase() !== "REAL MONEY") throw new HttpError("Type REAL MONEY to switch it on");
      if (!b.on && db.deployments().some((d) => d.env === "live" && d.status !== "stopped")) throw new HttpError("Stop the strategies trading real money first", 409);
      write("allowLive", !!b.on); return ok;
    }
    case "POST keys": {
      if (id === "lock") {
        if ([...runners.values()].some((r) => r.d.connectionId)) throw new HttpError("Strategies are trading through your broker here. Stop them before locking", 409);
        keys.lock(); hub.reset(); return ok;
      }
      const fresh = keys.state() === "none";
      await keys.unlock(String((body as { pin: string }).pin));
      if (fresh) void navigator.storage?.persist?.();
      if (leader) for (const d of db.deployments()) if (d.connectionId && d.status !== "stopped" && !runners.has(d.id)) launch(d);
      return ok;
    }
    case "DELETE keys": {
      if ([...runners.values()].some((r) => r.d.connectionId)) throw new HttpError("Stop the strategies trading through your broker first", 409);
      // Without the keys nothing here can manage those trades any more, so they can't be shown as running.
      for (const d of db.deployments()) if (d.connectionId && d.status !== "stopped") db.saveDeployment({ ...d, status: "stopped" });
      keys.wipe(); hub.reset(); return ok;
    }
    case "GET sources": return [
      { id: "demo", label: "Simulated markets", needsKey: false, connected: true, note: "Random prices for learning the app. Results say nothing about real markets.", symbols: Object.entries(DEMO_SYMBOLS).map(([i, s]) => ({ id: i, label: s.label })) },
      { id: "bitstamp", label: "Bitstamp, 10+ years", needsKey: false, connected: true, note: BITSTAMP_NOTE, symbols: BITSTAMP_MARKETS },
      { id: "bybit", label: "Bybit", needsKey: false, connected: true, note: BYBIT_NOTE, symbols: BYBIT_MARKETS },
      { id: "binance", label: "Binance futures", needsKey: false, connected: true, note: BINANCE_NOTE, symbols: BINANCE_MARKETS },
      ...(await Promise.all((["oanda", "ctrader", ...(native ? ["alpaca" as const] : [])] as const).map(async (i) => {
        const c = keys.first(i), theirs = c?.provider === "ctrader" ? await Promise.race([ctrader(c).symbols().catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 6000))]) : null;
        return { id: i, ...SYMBOLS[i], connected: !!c, locked: !c && keys.list().some((x) => x.provider === i), ...(theirs?.length && { symbols: theirs.slice(0, 40), more: theirs.slice(40) }) };
      }))),
    ];
    case "GET bars": return history(q.get("source")!, q.get("symbol")!, q.get("tf") as Timeframe, Number(q.get("from")), Number(q.get("to")));
    case "POST translate": return translate((body as { text: string }).text);
    case "GET channels": return [];
    case "GET connections": return keys.list();
    case "POST connections": {
      const b = body as Record<string, string>, label = b.label?.trim().slice(0, 80);
      if (!label) throw new HttpError("Give the connection a name");
      let c: PhoneConnection;
      if (b.provider === "oanda") {
        if (!b.token?.trim() || !b.accountId?.trim()) throw new HttpError("Enter the account ID and the token");
        c = { id: crypto.randomUUID(), provider: "oanda", env: b.env === "live" ? "live" : "practice", label, token: b.token.trim(), accountId: b.accountId.trim() };
      } else if (b.provider === "ctrader") {
        // cTrader's own list decides whether an account is a demo.
        const a = (await hub.accounts(await hub.token(b.grantId))).find((x) => String(x.accountId) === b.accountId);
        if (!a) throw new HttpError("That cTrader account is not part of this sign-in");
        c = { id: crypto.randomUUID(), provider: "ctrader", env: a.env, label, accountId: b.accountId, grantId: b.grantId, login: a.login };
      } else if (native && (b.provider === "bybit" || b.provider === "binance" || b.provider === "alpaca")) {
        if (!b.keyId?.trim() || !b.secret?.trim()) throw new HttpError("Enter the API key and the secret");
        c = { id: crypto.randomUUID(), provider: b.provider, env: b.env === "live" ? "live" : "practice", label, keyId: b.keyId.trim(), secret: b.secret.trim() };
      } else throw new HttpError("This broker needs the Android app or your own server", 403);
      const broker = makeBroker(c), note = (await broker.checkKey?.())?.note ?? "", account = await broker.account();
      return { connection: await keys.add(c), account, note };
    }
    case "POST connections/test": return makeBroker(keys.get(id)).account();
    case "DELETE connections": {
      const used = busyOn(id);
      if (used) throw new HttpError(`${used.name} is trading through this connection. Stop it first`, 409);
      await keys.remove(id); if (leader) guards?.remove(`conn:${id}`); return ok;
    }
    case "GET account-trades": return keys.state() === "open" ? accountTrades(keys.list(), (i) => makeBroker(keys.get(i)), db.deployments) : [];
    case "POST account-trades": { const b = body as { connectionId: string; id: string }; await closeAccountTrade(makeBroker(keys.get(b.connectionId)), b.connectionId, b.id, db.deployments()); return ok; }
    case "GET ctrader": return { app: keys.state() === "open" && keys.app() ? { clientId: keys.app()!.clientId } : null, signIn: "" };
    case "POST ctrader": {
      const b = body as { clientId?: string; clientSecret?: string; refreshToken: string };
      if (id !== "tokens") break;
      if (b.clientId && b.clientSecret) { await keys.setApp({ clientId: b.clientId.trim(), clientSecret: b.clientSecret.trim() }); hub.reset(); }
      // Renewing at once proves the token works and gives a known end date.
      const grant = await hub.renew(b.refreshToken.trim()), grantId = crypto.randomUUID();
      await keys.saveGrant(grantId, grant);
      const accounts = await hub.accounts(grant.accessToken), known = await keys.moveTo(grantId, accounts.map((a) => String(a.accountId)));
      return { grantId, accounts: accounts.map((a) => ({ ...a, connected: known.has(String(a.accountId)) })) };
    }
    case "GET headlines": return headlines();
    case "GET guards": return (guards?.list() ?? db.guards().map(guardView));
    case "PUT guards": guarded().set(decodeURIComponent(id), body as GuardInput); return ok;
    case "POST guards/reset": guarded().get(decodeURIComponent(id))?.reset(); return ok;
    case "DELETE guards": guarded().remove(decodeURIComponent(id)); return ok;
    case "GET events": return db.events().slice(0, 100);
    case "POST events": write("events", db.events().map((e) => ({ ...e, read: true }))); return ok;

    case "GET strategies": {
      if (!id) return db.strategies();
      const s = read<StrategyRow | null>(`strategy:${id}`, null);
      if (!s) throw new HttpError("That strategy isn't in this browser", 404);
      return s;
    }
    case "PUT strategies": { const now = Date.now(), s = { ...(body as StrategyRow), id, createdAt: read<StrategyRow | null>(`strategy:${id}`, null)?.createdAt ?? now, updatedAt: now }; write(`strategy:${id}`, s); return s; }
    case "DELETE strategies": drop(`strategy:${id}`); drop(`versions:${id}`); return ok;
    case "GET strategies/versions": return read<VersionRow[]>(`versions:${id}`, []);
    case "POST strategies/versions": {
      const s = read<StrategyRow | null>(`strategy:${id}`, null), b = body as { note: string; script: string }, old = read<VersionRow[]>(`versions:${id}`, []);
      if (!s) throw new HttpError("That strategy isn't in this browser", 404);
      const v: VersionRow = { id: (old[0]?.id ?? 0) + 1, at: Date.now(), note: b.note.trim(), script: b.script, symbol: s.symbol, tf: s.tf, summary: s.script === b.script ? s.summary : null };
      write(`versions:${id}`, [v, ...old]); return v;
    }
    case "DELETE strategies/versions": write(`versions:${id}`, read<VersionRow[]>(`versions:${id}`, []).filter((v) => v.id !== Number(p[3]))); return ok;

    case "GET deployments": {
      if (!id) return list();
      const x = list().find((y) => y.deployment.id === id);
      if (!x) throw new HttpError("That deployment isn't in this browser", 404);
      return { ...x, trades: db.trades(id), events: db.events().filter((e) => e.deploymentId === id).slice(0, 50) };
    }
    case "GET deployments/bars": return runner(id).history();
    case "POST deployments": {
      if (id === "stop-all") {
        const failed: string[] = [], all = [...runners.values()];
        for (const r of all) await r.setStatus("paused");
        for (const r of all) try { await r.flatten(); await stop(r.d.id); } catch (e) { failed.push(`${r.d.name}: ${(e as Error).message}`); }
        return { failed };
      }
      if (!leader) throw new HttpError("Paper trading is running in another tab. Use that one, or close it", 409);
      if (id === "together") {
        const b = body as { markets: { symbol: string; costs: Costs; expected?: DeploymentRow["expected"] }[]; maxOpen: number }, group = { id: crypto.randomUUID(), maxOpen: b.maxOpen }, out: unknown[] = [];
        if (b.markets.length < 2) throw new HttpError("Pick at least two markets");
        try { for (const m of b.markets) out.push(await route("POST", "/deployments", { ...(body as object), ...m, group })); }
        catch (e) { for (const d of out as DeploymentRow[]) { await stop(d.id).catch(() => {}); drop(`deployment:${d.id}`); } guards?.tidy(); throw e; }
        return out;
      }
      const x = body as { guard?: GuardInput; group?: DeploymentRow["group"]; strategyId?: string; name: string; script: string; mode: string; source: string; symbol: string; tf: Timeframe; costs: Costs; connectionId: string | null; confirm?: string; riskPct: number; maxDailyLossR: number; startEquity: number; expected?: DeploymentRow["expected"] };
      if (x.mode !== "script") throw new HttpError("TradingView alerts need the server version", 403);
      const conn = x.connectionId ? keys.get(x.connectionId) : null;
      if (conn) {
        if (conn.provider !== x.source) throw new HttpError("Orders and prices must come from the same place. Pick data from the broker you are trading with");
        if (conn.env === "live" && !allowLive()) throw new HttpError("Real-money trading is switched off. Turn it on under Connections", 403);
        if (conn.env === "live" && x.confirm?.trim() !== x.name) throw new HttpError("Type the strategy name exactly to confirm real-money trading");
        const clash = db.deployments().find((d) => d.status !== "stopped" && d.connectionId === conn.id && d.symbol === x.symbol);
        if (clash) throw new HttpError(`${clash.name} already trades ${x.symbol} on this account. Two strategies on one symbol would close each other's trades`, 409);
      }
      const c = compile(x.script);
      if (!c.ok) throw new HttpError(`Line ${c.errors[0].line}: ${c.errors[0].message}`);
      if (conn?.provider === "alpaca" && c.strategy.ast.legs.length) throw new HttpError("Alpaca keeps the shares locked under the stop, so \"take\" and \"add\" lines can't run there safely. Remove them, or use another broker");
      const now = Date.now(), d: DeploymentRow = {
        group: x.group ?? null,
        id: crypto.randomUUID(), strategyId: x.strategyId ?? null, name: x.name, script: x.script, mode: "script", hookToken: null, source: x.source, symbol: x.symbol, tf: x.tf, costs: x.costs, connectionId: conn?.id ?? null, env: conn?.env ?? "paper",
        riskPct: x.riskPct, maxDailyLossR: x.maxDailyLossR, expected: x.expected ?? null, status: "running", startedAt: now, startEquity: x.startEquity, state: { pos: null, qty: 0, ref: null, pending: null, lastBar: 0, equity: x.startEquity, seq: 0 },
      };
      if (x.guard) guarded().set(guardKey(d), x.guard);
      db.saveDeployment(d); launch(d);
      notify.emit({ kind: "info", title: `${d.name} started`, body: `${d.symbol} ${d.tf}, ${d.env === "live" ? "real money" : d.env === "practice" ? "broker practice account" : "simulated paper fills"}${native ? "" : ", while the app is open on this screen"}.`, deploymentId: d.id, r: null });
      return d;
    }
    case "POST deployments/pause": await runner(id).setStatus("paused"); return ok;
    case "POST deployments/resume": await runner(id).setStatus("running"); return ok;
    case "POST deployments/close": await runner(id).flatten(); return ok;
    case "POST deployments/stop": await stop(id); return ok;
    case "PUT deployments/trades": {
      const b = body as { note: string; tags: string[] }, all = db.trades(id), t = all.find((y) => y.id === Number(p[3]));
      if (!t) throw new HttpError("That trade doesn't exist", 404);
      Object.assign(t, b); write(`trades:${id}`, all); return t;
    }
    case "DELETE deployments": if (runners.has(id)) throw new HttpError("Stop it before deleting it", 409); drop(`deployment:${id}`); drop(`trades:${id}`); guards?.tidy(); return ok;
  }
  throw new HttpError("That needs the server version", 404);
}

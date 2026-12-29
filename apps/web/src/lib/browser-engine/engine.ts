/**
 * The engine for the browser edition. It answers the same requests as apps/engine and runs the same
 * live Runner, but stores everything in this browser and only ever trades on paper. There is
 * deliberately no broker code here and nowhere to put a key.
 */
import { PUBLISHERS, headline, parseRss, mergeHeadlines, type Headline, type HeadlineList, BINANCE_MARKETS, BINANCE_NOTE, BITSTAMP_MARKETS, BITSTAMP_NOTE, DEMO_SYMBOLS, realTrades, compile, tfToMs, translate, type Bar, type BitstampRow, type Costs, type Timeframe } from "@tp/core";
import { groupView } from "@tp/engine/group";
import { Guards, guardKey, guardView, type GuardInput, type GuardRow } from "@tp/engine/guard";
import { Runner, type Snapshot } from "@tp/engine/runner";
import { barStore } from "../idb";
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
    return row;
  },
};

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
      try { r = await fetch(`https://fapi.binance.com/fapi/v1/klines?${q}`, { signal: AbortSignal.timeout(20_000) }); }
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
        try { r = await fetch(`https://www.bitstamp.net/api/v2/ohlc/${encodeURIComponent(symbol.toLowerCase())}/?${q}`, { signal: AbortSignal.timeout(20_000) }); if (r.ok || (r.status < 500 && r.status !== 429)) break; } catch { r = null; }
        if (go >= 4) break;
        await new Promise((ok) => setTimeout(ok, 500 * 2 ** go));
      }
      if (!r) throw new HttpError("Bitstamp can't be reached from this browser. Link your server to use it, or pick Binance", 502);
      if (!r.ok) throw new HttpError(r.status === 404 ? `Bitstamp has no market called ${symbol}` : `Bitstamp refused the request (${r.status})`, 502);
      const rows = realTrades(((await r.json()) as { data: { ohlc: BitstampRow[] } }).data.ohlc), a = new Float64Array(rows.length * 6);
      rows.forEach((b, i) => a.set([b.t, b.o, b.h, b.l, b.c, b.v], i * 6));
      parts[k] = a;
      if (settled) void barStore.put(key, a).catch(() => {});
    }
  }));
  const rows: number[] = [];
  parts.forEach((a, p) => { for (let i = 0; i < a.length; i += 6) if (a[i] >= from && a[i] < to) rows.push(p, i); });
  const n = rows.length / 2, out = new Float64Array(n * 6);
  for (let i = 0; i < n; i++) for (let c = 0; c < 6; c++) out[c * n + i] = parts[rows[i * 2]][rows[i * 2 + 1] + c];
  return out;
}
function columns(source: string, symbol: string, tf: Timeframe, from: number, to: number): Promise<Float64Array> {
  if (source === "demo") return demo(symbol, tf, from, Math.min(to, Date.now()));
  if (source === "binance") return binance(symbol.toUpperCase(), tf, from, to);
  if (source === "bitstamp") return bitstamp(symbol.toUpperCase(), tf, from, to);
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
const DAY = 86_400_000;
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
  const start = () => { leader = true; guards = new Guards(db, (kind, title, body) => void notify.emit({ kind, title, body, deploymentId: null, r: null }), () => Promise.reject(new HttpError("Broker accounts need the server version")), (id) => runners.get(id)?.exposure() ?? null); for (const d of db.deployments()) if (d.status !== "stopped") launch(d); };
  if (!navigator.locks) { start(); return; }
  void navigator.locks.request("trading-pro-engine", () => { start(); return new Promise<never>(() => {}); });
}
function launch(d: DeploymentRow): void {
  const c = compile(d.script);
  if (!c.ok) return;
  const r = new Runner(d, c.strategy, { db, notify, broker: null, group: groupView(db, d), guard: () => guards?.for(d) ?? null, bars: (from, to) => bars(d.source, d.symbol, d.tf, from, to), onSnapshot: (s) => listeners.forEach((l) => l.snapshot(s)) });
  runners.set(d.id, r);
  const ms = tfToMs(d.tf), every = d.source === "demo" ? 1000 : 5000;
  const loop = async () => { await r.tick(); if (runners.get(d.id) !== r) return; const now = Date.now(); setTimeout(() => void loop(), Math.min(every, (Math.floor(now / ms) + 1) * ms + 400 - now)); };
  void loop();
}
function runner(id: string): Runner {
  const r = runners.get(id);
  if (!r) throw new HttpError(leader ? "That deployment isn't running" : "Paper trading is running in another tab. Use that one, or close it", 409);
  return r;
}
async function stop(id: string) { await runner(id).setStatus("stopped"); runners.delete(id); }
const list = () => db.deployments().map((d) => ({ deployment: d, live: runners.get(d.id)?.snapshot() ?? null }));

// ---------- The same requests the server answers
export async function handle(method: string, url: string, body?: unknown): Promise<Response> {
  try { const x = await route(method, url, body); return x instanceof Float64Array ? new Response(x as Float64Array<ArrayBuffer>) : Response.json(x); }
  catch (e) { return Response.json({ error: (e as Error).message }, { status: e instanceof HttpError ? e.status : 400 }); }
}
async function route(method: string, url: string, body: unknown): Promise<unknown> {
  const [path, query] = url.split("?"), p = path.split("/").slice(1), q = new URLSearchParams(query), ok = { ok: true }, id = p[1];
  switch (`${method} ${p[0]}${p[2] ? `/${p[2]}` : ""}`) {
    case "GET status": return { ok: true, allowLive: false, ai: false, publicUrl: "" };
    case "GET sources": return [
      { id: "demo", label: "Simulated markets", needsKey: false, connected: true, note: "Random prices for learning the app. Results say nothing about real markets.", symbols: Object.entries(DEMO_SYMBOLS).map(([i, s]) => ({ id: i, label: s.label })) },
      { id: "bitstamp", label: "Bitstamp, 10+ years", needsKey: false, connected: true, note: BITSTAMP_NOTE, symbols: BITSTAMP_MARKETS },
      { id: "binance", label: "Binance futures", needsKey: false, connected: true, note: BINANCE_NOTE, symbols: BINANCE_MARKETS },
    ];
    case "GET bars": return history(q.get("source")!, q.get("symbol")!, q.get("tf") as Timeframe, Number(q.get("from")), Number(q.get("to")));
    case "POST translate": return translate((body as { text: string }).text);
    case "GET connections": case "GET channels": return [];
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
        for (const m of b.markets) out.push(await route("POST", "/deployments", { ...(body as object), ...m, group }));
        return out;
      }
      const x = body as { guard?: GuardInput; group?: DeploymentRow["group"]; strategyId?: string; name: string; script: string; mode: string; source: string; symbol: string; tf: Timeframe; costs: Costs; connectionId: string | null; riskPct: number; maxDailyLossR: number; startEquity: number; expected?: DeploymentRow["expected"] };
      if (x.connectionId || x.mode !== "script") throw new HttpError("Broker trading and alerts need the server version", 403);
      const c = compile(x.script);
      if (!c.ok) throw new HttpError(`Line ${c.errors[0].line}: ${c.errors[0].message}`);
      const now = Date.now(), d: DeploymentRow = {
        group: x.group ?? null,
        id: crypto.randomUUID(), strategyId: x.strategyId ?? null, name: x.name, script: x.script, mode: "script", hookToken: null, source: x.source, symbol: x.symbol, tf: x.tf, costs: x.costs, connectionId: null, env: "paper",
        riskPct: x.riskPct, maxDailyLossR: x.maxDailyLossR, expected: x.expected ?? null, status: "running", startedAt: now, startEquity: x.startEquity, state: { pos: null, qty: 0, ref: null, pending: null, lastBar: 0, equity: x.startEquity, seq: 0 },
      };
      if (x.guard) guarded().set(guardKey(d), x.guard);
      db.saveDeployment(d); launch(d);
      notify.emit({ kind: "info", title: `${d.name} started`, body: `${d.symbol} ${d.tf}, simulated paper fills while this page is open.`, deploymentId: d.id, r: null });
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

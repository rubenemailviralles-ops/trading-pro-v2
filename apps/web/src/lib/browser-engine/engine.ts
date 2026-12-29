/**
 * The engine for the browser edition. It answers the same requests as apps/engine and runs the same
 * live Runner, but stores everything in this browser and only ever trades on paper. There is
 * deliberately no broker code here and nowhere to put a key.
 */
import { DEMO_SYMBOLS, compile, tfToMs, translate, type Bar, type Costs, type Timeframe } from "@tp/core";
import { Runner, type Snapshot } from "@tp/engine/runner";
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
function columns(source: string, symbol: string, tf: Timeframe, from: number, to: number): Promise<Float64Array> {
  if (source === "demo") return demo(symbol, tf, from, Math.min(to, Date.now()));
  if (source === "binance") return binance(symbol.toUpperCase(), tf, from, to);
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

// ---------- Paper trading. One tab at a time runs it; when that tab closes, the next one takes over.
const runners = new Map<string, Runner>();
let leader = false, asked = false;
function lead(): void {
  if (asked) return;
  asked = true;
  const start = () => { leader = true; for (const d of db.deployments()) if (d.status !== "stopped") launch(d); };
  if (!navigator.locks) { start(); return; }
  void navigator.locks.request("trading-pro-engine", () => { start(); return new Promise<never>(() => {}); });
}
function launch(d: DeploymentRow): void {
  const c = compile(d.script);
  if (!c.ok) return;
  const r = new Runner(d, c.strategy, { db, notify, broker: null, bars: (from, to) => bars(d.source, d.symbol, d.tf, from, to), onSnapshot: (s) => listeners.forEach((l) => l.snapshot(s)) });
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
      { id: "binance", label: "Binance futures", needsKey: false, connected: true, note: "Real crypto prices, straight from Binance to this browser. Any USD-M perpetual symbol works.", symbols: ["BTCUSDT", "ETHUSDT", "SOLUSDT", "BNBUSDT", "XRPUSDT", "DOGEUSDT"].map((i) => ({ id: i, label: i.replace("USDT", " / USDT") })) },
    ];
    case "GET bars": return history(q.get("source")!, q.get("symbol")!, q.get("tf") as Timeframe, Number(q.get("from")), Number(q.get("to")));
    case "POST translate": return translate((body as { text: string }).text);
    case "GET connections": case "GET channels": return [];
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
      const x = body as { strategyId?: string; name: string; script: string; mode: string; source: string; symbol: string; tf: Timeframe; costs: Costs; connectionId: string | null; riskPct: number; maxDailyLossR: number; startEquity: number; expected?: DeploymentRow["expected"] };
      if (x.connectionId || x.mode !== "script") throw new HttpError("Broker trading and alerts need the server version", 403);
      const c = compile(x.script);
      if (!c.ok) throw new HttpError(`Line ${c.errors[0].line}: ${c.errors[0].message}`);
      const now = Date.now(), d: DeploymentRow = {
        id: crypto.randomUUID(), strategyId: x.strategyId ?? null, name: x.name, script: x.script, mode: "script", hookToken: null, source: x.source, symbol: x.symbol, tf: x.tf, costs: x.costs, connectionId: null, env: "paper",
        riskPct: x.riskPct, maxDailyLossR: x.maxDailyLossR, expected: x.expected ?? null, status: "running", startedAt: now, startEquity: x.startEquity, state: { pos: null, qty: 0, ref: null, pending: null, lastBar: 0, equity: x.startEquity, seq: 0 },
      };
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
    case "DELETE deployments": if (runners.has(id)) throw new HttpError("Stop it before deleting it", 409); drop(`deployment:${id}`); drop(`trades:${id}`); return ok;
  }
  throw new HttpError("That needs the server version", 404);
}

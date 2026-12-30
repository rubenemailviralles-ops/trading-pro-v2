import type { Bar, BarSeries, Sizing, HeadlineList, Costs, DrawnTrade, Shape, ExitReason, Side, Timeframe, Trade, Translation } from "@tp/core";
import { saveLink, serverLink } from "./link";
import { STATIC } from "./links";

export class ApiError extends Error { constructor(message: string, readonly status: number) { super(message); } }

async function raw(method: string, path: string, body?: unknown, signal?: AbortSignal): Promise<Response> {
  const link = serverLink();
  if (STATIC && !link) {
    const { handle } = await import("./browser-engine/engine");
    const r = await handle(method, path, body);
    signal?.throwIfAborted();
    if (!r.ok) throw new ApiError(((await r.json()) as { error: string }).error, r.status);
    return r;
  }
  if (link && !link.token) throw new ApiError("Sign in to your server again under Connections", 401);
  let r: Response;
  try { r = await fetch(`${link?.url ?? ""}/api/engine${path}`, { method, headers: { ...(body ? { "content-type": "application/json" } : {}), ...(link && { authorization: `Bearer ${link.token}` }) }, body: body ? JSON.stringify(body) : undefined, signal }); }
  catch (e) { if ((e as Error).name === "AbortError") throw e; throw new ApiError(link ? "Your server can't be reached. Check that it is running" : "The app server can't be reached. Check that it is running", 0); }
  if (r.status === 401 && link) { saveLink({ url: link.url, token: null }); throw new ApiError("Sign in to your server again under Connections", 401); }
  if (r.status === 401 && typeof location !== "undefined") location.assign("/login");
  if (!r.ok) throw new ApiError(((await r.json().catch(() => null)) as { error?: string } | null)?.error ?? `Request failed (${r.status})`, r.status);
  return r;
}
const json = async <T,>(method: string, path: string, body?: unknown): Promise<T> => (await raw(method, path, body)).json() as Promise<T>;

/** One run of "test it on N trades", kept with its strategy. */
export interface SavedTest { id: string; at: number; asked: number; trades: number; source: string; markets: string[]; tf: Timeframe; riskPct: number; costs: Costs; balance: number; end: number; fees: number; winRate: number; profitFactor: number | null; totalR: number; avgR: number; stdR: number; tradesPerWeek: number; maxDrawdownPct: number; from: number; to: number; curve: number[]; script: string }
export interface Strategy {
  id: string; name: string; description: string; script: string; source: string; symbol: string; tf: Timeframe; costs: Costs;
  summary: { trades: number; totalR: number; winRate: number; profitFactor: number | null; maxDrawdownR: number; from: number; to: number; curve: number[] } | null;
  drawings?: DrawnTrade[];
  shapes?: Shape[];
  basket?: { symbols: string[]; maxOpen: number } | null;
  tests?: SavedTest[];
  createdAt: number; updatedAt: number;
}
export interface Version { id: number; at: number; note: string; script: string; symbol: string; tf: string; summary: Strategy["summary"] }
export interface Expected { trades: number; avgR: number; stdR: number; winRate: number; tradesPerWeek: number }
export interface Source { id: string; label: string; needsKey: boolean; note: string; connected: boolean; /** Connected on this device, but waiting for the PIN. */ locked?: boolean; symbols: { id: string; label: string }[]; /** Further markets, found by typing. */ more?: { id: string; label: string }[] }
export const PROVIDER = { oanda: "OANDA", alpaca: "Alpaca", binance: "Binance futures", bybit: "Bybit", ctrader: "cTrader" } as const;
export interface CtraderAccount { accountId: number; env: "practice" | "live"; login: string; broker: string; connected: boolean }
export interface Connection { id: string; provider: "oanda" | "alpaca" | "binance" | "bybit" | "ctrader"; env: "practice" | "live"; label: string; hint: string }
export interface Channel { id: string; type: "webhook" | "telegram" | "email"; label: string; kinds: string[] }
export interface LivePosition { side: Side; entry: number; entryTime: number; stop: number; stopKind: string; initialStop: number; target: number | null; qty: number; risk: number; r: number; mfeR: number; maeR: number; pnl: number; calc?: Sizing; legs?: { kind: "take" | "add"; part: number; price: number; done: boolean }[] }
export interface Snapshot { id: string; price: number | null; priceAt: number; position: LivePosition | null; todayR: number; tradesToday: number; equity: number; health: "ok" | "waiting" | "retrying"; message: string; nextBarAt: number }
export interface Deployment {
  id: string; strategyId: string | null; name: string; script: string; mode: "script" | "webhook"; hookToken: string | null; source: string; symbol: string; tf: Timeframe; costs: Costs;
  connectionId: string | null; env: "paper" | "practice" | "live"; riskPct: number; maxDailyLossR: number; status: "running" | "paused" | "stopped"; startedAt: number; startEquity: number;
  expected: Expected | null; group?: { id: string; maxOpen: number } | null; state: { equity: number };
}
export interface GuardConfig { size: number; dailyPct: number; maxPct: number; drawdown: "static" | "trailing"; tz: string; stopAt: number }
export interface GuardInput { label: string; config: GuardConfig; dayStart?: number }
export interface GuardView { key: string; label: string; config: GuardConfig; state: { day: string; dayStart: number; high: number; equity: number; at: number; locked: "day" | "total" | null } | null; dayStop: number; dayLimit: number; totalStop: number; totalLimit: number }
export interface AccountTrades { connectionId: string; label: string; env: "practice" | "live"; error: string | null; trades: { id: string; symbol: string; side: Side; units: number; price: number; stop: number | null; target: number | null; pnl: number; label: string; deploymentId: string | null; by: string | null }[] }
export interface LiveTrade extends Trade { deploymentId: string; qty: number; pnl: number; calc?: Sizing; reason: ExitReason; note?: string; tags?: string[] }
export interface AppEvent { id: number; at: number; kind: "opened" | "closed" | "stop" | "warning" | "error" | "info"; title: string; body: string; deploymentId: string | null; r: number | null; read: boolean }
export interface LiveItem { deployment: Deployment; live: Snapshot | null }
export interface Status { ok: true; allowLive: boolean; ai: boolean; publicUrl: string; /** Only in the app without a server: are the broker keys on this device unlocked? */ keys?: "none" | "locked" | "open" }

export const api = {
  status: () => json<Status>("GET", "/status"),
  sources: () => json<Source[]>("GET", "/sources"),
  strategies: () => json<Strategy[]>("GET", "/strategies"),
  strategy: (id: string) => json<Strategy>("GET", `/strategies/${id}`),
  saveStrategy: (s: Omit<Strategy, "createdAt" | "updatedAt">) => json<Strategy>("PUT", `/strategies/${s.id}`, s),
  deleteStrategy: (id: string) => json("DELETE", `/strategies/${id}`),
  versions: (id: string) => json<Version[]>("GET", `/strategies/${id}/versions`),
  saveVersion: (id: string, note: string, script: string) => json<Version>("POST", `/strategies/${id}/versions`, { note, script }),
  deleteVersion: (id: string, v: number) => json("DELETE", `/strategies/${id}/versions/${v}`),
  annotate: (id: string, seq: number, note: string, tags: string[]) => json<LiveTrade>("PUT", `/deployments/${id}/trades/${seq}`, { note, tags }),
  translate: (text: string, photos: string[] = [], seen: string[] = []) => json<Translation>("POST", "/translate", { text, photos, seen }),
  async bars(source: string, symbol: string, tf: Timeframe, from: number, to: number, signal?: AbortSignal): Promise<BarSeries> {
    const a = new Float64Array(await (await raw("GET", `/bars?${new URLSearchParams({ source, symbol, tf, from: String(from), to: String(to) })}`, undefined, signal)).arrayBuffer());
    const n = a.length / 6, col = (k: number) => a.slice(k * n, (k + 1) * n);
    const t = col(0);
    // Repeated or shuffled bars would quietly give wrong results, so they stop here.
    for (let i = 1; i < n; i++) if (!(t[i] > t[i - 1])) throw new ApiError(`The prices for ${symbol} arrived out of order. Try again, or use another source`, 502);
    return { symbol, tf, length: n, t, o: col(1), h: col(2), l: col(3), c: col(4), v: col(5) };
  },
  connections: () => json<Connection[]>("GET", "/connections"),
  addConnection: (x: Record<string, string>) => json<{ connection: Connection; account: { equity: number; currency: string }; note?: string }>("POST", "/connections", x),
  unlock: (pin: string) => json("POST", "/keys", { pin }),
  lock: () => json("POST", "/keys/lock"),
  wipeKeys: () => json("DELETE", "/keys"),
  setLive: (on: boolean, confirm?: string) => json("PUT", "/live-trading", { on, confirm }),
  ctraderTokens: (x: { clientId: string; clientSecret: string; refreshToken: string }) => json<{ grantId: string; accounts: CtraderAccount[] }>("POST", "/ctrader/tokens", x),
  ctrader: () => json<{ app: { clientId: string } | null; signIn: string }>("GET", "/ctrader"),
  saveCtraderApp: (clientId: string, clientSecret: string) => json("PUT", "/ctrader", { clientId, clientSecret }),
  ctraderSignIn: (code: string, redirect: string) => json<{ grantId: string; accounts: CtraderAccount[] }>("POST", "/ctrader/sign-in", { code, redirect }),
  testConnection: (id: string) => json<{ equity: number; currency: string }>("POST", `/connections/${id}/test`),
  deleteConnection: (id: string) => json("DELETE", `/connections/${id}`),
  accountTrades: () => json<AccountTrades[]>("GET", "/account-trades"),
  closeAccountTrade: (connectionId: string, id: string) => json("POST", "/account-trades/close", { connectionId, id }),
  headlines: () => json<HeadlineList>("GET", "/headlines"),
  guards: () => json<GuardView[]>("GET", "/guards"),
  setGuard: (key: string, x: GuardInput) => json("PUT", `/guards/${encodeURIComponent(key)}`, x),
  resetGuard: (key: string) => json("POST", `/guards/${encodeURIComponent(key)}/reset`),
  removeGuard: (key: string) => json("DELETE", `/guards/${encodeURIComponent(key)}`),
  channels: () => json<Channel[]>("GET", "/channels"),
  addChannel: (x: object) => json<Channel>("POST", "/channels", x),
  testChannel: (id: string) => json("POST", `/channels/${id}/test`),
  deleteChannel: (id: string) => json("DELETE", `/channels/${id}`),
  deployments: () => json<LiveItem[]>("GET", "/deployments"),
  deployment: (id: string) => json<LiveItem & { trades: LiveTrade[]; events: AppEvent[] }>("GET", `/deployments/${id}`),
  deploymentBars: (id: string) => json<{ closed: Bar[]; forming: Bar | null }>("GET", `/deployments/${id}/bars`),
  deploy: (x: object) => json<Deployment>("POST", "/deployments", x),
  deployTogether: (x: object) => json<Deployment[]>("POST", "/deployments/together", x),
  act: (id: string, action: "pause" | "resume" | "close" | "stop") => json("POST", `/deployments/${id}/${action}`),
  stopAll: () => json<{ failed: string[] }>("POST", "/deployments/stop-all"),
  deleteDeployment: (id: string) => json("DELETE", `/deployments/${id}`),
  events: () => json<AppEvent[]>("GET", "/events"),
  readEvents: () => json("POST", "/events/read"),
};

interface StreamHandlers { open(): void; error(): void; snapshot(s: Snapshot): void; event(e: AppEvent): void }
/** Live updates: server-sent events from the engine, or direct callbacks in the browser edition. */
export function openStream(h: StreamHandlers): () => void {
  const link = serverLink();
  if (link) return streamFrom(h);
  if (STATIC) {
    let off = () => {}, closed = false;
    void import("./browser-engine/engine").then((m) => { if (!closed) { off = m.subscribe(h); h.open(); } });
    return () => { closed = true; off(); };
  }
  const es = new EventSource("/api/engine/stream");
  es.onopen = h.open; es.onerror = h.error;
  es.addEventListener("snapshot", (e) => h.snapshot(JSON.parse((e as MessageEvent<string>).data) as Snapshot));
  es.addEventListener("event", (e) => h.event(JSON.parse((e as MessageEvent<string>).data) as AppEvent));
  return () => es.close();
}
/** EventSource can't send a sign-in token, so a linked app reads the same stream with fetch and reconnects by itself. */
function streamFrom(h: StreamHandlers): () => void {
  const ctl = new AbortController();
  void (async () => {
    while (!ctl.signal.aborted) {
      try {
        const reader = (await raw("GET", "/stream", undefined, ctl.signal)).body!.pipeThrough(new TextDecoderStream()).getReader();
        h.open();
        for (let buf = ""; ; ) {
          // The server pings every 15 seconds, so a longer silence means the connection is dead.
          const { done, value } = await Promise.race([reader.read(), new Promise<never>((_, no) => setTimeout(() => no(new Error("silent")), 40_000))]);
          if (done) break;
          buf += value;
          for (let i = buf.indexOf("\n\n"); i >= 0; i = buf.indexOf("\n\n")) {
            const lines = buf.slice(0, i).split("\n"), kind = lines.find((l) => l.startsWith("event:"))?.slice(6).trim(), data = lines.filter((l) => l.startsWith("data:")).map((l) => l.slice(5).trim()).join("");
            buf = buf.slice(i + 2);
            if (kind === "snapshot") h.snapshot(JSON.parse(data) as Snapshot); else if (kind === "event") h.event(JSON.parse(data) as AppEvent);
          }
        }
      } catch (e) { if (e instanceof ApiError && e.status === 401) { h.error(); return; } }
      if (ctl.signal.aborted) return;
      h.error(); await new Promise((r) => setTimeout(r, 3000));
    }
  })();
  return () => ctl.abort();
}

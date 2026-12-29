/**
 * The line to cTrader's Open API: JSON messages over a WebSocket, as described at help.ctrader.com/open-api.
 * One connection per environment is shared by every account on it. Demo and live are separate servers, so an
 * order for a practice account has no route to a real one.
 */
import { CtraderAccount } from "./ctrader";
import { AppError, UncertainError, request, sleep, type Fetch } from "../http";

export const T = {
  HEARTBEAT: 51, COMMON_ERROR: 50, APP_AUTH: 2100, ACCOUNT_AUTH: 2102, NEW_ORDER: 2106, AMEND_SLTP: 2110, CLOSE: 2111, ASSETS: 2112, SYMBOLS: 2114, SYMBOL_BY_ID: 2116, CONVERSION: 2118,
  TRADER: 2121, RECONCILE: 2124, EXECUTION: 2126, SUBSCRIBE_SPOTS: 2127, SPOT: 2131, ORDER_ERROR: 2132, DEALS: 2133, TRENDBARS: 2137, ERROR: 2142, TOKENS_GONE: 2147, CLIENT_GONE: 2148, ACCOUNTS: 2149, ACCOUNT_GONE: 2164, REFRESH: 2173, DEALS_OF: 2179, PNL: 2187,
} as const;
export type Payload = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
export type CtraderEnv = "practice" | "live";
export interface CtraderApp { clientId: string; clientSecret: string }
export interface CtraderGrant { accessToken: string; refreshToken: string; expiresAt: number }
/** Where the app's own id, secret and tokens live. Kept behind an interface so this file never sees the vault. */
export interface CtraderKeys { app(): CtraderApp; grant(id: string): CtraderGrant; saveGrant(id: string, g: CtraderGrant): void | Promise<void> }
export interface CtraderUrls { demo: string; live: string; token: string }
export interface Quote { bid: number; ask: number; at: number }

const SCALE = 100_000, DAY = 86_400_000;
const HELP: Record<string, string> = {
  CH_CLIENT_AUTH_FAILURE: "cTrader does not accept the application's client ID and secret, or has not activated the application yet",
  CH_OA_CLIENT_NOT_FOUND: "cTrader does not know that client ID", CH_ACCESS_TOKEN_INVALID: "cTrader ended the sign-in. Sign in to cTrader again under Connections", OA_AUTH_TOKEN_EXPIRED: "The cTrader sign-in has expired. Sign in again under Connections",
  TRADING_NOT_ALLOWED: "This cTrader account is read-only", NOT_ENOUGH_MONEY: "Not enough free margin for this trade", TRADING_DISABLED: "Trading in this market is switched off right now", MARKET_CLOSED: "The market is closed", SERVER_IS_UNDER_MAINTENANCE: "cTrader is under maintenance",
};
/** Codes that mean "ask again", as opposed to "no". */
const BUSY = ["REQUEST_FREQUENCY_EXCEEDED", "BLOCKED_PAYLOAD_TYPE"];
const failure = (p: Payload) => { const code = String(p.errorCode ?? "UNKNOWN"); return Object.assign(new AppError(`cTrader: ${HELP[code] ?? p.description ?? code.toLowerCase().replaceAll("_", " ")}`, 502), { code, retryAfter: Number(p.retryAfter) || 0 }); };
export const codeOf = (e: unknown) => (e as { code?: string }).code ?? "";

/** At most `n` a second. cTrader allows 50 requests a second, and 5 for history. */
class Pace {
  private next = 0;
  constructor(private n: number) {}
  async wait() { const now = Date.now(), at = Math.max(now, this.next); this.next = at + 1000 / this.n; if (at > now) await sleep(at - now); }
}

interface Waiter { /** Set for orders: the account whose events may answer this. */ account: number | null; done: (type: number, p: Payload) => boolean; fail: (e: Error) => void }
class Line {
  private ws: WebSocket | null = null;
  private opening: Promise<void> | null = null;
  private beat: ReturnType<typeof setInterval> | null = null;
  private waiting = new Map<string, Waiter>();
  private accounts = new Map<number, Promise<void>>();
  private fast = new Pace(40);
  private slow = new Pace(4);
  readonly quotes = new Map<string, Quote>();
  private subscribed = new Map<string, Promise<void>>();
  onSpot: ((account: number, symbolId: number, q: Quote) => void)[] = [];
  constructor(private url: string, private keys: CtraderKeys) {}

  private connect(): Promise<void> {
    if (this.ws?.readyState === WebSocket.OPEN && !this.opening) return Promise.resolve();
    return (this.opening ??= (async () => {
      const ws = new WebSocket(this.url);
      this.ws = ws;
      await new Promise<void>((ok, no) => {
        const t = setTimeout(() => { no(new UncertainError("cTrader could not be reached (timed out)")); ws.close(); }, 15_000);
        ws.onopen = () => { clearTimeout(t); ok(); };
        ws.onerror = ws.onclose = () => { clearTimeout(t); no(new UncertainError("cTrader could not be reached (connection failed)")); };
      });
      ws.onerror = null;
      ws.onclose = () => this.lost(ws);
      ws.onmessage = (e) => this.receive(String(e.data));
      this.beat = setInterval(() => { if (ws.readyState === WebSocket.OPEN) ws.send(JSON.stringify({ payloadType: T.HEARTBEAT, payload: {} })); }, 9000);
      (this.beat as { unref?: () => void }).unref?.();
      const { clientId, clientSecret } = this.keys.app();
      await this.exchange(T.APP_AUTH, { clientId, clientSecret });
    })().catch((e: unknown) => { this.ws?.close(); this.ws = null; throw e; }).finally(() => { this.opening = null; }));
  }
  private lost(ws: WebSocket) {
    if (this.ws !== ws) return;
    if (this.beat) clearInterval(this.beat);
    this.ws = null; this.accounts.clear(); this.subscribed.clear(); this.quotes.clear();
    const all = [...this.waiting.values()]; this.waiting.clear();
    for (const w of all) w.fail(new UncertainError("cTrader closed the connection before answering"));
  }
  private receive(text: string) {
    let m: { clientMsgId?: string; payloadType: number; payload?: Payload };
    try { m = JSON.parse(text) as typeof m; } catch { return; }
    const p = m.payload ?? {}, type = Number(m.payloadType);
    if (type === T.SPOT) {
      const k = `${p.ctidTraderAccountId}:${p.symbolId}`, old = this.quotes.get(k), q = { bid: p.bid ? Number(p.bid) / SCALE : (old?.bid ?? 0), ask: p.ask ? Number(p.ask) / SCALE : (old?.ask ?? 0), at: Date.now() };
      this.quotes.set(k, q);
      for (const f of this.onSpot) f(Number(p.ctidTraderAccountId), Number(p.symbolId), q);
      return;
    }
    if (type === T.TOKENS_GONE) for (const id of p.ctidTraderAccountIds ?? []) this.forget(Number(id));
    if (type === T.ACCOUNT_GONE) this.forget(Number(p.ctidTraderAccountId));
    if (type === T.CLIENT_GONE) { this.ws?.close(); return; }
    // Some order results arrive as events without the request's id, so those are offered to every waiter.
    const mine = m.clientMsgId ? this.waiting.get(m.clientMsgId) : undefined;
    const orders = mine ? [] : [...this.waiting].filter(([, w]) => w.account === Number(p.ctidTraderAccountId));
    // An unlabelled refusal is only believed when one order is waiting. Otherwise each is looked up after its time runs out.
    const to = mine ? [[m.clientMsgId!, mine] as const] : type === T.EXECUTION || (type === T.ORDER_ERROR && orders.length === 1) ? orders : [];
    for (const [id, w] of to) if (w.done(type, p)) this.waiting.delete(id);
  }
  private forget(account: number) { this.accounts.delete(account); for (const k of this.subscribed.keys()) if (k.startsWith(`${account}:`)) { this.subscribed.delete(k); this.quotes.delete(k); } }

  /** Sends one message and waits for the reply, or for the event `until` accepts. */
  private exchange(type: number, payload: Payload, until?: (type: number, p: Payload) => boolean, ms = 15_000): Promise<Payload> {
    const id = globalThis.crypto.randomUUID(), ws = this.ws;
    return new Promise<Payload>((ok, no) => {
      if (ws?.readyState !== WebSocket.OPEN) { no(new UncertainError("cTrader is not connected")); return; }
      const timer = setTimeout(() => {
        this.waiting.delete(id); no(new UncertainError("cTrader did not answer in time"));
        // After a phone has slept, a dead connection can still look open. Start a new one.
        if (this.ws === ws) { ws.close(); this.lost(ws); }
      }, ms);
      this.waiting.set(id, {
        account: until ? Number(payload.ctidTraderAccountId) : null,
        fail: (e) => { clearTimeout(timer); no(e); },
        done: (t, p) => {
          const err = t === T.ERROR || t === T.COMMON_ERROR || t === T.ORDER_ERROR;
          if (until ? !until(t, p) && !err : !err && t !== type + 1) return false;
          clearTimeout(timer);
          if (err) no(failure(p)); else ok(p);
          return true;
        },
      });
      ws.send(JSON.stringify({ clientMsgId: id, payloadType: type, payload }));
    });
  }
  /** Without an account: listing accounts and refreshing a sign-in. */
  async plain(type: number, payload: Payload): Promise<Payload> { await this.connect(); await this.fast.wait(); return this.exchange(type, payload); }
  async call(account: number, token: () => Promise<string>, type: number, payload: Payload, o: { until?: (type: number, p: Payload) => boolean; history?: boolean } = {}): Promise<Payload> {
    for (let go = 0; ; go++) {
      await this.connect();
      let a = this.accounts.get(account);
      if (!a) {
        a = token().then((accessToken) => this.exchange(T.ACCOUNT_AUTH, { ctidTraderAccountId: account, accessToken })).then(() => {}, (e: unknown) => { if (codeOf(e) !== "ALREADY_LOGGED_IN") { this.accounts.delete(account); throw e; } });
        this.accounts.set(account, a);
      }
      await a;
      await (o.history ? this.slow : this.fast).wait();
      try { return await this.exchange(type, { ctidTraderAccountId: account, ...payload }, o.until); }
      catch (e) {
        // A refused request was never carried out, so sending it again is safe.
        const code = codeOf(e);
        if (go < 5 && BUSY.includes(code)) { await sleep(Math.min(30_000, Math.max(1000 * (go + 1), ((e as { retryAfter?: number }).retryAfter ?? 0) * 1000))); continue; }
        if (go < 1 && (code === "ACCOUNT_NOT_AUTHORIZED" || code === "CH_CLIENT_NOT_AUTHENTICATED")) { this.forget(account); if (code === "CH_CLIENT_NOT_AUTHENTICATED") { this.ws?.close(); if (this.ws) this.lost(this.ws); } continue; }
        throw e;
      }
    }
  }
  async quote(account: number, token: () => Promise<string>, symbolId: number): Promise<Quote> {
    const k = `${account}:${symbolId}`;
    if (!this.subscribed.has(k) || this.ws?.readyState !== WebSocket.OPEN) {
      const p = this.call(account, token, T.SUBSCRIBE_SPOTS, { symbolId: [symbolId] }).then(() => {}, (e: unknown) => { if (codeOf(e) !== "ALREADY_SUBSCRIBED") { this.subscribed.delete(k); throw e; } });
      this.subscribed.set(k, p); await p; this.subscribed.set(k, p);
    } else await this.subscribed.get(k);
    for (let i = 0; i < 100; i++) { const q = this.quotes.get(k); if (q && q.bid > 0 && q.ask > 0) return q; await sleep(50); }
    throw new AppError("cTrader sent no price for this market. It may be closed", 502);
  }
  close() { if (this.beat) clearInterval(this.beat); const ws = this.ws; this.ws = null; ws?.close(); }
}

export interface CtraderAccountInfo { accountId: number; env: CtraderEnv; login: string; broker: string }
export class CtraderHub {
  private open = new Map<string, CtraderAccount>();
  private lines = new Map<CtraderEnv, Line>();
  private renewing = new Map<string, Promise<CtraderGrant>>();
  constructor(private keys: CtraderKeys, private urls: CtraderUrls, private f: Fetch = fetch) {}
  line(env: CtraderEnv): Line {
    let l = this.lines.get(env);
    if (!l) this.lines.set(env, (l = new Line(env === "live" ? this.urls.live : this.urls.demo, this.keys)));
    return l;
  }
  /** One object per account, so prices, market details and the connection are shared by everything that trades it. */
  account(c: { env: CtraderEnv; accountId: number; grantId: string }): CtraderAccount {
    const k = `${c.env}:${c.accountId}:${c.grantId}`;
    let a = this.open.get(k);
    if (!a) this.open.set(k, (a = new CtraderAccount(this, c)));
    return a;
  }
  /** A sign-in lasts about 30 days. It is renewed five days early, and the new one is stored before it is used. */
  async token(grantId: string): Promise<string> {
    const g = this.keys.grant(grantId);
    if (g.expiresAt - Date.now() > 5 * DAY) return g.accessToken;
    let r = this.renewing.get(grantId);
    if (!r) {
      r = this.renew(g.refreshToken).then(async (next) => { await this.keys.saveGrant(grantId, next); return next; }).finally(() => this.renewing.delete(grantId));
      this.renewing.set(grantId, r);
    }
    try { return (await r).accessToken; }
    catch (e) { if (g.expiresAt > Date.now() && e instanceof UncertainError) return g.accessToken; throw e; }
  }
  /** Trades a refresh token for a new pair. The old pair stops working. */
  async renew(refreshToken: string): Promise<CtraderGrant> {
    const p = await this.line("practice").plain(T.REFRESH, { refreshToken });
    return { accessToken: String(p.accessToken), refreshToken: String(p.refreshToken), expiresAt: Date.now() + Number(p.expiresIn) * 1000 };
  }
  /** Swaps the one-minute code from cTrader's sign-in page for tokens. */
  async exchange(code: string, redirect: string): Promise<CtraderGrant> {
    const { clientId, clientSecret } = this.keys.app();
    const q = new URLSearchParams({ grant_type: "authorization_code", code, redirect_uri: redirect, client_id: clientId, client_secret: clientSecret });
    const r = await request<{ accessToken?: string; refreshToken?: string; expiresIn?: number; errorCode?: string | null; description?: string | null }>("cTrader", `${this.urls.token}?${q}`, { headers: { Accept: "application/json" } }, this.f);
    if (r.errorCode || !r.accessToken || !r.refreshToken) throw new AppError(`cTrader refused the sign-in: ${r.description ?? r.errorCode ?? "no token was sent"}`, 502);
    return { accessToken: r.accessToken, refreshToken: r.refreshToken, expiresAt: Date.now() + Number(r.expiresIn ?? 2_628_000) * 1000 };
  }
  async accounts(accessToken: string): Promise<CtraderAccountInfo[]> {
    const r = await this.line("practice").plain(T.ACCOUNTS, { accessToken });
    return ((r.ctidTraderAccount ?? []) as Payload[]).map((a) => ({ accountId: Number(a.ctidTraderAccountId), env: a.isLive ? "live" as const : "practice" as const, login: String(a.traderLogin ?? a.ctidTraderAccountId), broker: String(a.brokerTitleShort ?? "cTrader") }));
  }
  /** New application keys need new connections. */
  reset() { for (const l of this.lines.values()) l.close(); this.lines.clear(); this.open.clear(); }
}

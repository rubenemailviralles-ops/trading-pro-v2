/**
 * Enough of cTrader's Open API to trade against, following the published message definitions. It is strict where
 * the real one is documented to be: sign-in order, rate limits, period limits, and no absolute stop on a market order.
 */
import { createServer } from "node:http";
import { pathToFileURL } from "node:url";
import { WebSocketServer, type WebSocket } from "ws";
import { DEMO_SYMBOLS, DemoMarket, type Timeframe } from "@tp/core";

type P = Record<string, any>; // eslint-disable-line @typescript-eslint/no-explicit-any
interface Pos { id: number; symbolId: number; side: 1 | 2; volume: number; price: number; stopLoss?: number; takeProfit?: number; label: string }
export const APP = { clientId: "fake-client-id", clientSecret: "fake-client-secret" };
const SYMBOLS = [{ id: 1, name: "EURUSD", description: "Euro vs US Dollar", base: 10, quote: 11, digits: 5 }, { id: 2, name: "USDJPY", description: "US Dollar vs Yen", base: 11, quote: 12, digits: 3 }, { id: 3, name: "US 500/cash", description: "US index", base: 13, quote: 11, digits: 1 }, { id: 4, name: "BTCUSD", description: "Bitcoin", base: 14, quote: 11, digits: 2 }];

export class FakeCtrader {
  accounts = [{ ctidTraderAccountId: 501, isLive: false, traderLogin: 9001, brokerTitleShort: "FakeBroker" }, { ctidTraderAccountId: 502, isLive: true, traderLogin: 9002, brokerTitleShort: "FakeBroker" }];
  balance = 50_000; netted = false; positions: Pos[] = []; deals: P[] = []; orders: P[] = []; tokens = new Set<string>(); refreshes = new Set<string>(); log: number[] = [];
  /** Test switches. */
  dropAfter: number | null = null; refuse: Record<number, string> = {}; partial = false; stringEnums = false;
  price: Record<number, number> = { 1: 1.1, 2: 150, 3: 5000.5, 4: 60_000 }; spread: Record<number, number> = { 1: 0.0001, 2: 0.01, 3: 0.5, 4: 10 };
  bars: ((symbolId: number, period: number, from: number, to: number) => { t: number; o: number; h: number; l: number; c: number; v: number }[]) | null = null;
  private n = 1000; private history: number[] = []; private subs = new Map<WebSocket, Set<number>>(); private server = createServer((q, r) => this.http(q.url ?? "/", r)); private wss = new WebSocketServer({ server: this.server });
  port = 0;
  async start(port = 0): Promise<this> {
    this.wss.on("connection", (ws) => this.serve(ws));
    await new Promise<void>((ok) => this.server.listen(port, "127.0.0.1", ok));
    this.port = (this.server.address() as { port: number }).port;
    return this;
  }
  stop() { for (const c of this.wss.clients) c.terminate(); this.server.close(); }
  cut() { for (const c of this.wss.clients) c.terminate(); }
  urls() { const h = `127.0.0.1:${this.port}`; return { demo: `ws://${h}/demo`, live: `ws://${h}/live`, token: `http://${h}/apps/token` }; }
  private grant() { const k = ++this.n, a = `access-${k}`, r = `refresh-${k}`; this.tokens.add(a); this.refreshes.add(r); return { accessToken: a, refreshToken: r, expiresIn: 2_628_000, tokenType: "bearer", errorCode: null, description: null }; }
  private http(url: string, res: import("node:http").ServerResponse) {
    const u = new URL(url, "http://x"), q = Object.fromEntries(u.searchParams), send = (b: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
    if (u.pathname === "/health") return send({});
    // A trade the cTrader robot opened by itself.
    if (u.pathname === "/robot-trade") { this.positions.push({ id: ++this.n, symbolId: 1, side: 1, volume: 1_000_000, price: 1.1, stopLoss: 1.09, label: "Trading Pro" }); return send({}); }
    if (u.pathname === "/state") return send({ positions: this.positions, orders: this.orders, deals: this.deals });
    // Stands in for the person pressing "Allow access" on cTrader's own page.
    if (u.pathname === "/signin") { res.writeHead(302, { location: `${q.redirect_uri}?code=one-minute-code` }); res.end(); return; }
    if (u.pathname === "/apps/token") return send(q.client_id !== APP.clientId || q.client_secret !== APP.clientSecret ? { errorCode: "ACCESS_DENIED", description: "Wrong client" } : q.code !== "one-minute-code" ? { errorCode: "INVALID_REQUEST", description: "Code expired" } : this.grant());
    res.writeHead(404); res.end();
  }
  quote(id: number) { return { bid: this.price[id], ask: this.price[id] + this.spread[id] }; }
  private spot(ws: WebSocket, id: number) { const { bid, ask } = this.quote(id); ws.send(JSON.stringify({ payloadType: 2131, payload: { ctidTraderAccountId: 501, symbolId: id, bid: Math.round(bid * 1e5), ask: Math.round(ask * 1e5) } })); }
  /** Moves the price, tells subscribers, and lets resting stops and targets fill. */
  move(id: number, bid: number) {
    this.price[id] = bid;
    for (const [ws, s] of this.subs) if (s.has(id) && ws.readyState === ws.OPEN) this.spot(ws, id);
    const { ask } = this.quote(id);
    for (const p of [...this.positions].filter((x) => x.symbolId === id)) {
      const px = p.side === 1 ? bid : ask, d = p.side === 1 ? 1 : -1;
      if ((p.stopLoss && (px - p.stopLoss) * d <= 0) || (p.takeProfit && (px - p.takeProfit) * d >= 0)) this.reduce(p, p.volume, px, "");
    }
  }
  private pnl(p: Pos) { const q = this.quote(p.symbolId), d = p.side === 1 ? q.bid - p.price : p.price - q.ask, usd = SYMBOLS[p.symbolId - 1].quote === 12 ? 1 / this.quote(2).ask : 1; return (d * p.volume) / 100 * usd; }
  private deal(p: Pos, volume: number, price: number, closing: boolean, label: string) {
    const x: P = { dealId: ++this.n, orderId: ++this.n, positionId: p.id, volume, filledVolume: volume, symbolId: p.symbolId, createTimestamp: Date.now(), executionTimestamp: Date.now() + this.deals.length, executionPrice: price, tradeSide: closing ? 3 - p.side : p.side, dealStatus: 2, label, ...(closing && { closePositionDetail: { entryPrice: p.price, grossProfit: 0, swap: 0, commission: 0, balance: 0 } }) };
    this.deals.push(x); return x;
  }
  private reduce(p: Pos, volume: number, price: number, label: string) {
    this.balance += (p.side === 1 ? price - p.price : p.price - price) * volume / 100 * (SYMBOLS[p.symbolId - 1].quote === 12 ? 1 / this.quote(2).ask : 1);
    p.volume -= volume; if (p.volume <= 0) this.positions = this.positions.filter((x) => x !== p);
    return this.deal(p, volume, price, true, label);
  }
  private show = (p: Pos): P => ({ positionId: p.id, tradeData: { symbolId: p.symbolId, volume: p.volume, tradeSide: this.stringEnums ? (p.side === 1 ? "BUY" : "SELL") : p.side, label: p.label }, positionStatus: p.volume > 0 ? (this.stringEnums ? "POSITION_STATUS_OPEN" : 1) : 2, swap: 0, price: p.price, stopLoss: p.stopLoss, takeProfit: p.takeProfit });
  private serve(ws: WebSocket) {
    let app = false; const authed = new Set<number>(); this.subs.set(ws, new Set());
    ws.on("close", () => this.subs.delete(ws));
    ws.on("message", (raw) => {
      const m = JSON.parse(String(raw)) as { clientMsgId?: string; payloadType: number; payload: P }, p = m.payload, t = m.payloadType, acc = Number(p.ctidTraderAccountId);
      if (t === 51) return;
      this.log.push(t);
      const say = (type: number, payload: P) => { if (this.dropAfter !== t) ws.send(JSON.stringify({ clientMsgId: m.clientMsgId, payloadType: type, payload: { ctidTraderAccountId: acc || undefined, ...payload } })); };
      const no = (errorCode: string, description?: string) => say(2142, { errorCode, description }), ev = (executionType: number, payload: P) => say(2126, { executionType: this.stringEnums ? { 2: "ORDER_ACCEPTED", 3: "ORDER_FILLED", 4: "ORDER_REPLACED", 5: "ORDER_CANCELLED", 11: "ORDER_PARTIAL_FILL" }[executionType] : executionType, ...payload });
      if (t === 2100) { if (p.clientId !== APP.clientId || p.clientSecret !== APP.clientSecret) return no("CH_CLIENT_AUTH_FAILURE"); app = true; return say(2101, {}); }
      if (!app) return no("CH_CLIENT_NOT_AUTHENTICATED");
      if (this.refuse[t]) { const c = this.refuse[t]; delete this.refuse[t]; return no(c); }
      if (t === 2149) return this.tokens.has(p.accessToken) ? say(2150, { ctidTraderAccount: this.accounts }) : no("CH_ACCESS_TOKEN_INVALID");
      if (t === 2173) { if (!this.refreshes.delete(p.refreshToken)) return no("CH_ACCESS_TOKEN_INVALID"); this.tokens.clear(); authed.clear(); const g = this.grant(); say(2174, g); return void ws.send(JSON.stringify({ payloadType: 2147, payload: { ctidTraderAccountIds: [501, 502], reason: "token refreshed" } })); }
      if (t === 2102) { if (!this.tokens.has(p.accessToken)) return no("CH_ACCESS_TOKEN_INVALID"); if (authed.has(acc)) return no("ALREADY_LOGGED_IN"); authed.add(acc); return say(2103, {}); }
      if (!authed.has(acc)) return no("ACCOUNT_NOT_AUTHORIZED");
      const sym = SYMBOLS.find((s) => s.id === Number(p.symbolId)), pos = this.positions.find((x) => x.id === Number(p.positionId)), light = (s: (typeof SYMBOLS)[number]) => ({ symbolId: s.id, symbolName: s.name, enabled: true, baseAssetId: s.base, quoteAssetId: s.quote, description: s.description });
      const bad = (x: number | undefined, d: number) => x !== undefined && Math.abs(x * 10 ** d - Math.round(x * 10 ** d)) > 1e-6;
      switch (t) {
        case 2112: return say(2113, { asset: [[10, "EUR"], [11, "USD"], [12, "JPY"], [13, "US500"], [14, "BTC"]].map(([assetId, name]) => ({ assetId, name })) });
        case 2114: return say(2115, { symbol: SYMBOLS.map(light) });
        case 2116: return say(2117, { symbol: SYMBOLS.filter((s) => p.symbolId.includes(s.id)).map((s) => ({ symbolId: s.id, digits: s.digits, pipPosition: 4, minVolume: s.id > 2 ? 10 : 100_000, stepVolume: s.id > 2 ? 10 : 100_000, maxVolume: 1_000_000_000, lotSize: 10_000_000 })) });
        case 2118: return say(2119, { symbol: SYMBOLS.filter((s) => [s.base, s.quote].includes(p.firstAssetId) && [s.base, s.quote].includes(p.lastAssetId)).map(light) });
        case 2121: return say(2122, { trader: { ctidTraderAccountId: acc, balance: Math.round(this.balance * 100), moneyDigits: 2, depositAssetId: 11, accountType: this.netted ? 1 : 0 } });
        case 2124: return say(2125, { position: this.positions.map(this.show), order: [] });
        case 2187: return say(2188, { moneyDigits: 2, positionUnrealizedPnL: this.positions.map((x) => ({ positionId: x.id, grossUnrealizedPnL: Math.round(this.pnl(x) * 100), netUnrealizedPnL: Math.round(this.pnl(x) * 100) })) });
        case 2127: { const s = this.subs.get(ws)!; if (p.symbolId.every((i: number) => s.has(i))) return no("ALREADY_SUBSCRIBED"); for (const i of p.symbolId) s.add(i); say(2128, {}); for (const i of p.symbolId) this.spot(ws, i); return; }
        case 2137: {
          const now = Date.now(); this.history = this.history.filter((x) => now - x < 1000);
          if (this.history.push(now) > 5) return no("REQUEST_FREQUENCY_EXCEEDED");
          const span = p.toTimestamp - p.fromTimestamp; if (span > (p.period <= 5 ? 7 : 90) * 86_400_000) return no("INCORRECT_BOUNDARIES");
          const all = this.bars!(p.symbolId, p.period, p.fromTimestamp, p.toTimestamp), cut = all.slice(-4000);
          return say(2138, { period: p.period, symbolId: p.symbolId, hasMore: all.length > cut.length, trendbar: cut.map((b) => { const i = (x: number) => Math.round(x * 1e5); return { volume: b.v, utcTimestampInMinutes: b.t / 60_000, low: i(b.l), deltaOpen: i(b.o) - i(b.l), deltaHigh: i(b.h) - i(b.l), deltaClose: i(b.c) - i(b.l) }; }) });
        }
        case 2133: return say(2134, { deal: this.deals.filter((d) => d.executionTimestamp >= p.fromTimestamp), hasMore: false });
        case 2179: return say(2180, { deal: this.deals.filter((d) => d.positionId === Number(p.positionId)), hasMore: false });
        case 2106: {
          this.orders.push(p);
          if (p.stopLoss !== undefined || p.takeProfit !== undefined) return say(2132, { errorCode: "TRADING_BAD_STOPS", description: "SL/TP in absolute values are allowed only for order types: [LIMIT, STOP, STOP_LIMIT]" });
          if (!sym || !Number.isInteger(p.volume) || p.volume % (sym.id > 2 ? 10 : 100_000)) return say(2132, { errorCode: "TRADING_BAD_VOLUME" });
          if (p.relativeStopLoss !== undefined && (!Number.isInteger(p.relativeStopLoss) || p.relativeStopLoss % 10 ** (5 - sym.digits))) return say(2132, { errorCode: "INVALID_REQUEST", description: "Relative stop loss has invalid precision" });
          const { bid, ask } = this.quote(sym.id), side = p.tradeSide as 1 | 2, px = side === 1 ? ask : bid, vol = this.partial ? p.volume - 100_000 : p.volume, order = { orderId: ++this.n, clientOrderId: p.clientOrderId, tradeData: { label: p.label } };
          ev(2, { order });
          let x: Pos;
          if (pos) { x = pos; x.price = (x.price * x.volume + px * vol) / (x.volume + vol); x.volume += vol; } else { x = { id: ++this.n, symbolId: sym.id, side, volume: vol, price: px, label: p.label, ...(p.relativeStopLoss && { stopLoss: px - (side === 1 ? 1 : -1) * p.relativeStopLoss / 1e5 }) }; this.positions.push(x); }
          const deal = this.deal(x, vol, px, false, p.label);
          ev(this.partial ? 11 : 3, { order, position: this.show(x), deal }); if (this.partial) ev(5, { order });
          return;
        }
        case 2110: {
          if (!pos) return say(2132, { errorCode: "POSITION_NOT_FOUND" });
          const d = SYMBOLS[pos.symbolId - 1].digits, q = this.quote(pos.symbolId), px = pos.side === 1 ? q.bid : q.ask;
          if (bad(p.stopLoss, d) || bad(p.takeProfit, d)) return say(2132, { errorCode: "INVALID_REQUEST", description: "Price has more digits than symbol allows" });
          if (p.stopLoss && (px - p.stopLoss) * (pos.side === 1 ? 1 : -1) <= 0) return say(2132, { errorCode: "TRADING_BAD_STOPS", description: "New SL for the position is beyond the market" });
          pos.stopLoss = p.stopLoss; pos.takeProfit = p.takeProfit; return ev(4, { position: this.show(pos) });
        }
        case 2111: { if (!pos) return say(2132, { errorCode: "POSITION_NOT_FOUND" }); ev(2, { position: this.show(pos) }); const q = this.quote(pos.symbolId), deal = this.reduce(pos, Math.min(pos.volume, p.volume), pos.side === 1 ? q.bid : q.ask, ""); return ev(3, { position: this.show(pos), deal }); }
        default: return no("UNSUPPORTED_MESSAGE", `not faked: ${t}`);
      }
    });
  }
}

// Run by itself for the browser tests.
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  const f = new FakeCtrader(), m = new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]), tf: Record<number, Timeframe> = { 1: "1m", 5: "5m", 7: "15m", 8: "30m", 9: "1h" };
  f.bars = (_s, p, from, to) => m.bars(tf[p], from, Math.min(to + 1, Date.now())).filter((b) => b.t >= from);
  const last = () => { const n = Date.now(); return m.bars("1m", n - 180_000, n).at(-1)!.c; };
  f.price[4] = last(); setInterval(() => f.move(4, Math.round(last() * 100) / 100), 1000);
  void f.start(4310);
}

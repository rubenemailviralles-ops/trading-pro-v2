/**
 * Enough of Bybit's V5 API to trade against, for tests only. It checks signatures and clocks as the real one does.
 * The Android test build sends every broker request here with the real host in front: /api-demo.bybit.com/v5/...
 */
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { DEMO_SYMBOLS, DemoMarket, type Timeframe } from "@tp/core";

const KEY = "demo-key-1234", SECRET = "demo-secret", market = new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]);
const TF: Record<string, Timeframe> = { "1": "1m", "5": "5m", "15": "15m", "30": "30m", "60": "1h", "240": "4h", D: "1d" };
const orders = new Map<string, Record<string, unknown>>(), polls: number[] = [], hosts = new Set<string>(), echoes: { method: string; body: string }[] = [];
let size = 0, side = "", stopLoss = "", takeProfit = "", entry = 0, closed: object[] = [];
const last = () => { const n = Date.now(); return market.bars("1m", n - 180_000, n).at(-1)!.c; };

createServer(async (req, res) => {
  let body = ""; for await (const x of req) body += x;
  const say = (x: unknown) => { res.writeHead(200, { "content-type": "application/json" }); res.end(JSON.stringify(x)); };
  const url = new URL(req.url!, "http://x"), [, host, ...rest] = url.pathname.split("/"), path = `/${rest.join("/")}`;
  if (host === "health") return say({});
  if (host === "state") return say({ orders: [...orders.values()], size, side, stopLoss, polls, hosts: [...hosts], echoes });
  hosts.add(host);
  if (path === "/echo") { echoes.push({ method: req.method!, body }); return say({ method: req.method, body }); }
  const ok = (result: unknown, retCode = 0, retMsg = "OK") => say({ retCode, retMsg, result, time: Date.now() });
  const p = (body ? JSON.parse(body) : Object.fromEntries(url.searchParams)) as Record<string, string>;
  if (path === "/v5/market/time") return ok({ timeNano: String(Date.now() * 1e6) });
  if (path === "/v5/market/kline") {
    polls.push(Date.now());
    return ok({ list: market.bars(TF[p.interval], Number(p.start), Math.min(Number(p.end) + 1, Date.now())).filter((b) => b.t >= Number(p.start)).slice(-Number(p.limit)).reverse().map((b) => [b.t, b.o, b.h, b.l, b.c, b.v, 0].map(String)) });
  }
  const at = String(req.headers["x-bapi-timestamp"]), win = String(req.headers["x-bapi-recv-window"]);
  if (Number(at) > Date.now() + 1000 || Number(at) < Date.now() - Number(win)) return ok({}, 10002, "invalid request, please check your server timestamp or recv_window param");
  if (req.headers["x-bapi-api-key"] !== KEY) return ok({}, 10003, "API key is invalid.");
  if (createHmac("sha256", SECRET).update(at + KEY + win + (body || url.search.slice(1))).digest("hex") !== req.headers["x-bapi-sign"]) return ok({}, 10004, "error sign!");
  switch (path) {
    case "/v5/user/query-api": return ok({ readOnly: 0, permissions: { ContractTrade: ["Order", "Position"], Wallet: [] }, deadlineDay: 90 });
    case "/v5/account/fee-rate": return ok({ list: [{ symbol: p.symbol, takerFeeRate: "0.00055", makerFeeRate: "0.0002" }] });
    case "/v5/account/wallet-balance": return ok({ list: [{ coin: [{ coin: "USDT", equity: "50000", walletBalance: "50000" }] }] });
    case "/v5/market/instruments-info": return ok({ list: [{ symbol: "BTCUSDT", status: "Trading", priceFilter: { tickSize: "0.10" }, lotSizeFilter: { qtyStep: "0.001", minOrderQty: "0.001", maxMktOrderQty: "100", minNotionalValue: "5" } }] });
    case "/v5/position/list": return ok({ list: [{ symbol: "BTCUSDT", positionIdx: 0, side, size: String(size), avgPrice: String(entry), stopLoss, takeProfit, unrealisedPnl: "0" }] });
    case "/v5/order/create": {
      if (orders.has(p.orderLinkId)) return ok({}, 110072, "OrderLinkedID is duplicate");
      const price = last(), q = Number(p.qty); orders.set(p.orderLinkId, { ...p, orderStatus: "Filled", avgPrice: String(price), cumExecQty: p.qty, at: Date.now() });
      if (p.reduceOnly) { size = Math.max(0, Math.round((size - q) * 1000) / 1000); if (!size) { side = ""; stopLoss = ""; takeProfit = ""; closed.push({ avgExitPrice: String(price), updatedTime: String(Date.now()) }); } }
      else { size += q; side = p.side; entry = price; stopLoss = p.stopLoss ?? stopLoss; takeProfit = p.takeProfit ?? ""; }
      return ok({ orderId: p.orderLinkId, orderLinkId: p.orderLinkId });
    }
    case "/v5/order/realtime": case "/v5/order/history": { const o = orders.get(p.orderLinkId); return ok({ list: o ? [o] : [] }); }
    case "/v5/position/trading-stop": stopLoss = p.stopLoss; return ok({});
    case "/v5/position/closed-pnl": return ok({ list: closed });
  }
  res.writeHead(404).end("{}");
}).listen(4320, "127.0.0.1");

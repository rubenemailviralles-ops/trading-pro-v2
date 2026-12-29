/** Enough of Binance USD-M futures to trade against. It rejects bad signatures, as the real one does. */
import { createHmac } from "node:crypto";
import { createServer } from "node:http";
import { DEMO_SYMBOLS, DemoMarket, type Timeframe } from "@tp/core";

const SECRET = "e2e-secret", KEY = "e2e-key-1234", market = new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]);
let position = 0, algoId = 100;
const algos = new Map<string, Record<string, string>>(), orders: Record<string, string>[] = [];
const other = new DemoMarket(DEMO_SYMBOLS["SIM-XAUUSD"]);
const last = () => { const n = Date.now(); return market.bars("1m", n - 180_000, n).at(-1)!.c; };

createServer((req, res) => {
  const url = new URL(req.url!, "http://x"), q = Object.fromEntries(url.searchParams), p = url.pathname, send = (b: unknown, status = 200) => { res.writeHead(status, { "content-type": "application/json" }); res.end(JSON.stringify(b)); };
  if (p === "/health") return send({});
  if (p === "/rss") { res.writeHead(200, { "content-type": "application/rss+xml" }); return void res.end(`<rss><channel>${["Bitcoin holds steady", "Ethereum upgrade goes live"].map((t, i) => `<item><title><![CDATA[${t}]]></title><link>https://news.example/${i}</link><pubDate>${new Date(Date.now() - (i + 1) * 600_000).toUTCString()}</pubDate></item>`).join("")}<item><title>Bad link</title><link>javascript:alert(1)</link><pubDate>${new Date().toUTCString()}</pubDate></item></channel></rss>`); }
  if (p === "/state") return send({ position, algos: [...algos.values()], orders });
  // Bitstamp's candle format. Like the real one it ignores the start when an end is given, and sends the last bars before the end.
  if (p.startsWith("/api/v2/ohlc/")) {
    const step = Number(q.step) * 1000, tf = Object.entries({ "1m": 6e4, "5m": 3e5, "15m": 9e5, "30m": 18e5, "1h": 36e5, "4h": 144e5, "1d": 864e5 }).find(([, v]) => v === step)![0] as Timeframe, m = p.includes("btc") ? market : other;
    return send({ data: { ohlc: m.bars(tf, (Math.floor(Number(q.end) / Number(q.step)) - Number(q.limit)) * step, Math.min(Number(q.end) * 1000 + 1, Date.now())).slice(-Number(q.limit)).map((b) => ({ timestamp: String(b.t / 1000), open: String(b.o), high: String(b.h), low: String(b.l), close: String(b.c), volume: String(b.v) })) } });
  }
  if (p === "/fapi/v1/klines") { const b = market.bars(q.interval as Timeframe, Number(q.startTime), Math.min(Number(q.endTime) + 1, Date.now())).filter((x) => x.t >= Number(q.startTime)).slice(0, Number(q.limit)); return send(b.map((x) => [x.t, ...[x.o, x.h, x.l, x.c, x.v].map(String)])); }
  if (p === "/fapi/v1/exchangeInfo") return send({ symbols: [{ symbol: "BTCUSDT", filters: [{ filterType: "PRICE_FILTER", tickSize: "0.10" }, { filterType: "LOT_SIZE", stepSize: "0.001", minQty: "0.001" }, { filterType: "MIN_NOTIONAL", notional: "100" }] }] });
  // Bybit's public candles, newest first.
  if (p === "/v5/market/kline") { const tf = ({ "1": "1m", "5": "5m", "15": "15m", "60": "1h" } as Record<string, Timeframe>)[q.interval], m = q.symbol.startsWith("BTC") ? market : other; return send({ retCode: 0, retMsg: "OK", result: { list: tf ? m.bars(tf, Number(q.start), Math.min(Number(q.end) + 1, Date.now())).filter((x) => x.t >= Number(q.start)).slice(-Number(q.limit)).reverse().map((x) => [x.t, x.o, x.h, x.l, x.c, x.v, 0].map(String)) : [] } }); }
  // Everything below is private.
  const raw = req.url!.split("?")[1] ?? "", cut = raw.lastIndexOf("&signature=");
  if (req.headers["x-mbx-apikey"] !== KEY || createHmac("sha256", SECRET).update(raw.slice(0, cut)).digest("hex") !== raw.slice(cut + 11)) return send({ code: -2014, msg: "API-key format invalid." }, 401);
  switch (`${req.method} ${p}`) {
    case "GET /fapi/v3/account": return send({ totalMarginBalance: "25000" });
    case "GET /fapi/v1/positionSide/dual": return send({ dualSidePosition: false });
    case "GET /fapi/v3/positionRisk": return send(position ? [{ positionAmt: String(position) }] : []);
    case "POST /fapi/v1/order": { const qty = Number(q.quantity) * (q.side === "BUY" ? 1 : -1); position = Math.round((position + qty) * 1000) / 1000; orders.push(q); return send({ avgPrice: String(last()), executedQty: q.quantity, status: "FILLED" }); }
    case "POST /fapi/v1/algoOrder": { const id = String(++algoId); algos.set(id, { ...q, algoId: id }); return send({ algoId: Number(id) }); }
    case "DELETE /fapi/v1/algoOrder": return algos.delete(q.algoId) ? send({ algoId: Number(q.algoId) }) : send({ code: -2011, msg: "Unknown order sent." }, 400);
    case "GET /fapi/v1/algoOrder": return send({ algoId: q.algoId, actualPrice: "0" });
    case "GET /fapi/v1/userTrades": return send([]);
    default: return send({ msg: `not faked: ${req.method} ${p}` }, 404);
  }
}).listen(4300, "127.0.0.1");

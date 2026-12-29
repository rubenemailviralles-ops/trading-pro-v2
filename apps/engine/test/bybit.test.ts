import { expect, test } from "vitest";
import { BybitBroker } from "../src/brokers/bybit";
import { hmacHex } from "../src/brokers/sign";
import { bybitBars } from "../src/data/bybit-prices";
import type { Fetch } from "../src/http";

/** A small Bybit: keeps one position and applies orders to it, following the documented replies. */
function bybit(over: { slRefused?: boolean; dropSl?: boolean; clock?: number; hedge?: boolean; lose?: string } = {}) {
  const calls: { key: string; p: Record<string, string>; h: Headers }[] = [], orders = new Map<string, Record<string, string>>(), pnl: Record<string, string>[] = [];
  const pos = { size: 0, side: "" as string, stopLoss: "", takeProfit: "", avgPrice: "64000.5" };
  let price = 64000.5, seq = 0;
  const say = (result: unknown, retCode = 0, retMsg = "OK") => new Response(JSON.stringify({ retCode, retMsg, result, retExtInfo: {}, time: Date.now() + (over.clock ?? 0) }));
  const f: Fetch = async (u, init) => {
    const url = new URL(String(u)), h = new Headers(init?.headers), body = String(init?.body ?? ""), p = (body ? JSON.parse(body) : Object.fromEntries(url.searchParams)) as Record<string, string>;
    calls.push({ key: `${init?.method ?? "GET"} ${url.pathname}`, p, h });
    if (url.pathname === "/v5/market/time") return say({ timeNano: "0" });
    const at = h.get("X-BAPI-TIMESTAMP")!, now = Date.now() + (over.clock ?? 0);
    if (Number(at) > now + 1000 || Number(at) < now - 8000) return say({}, 10002, "invalid request, please check your server timestamp");
    if (h.get("X-BAPI-SIGN") !== await hmacHex("sec", at + "key" + "8000" + (body || url.search.slice(1)))) return say({}, 10004, "error sign!");
    switch (url.pathname) {
      case "/v5/market/instruments-info": return say({ list: p.symbol === "BTCUSDT" ? [{ symbol: "BTCUSDT", status: "Trading", priceFilter: { tickSize: "0.10" }, lotSizeFilter: { qtyStep: "0.001", minOrderQty: "0.001", maxMktOrderQty: "100", minNotionalValue: "5" } }] : [] });
      case "/v5/account/wallet-balance": return say({ list: [{ coin: [{ coin: "BTC", equity: "1", walletBalance: "1" }, { coin: "USDT", equity: "1010.5", walletBalance: "1000" }] }] });
      case "/v5/position/list": return say({ list: over.hedge ? [{ positionIdx: 1, size: "0" }, { positionIdx: 2, size: "0" }] : [{ symbol: "BTCUSDT", positionIdx: 0, side: pos.side, size: String(pos.size), avgPrice: pos.avgPrice, stopLoss: pos.stopLoss, takeProfit: pos.takeProfit, unrealisedPnl: "3" }] });
      case "/v5/order/create": {
        const q = Number(p.qty), dir = p.side === "Buy" ? 1 : -1, signed = (pos.side === "Buy" ? 1 : -1) * pos.size, next = Math.round((signed + dir * q) * 1000) / 1000;
        if (orders.has(p.orderLinkId)) return say({}, 110072, "OrderLinkedID is duplicate");
        orders.set(p.orderLinkId, { orderId: String(++seq), orderStatus: "Filled", avgPrice: String(price), cumExecQty: p.qty });
        if (p.reduceOnly && next === 0) pnl.push({ avgExitPrice: String(price), updatedTime: String(now), createdTime: String(now) });
        pos.size = Math.abs(next); pos.side = next > 0 ? "Buy" : next < 0 ? "Sell" : "";
        if (!pos.size) { pos.stopLoss = ""; pos.takeProfit = ""; } else { if (p.stopLoss && !over.dropSl) pos.stopLoss = p.stopLoss; if (p.takeProfit) pos.takeProfit = p.takeProfit; }
        if (over.lose === p.orderLinkId) throw new Error("socket hang up");
        return say({ orderId: String(seq), orderLinkId: p.orderLinkId });
      }
      case "/v5/order/realtime": return say({ list: orders.has(p.orderLinkId) ? [orders.get(p.orderLinkId)] : [] });
      case "/v5/order/history": return say({ list: [] });
      case "/v5/position/trading-stop":
        if (over.slRefused) return say({}, 10001, "StopLoss for Buy position should be lower than the base price");
        if (pos.stopLoss === p.stopLoss && !p.takeProfit) return say({}, 34040, "not modified");
        pos.stopLoss = p.stopLoss; if (p.takeProfit) pos.takeProfit = p.takeProfit; return say({});
      case "/v5/position/closed-pnl": return say({ list: pnl });
    }
    return new Response("{}", { status: 404 });
  };
  return { f, calls, pos, pnl, over, set: (x: number) => (price = x), sent: (path: string) => calls.filter((c) => c.key.endsWith(path)).map((c) => c.p), broker: (secret = "sec") => new BybitBroker({ env: "practice", keyId: "key", secret }, f, undefined, 1) };
}
const req = { symbol: "BTCUSDT", side: "long" as const, qty: 0.01, stop: 63000.123, target: 66000, clientId: "tp-abc-1" };

test("signatures match the published HMAC-SHA256 test vector, and a wrong secret says so", async () => {
  expect(await hmacHex("key", "The quick brown fox jumps over the lazy dog")).toBe("f7bc83f430538424b13298e6aa6fb143ef4d59a14946175997479dbc2d1a3cd8");
  await expect(bybit().broker("wrong").account()).rejects.toThrow(/secret key is wrong/);
});
test("balance counts USDT only, and sizes are rounded down to what Bybit accepts", async () => {
  const b = bybit().broker();
  expect(await b.account()).toEqual({ equity: 1010.5, balance: 1000, currency: "USDT" });
  expect(await b.size("BTCUSDT", 10.9, 1000, 64000)).toBe(0.01); expect(await b.size("BTCUSDT", 0.5, 1000, 64000)).toBe(0);
  await expect(b.size("NOPEUSDT", 1, 1, 1)).rejects.toThrow(/no USDT perpetual/);
});
test("the stop and target travel inside the entry, and the fill is confirmed before it counts", async () => {
  const x = bybit(), b = x.broker(), o = await b.open(req);
  expect(o).toMatchObject({ price: 64000.5, qty: 0.01, ref: { id: "BTCUSDT", side: "long" } });
  expect(x.sent("/order/create")).toHaveLength(1); expect(x.sent("/order/create")[0]).toMatchObject({ side: "Buy", orderType: "Market", qty: "0.010", stopLoss: "63000.1", takeProfit: "66000.0", tpslMode: "Full", positionIdx: 0, orderLinkId: "tp-abc-1" });
  expect(x.sent("/trading-stop")).toHaveLength(0);
  await b.moveStop(o.ref, 63500); expect(x.pos).toMatchObject({ stopLoss: "63500.0", takeProfit: "66000.0" });
  await b.moveStop(o.ref, 63500);
  expect(await b.status(o.ref)).toEqual({ open: true });
  await expect(b.open(req)).rejects.toThrow(/already holds/);
  x.set(64900); expect((await b.close(o.ref)).price).toBe(64900); expect(await b.status(o.ref)).toMatchObject({ open: false, price: 64900 });
});
test("a position without its stop gets one, and if Bybit refuses it is closed", async () => {
  const x = bybit({ dropSl: true }); await x.broker().open(req); expect(x.pos.stopLoss).toBe("63000.1");
  const y = bybit({ dropSl: true, slRefused: true }); await expect(y.broker().open(req)).rejects.toThrow(/closed straight away/); expect(y.pos.size).toBe(0);
});
test("a lost reply is looked up and never sent twice", async () => {
  const x = bybit({ lose: "tp-abc-1" }), b = x.broker();
  await expect(b.open(req)).rejects.toThrow(/could not be reached/);
  expect(await b.recover(req)).toMatchObject({ price: 64000.5, qty: 0.01 }); expect(x.sent("/order/create")).toHaveLength(1);
  expect(await bybit().broker().recover(req)).toBeNull();
});
test("a phone clock that is a minute off corrects itself", async () => {
  for (const clock of [60_000, -60_000]) { const x = bybit({ clock }), b = x.broker(), o = await b.open(req); await b.close(o.ref); expect(await b.status(o.ref)).toMatchObject({ open: false }); expect(x.calls.filter((c) => c.key.endsWith("/market/time"))).toHaveLength(1); }
});
test("partials and adds keep the whole position under the stop; an unprotected add is undone", async () => {
  const x = bybit(), b = x.broker(), { ref } = await b.open(req), leg = { side: "long" as const, stop: 64000, target: 66000 };
  expect(await b.leg(ref, { ...leg, kind: "take", qty: 0.0056, before: 0.01, clientId: "tp-abc-2" })).toMatchObject({ qty: 0.005 });
  expect(x.pos).toMatchObject({ size: 0.005, stopLoss: "64000.0" }); expect(x.sent("/order/create")[1]).toMatchObject({ side: "Sell", reduceOnly: true });
  expect(await b.leg(ref, { ...leg, kind: "add", qty: 0.003, before: 0.005, clientId: "tp-abc-3" })).toMatchObject({ qty: 0.003 }); expect(x.pos.size).toBe(0.008);
  expect((await b.leg(ref, { ...leg, kind: "take", qty: 0.0004, before: 0.008, clientId: "x" })).qty).toBe(0);
  x.over.slRefused = true; await expect(b.leg(ref, { ...leg, kind: "add", qty: 0.002, before: 0.008, clientId: "tp-abc-4" })).rejects.toThrow(/add was closed/); expect(x.pos.size).toBe(0.008);
  expect(await b.openTrades()).toEqual([{ id: "BTCUSDT", symbol: "BTCUSDT", side: "long", units: 0.008, price: 64000.5, stop: 64000, target: 66000, pnl: 3, label: "" }]);
});
test("hedge mode is refused, and so are keys that can withdraw or can't trade", async () => {
  await expect(bybit({ hedge: true }).broker().open(req)).rejects.toThrow(/one-way mode/);
  const key = (k: object) => new BybitBroker({ env: "live", keyId: "k", secret: "s" }, async () => new Response(JSON.stringify({ retCode: 0, result: { readOnly: 0, permissions: { ContractTrade: ["Order", "Position"], Wallet: [] }, deadlineDay: 90, ...k } }))).checkKey();
  expect((await key({})).note).toMatch(/90 days/); expect((await key({ deadlineDay: -2 })).note).toBe("");
  await expect(key({ permissions: { ContractTrade: ["Order"], Wallet: ["Withdraw"] } })).rejects.toThrow(/withdraw/); await expect(key({ readOnly: 1 })).rejects.toThrow(/can't trade/);
});
test("candles come oldest first, page by page, and retry when Bybit says slow down", async () => {
  let busy = 1; const asked: URLSearchParams[] = [];
  const f: Fetch = async (u) => { const q = new URL(String(u)).searchParams; asked.push(q); if (busy-- > 0) return new Response(JSON.stringify({ retCode: 10006, retMsg: "Too many visits" })); const a = Number(q.get("start")), n = Math.min(1000, Math.floor((Number(q.get("end")) - a) / 60_000) + 1); return new Response(JSON.stringify({ retCode: 0, result: { list: Array.from({ length: n }, (_, i) => [String(a + (n - 1 - i) * 60_000), "1", "2", "0.5", "1.5", "9", "9"]) } })); };
  const t = 1_700_000_040_000, b = await bybitBars("BTCUSDT", "1m", t, t + 1500 * 60_000, f);
  expect(b).toHaveLength(1500); expect(b[0]).toEqual({ t, o: 1, h: 2, l: 0.5, c: 1.5, v: 9 }); expect(b.every((x, i) => !i || x.t === b[i - 1].t + 60_000)).toBe(true); expect(asked).toHaveLength(3);
});

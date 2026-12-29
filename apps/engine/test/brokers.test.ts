import { expect, test } from "vitest";
import { AlpacaBroker } from "../src/brokers/alpaca";
import { BinanceBroker } from "../src/brokers/binance";
import { OandaBroker } from "../src/brokers/oanda";
import type { Fetch } from "../src/http";

/** Plays back documented response shapes and records what was sent. These check our requests, not the brokers. */
function mock(routes: Record<string, unknown | ((body: string, url: URL) => unknown)>) {
  const calls: { key: string; body: string; q: URLSearchParams }[] = [];
  const f: Fetch = async (u, init) => {
    const url = new URL(String(u)), key = `${init?.method ?? "GET"} ${url.pathname}`, body = String(init?.body ?? "");
    calls.push({ key, body, q: url.searchParams });
    if (!(key in routes)) return new Response(JSON.stringify({ message: `no route ${key}` }), { status: 404 });
    const r = routes[key], v = typeof r === "function" ? r(body, url) : r;
    return v instanceof Response ? v : new Response(JSON.stringify(v));
  };
  return { f, calls, sent: (k: string) => calls.filter((c) => c.key === k) };
}
const req = { side: "long" as const, clientId: "tp-abc-1" };

test("OANDA: stop and target travel with the entry, size converts to the account currency", async () => {
  const A = "/v3/accounts/1";
  const m = mock({
    [`GET ${A}/instruments`]: { instruments: [{ displayPrecision: 3, tradeUnitsPrecision: 0, minimumTradeSize: "1" }] },
    [`GET ${A}/pricing`]: { homeConversions: [{ currency: "USD", accountLoss: "18.5" }, { currency: "XAU", accountLoss: "49000" }] },
    [`POST ${A}/orders`]: { orderFillTransaction: { tradeOpened: { tradeID: "77", units: "5", price: "2650.12" } } },
    [`GET ${A}/trades/77`]: { trade: { id: "77", price: "2650.12", initialUnits: "5", state: "CLOSED", averageClosePrice: "2640", closeTime: "2025-01-06T10:00:00Z" } },
  });
  const b = new OandaBroker({ env: "practice", token: "t", accountId: "1" }, m.f);
  expect(await b.size("XAU_USD", 1000, 10)).toBe(5); // 1000 rand / (10 dollars x 18.5)
  const o = await b.open({ ...req, symbol: "XAU_USD", qty: 5, stop: 2640.12345, target: 2670 });
  expect(o).toMatchObject({ price: 2650.12, qty: 5, ref: { id: "77" } });
  expect(JSON.parse(m.sent(`POST ${A}/orders`)[0].body).order).toMatchObject({ units: "5", stopLossOnFill: { price: "2640.123" }, takeProfitOnFill: { price: "2670.000" }, tradeClientExtensions: { id: "tp-abc-1" } });
  expect(await b.status(o.ref)).toMatchObject({ open: false, price: 2640 });
});
test("OANDA: a cancelled order is an error, not a trade", async () => {
  const m = mock({ "GET /v3/accounts/1/instruments": { instruments: [{ displayPrecision: 5, tradeUnitsPrecision: 0, minimumTradeSize: "1" }] }, "POST /v3/accounts/1/orders": { orderCancelTransaction: { reason: "MARKET_HALTED" } } });
  await expect(new OandaBroker({ env: "practice", token: "t", accountId: "1" }, m.f).open({ ...req, symbol: "EUR_USD", qty: 1, stop: 1, target: null })).rejects.toThrow(/market halted/);
});
test("Alpaca: bracket with target, OTO without, trailing follows the replaced order id", async () => {
  const filled = { id: "o1", status: "filled", type: "market", filled_qty: "10", filled_avg_price: "100.5", legs: [{ id: "t1", type: "limit" }, { id: "s1", type: "stop" }] };
  const m = mock({ "GET /v2/clock": { is_open: true }, "POST /v2/orders": { id: "o1" }, "GET /v2/orders/o1": filled, "PATCH /v2/orders/s1": { id: "s2" } });
  const b = new AlpacaBroker({ env: "practice", keyId: "k", secret: "s" }, m.f, 0);
  const o = await b.open({ ...req, symbol: "SPY", qty: 10, stop: 98.123, target: 105 });
  expect(o.ref).toMatchObject({ stopId: "s1", targetId: "t1" });
  expect(JSON.parse(m.sent("POST /v2/orders")[0].body)).toMatchObject({ order_class: "bracket", stop_loss: { stop_price: "98.12" }, qty: "10" });
  await b.open({ ...req, symbol: "SPY", qty: 10, stop: 98, target: null });
  expect(JSON.parse(m.sent("POST /v2/orders")[1].body).order_class).toBe("oto");
  expect((await b.moveStop(o.ref, 99)).stopId).toBe("s2");
});

const info = { symbols: [{ symbol: "BTCUSDT", filters: [{ filterType: "PRICE_FILTER", tickSize: "0.10" }, { filterType: "LOT_SIZE", stepSize: "0.001", minQty: "0.001" }, { filterType: "MIN_NOTIONAL", notional: "100" }] }] };
const base = {
  "GET /fapi/v1/exchangeInfo": info, "GET /fapi/v1/positionSide/dual": { dualSidePosition: false }, "GET /fapi/v3/positionRisk": [],
  "POST /fapi/v1/order": { avgPrice: "64000.5", executedQty: "0.010", status: "FILLED" }, "DELETE /fapi/v1/algoOrder": {},
};
test("Binance: protective orders use the algo endpoint, reduce-only and tick-rounded", async () => {
  let id = 0;
  const m = mock({ ...base, "POST /fapi/v1/algoOrder": () => ({ algoId: ++id }) });
  const b = new BinanceBroker({ env: "practice", keyId: "k", secret: "s" }, m.f);
  expect(await b.size("BTCUSDT", 10, 1000, 64000)).toBe(0.01);
  expect(await b.size("BTCUSDT", 1, 1000, 64000)).toBe(0); // below minimum notional
  const o = await b.open({ ...req, symbol: "BTCUSDT", qty: 0.01, stop: 63000.123, target: 66000 });
  const [s, t] = m.sent("POST /fapi/v1/algoOrder").map((c) => Object.fromEntries(c.q));
  expect(s).toMatchObject({ type: "STOP_MARKET", side: "SELL", triggerPrice: "63000.1", reduceOnly: "true", quantity: "0.010", algoType: "CONDITIONAL" });
  expect(t).toMatchObject({ type: "TAKE_PROFIT_MARKET", triggerPrice: "66000.0" });
  await b.moveStop(o.ref, 63500);
  // New stop goes in before the old one comes out.
  const order = m.calls.map((c) => c.key).filter((k) => k.includes("algoOrder"));
  expect(order.slice(-2)).toEqual(["POST /fapi/v1/algoOrder", "DELETE /fapi/v1/algoOrder"]);
});
test("Binance: if the stop is refused the entry is closed immediately", async () => {
  const m = mock({ ...base, "POST /fapi/v1/algoOrder": () => new Response(JSON.stringify({ code: -2021, msg: "Order would immediately trigger." }), { status: 400 }) });
  await expect(new BinanceBroker({ env: "practice", keyId: "k", secret: "s" }, m.f).open({ ...req, symbol: "BTCUSDT", qty: 0.01, stop: 63000, target: null })).rejects.toThrow(/closed straight away/);
  expect(Object.fromEntries(m.sent("POST /fapi/v1/order")[1].q)).toMatchObject({ side: "SELL", reduceOnly: "true" });
});

test("Binance: a partial resizes the stop, new one first; an unprotected add is undone", async () => {
  let id = 0, refuse = false, held = "0.010";
  const m = mock({ ...base, "GET /fapi/v3/positionRisk": () => (id ? [{ positionAmt: held }] : []), "POST /fapi/v1/order": (_b: string, u: URL) => ({ avgPrice: "65000", executedQty: u.searchParams.get("quantity"), status: "FILLED" }), "POST /fapi/v1/algoOrder": () => (refuse ? new Response(JSON.stringify({ code: -1, msg: "no" }), { status: 400 }) : { algoId: ++id }) });
  const b = new BinanceBroker({ env: "practice", keyId: "k", secret: "s" }, m.f), o = await b.open({ ...req, symbol: "BTCUSDT", qty: 0.01, stop: 63000, target: 70000 });
  const from = m.calls.length, r = await b.leg(o.ref, { kind: "take", side: "long", qty: 0.0056, before: 0.01, stop: 64000, target: 70000, clientId: "tp-abc-2" });
  expect(r).toMatchObject({ qty: 0.005, price: 65000 }); expect(r.ref.qty).toBe("0.005");
  const seq = m.calls.slice(from); expect(seq.map((c) => c.key.split("/").at(-1))).toEqual(["order", "algoOrder", "algoOrder", "algoOrder", "algoOrder"]); expect(Object.fromEntries(seq[0].q)).toMatchObject({ side: "SELL", reduceOnly: "true", quantity: "0.005" });
  expect(seq.slice(1).map((c) => c.key.split(" ")[0])).toEqual(["POST", "DELETE", "POST", "DELETE"]); expect(Object.fromEntries(seq[1].q)).toMatchObject({ type: "STOP_MARKET", quantity: "0.005", triggerPrice: "64000.0" });
  expect((await b.leg(r.ref, { kind: "take", side: "long", qty: 0.0004, before: 0.005, stop: 64000, target: null, clientId: "x" })).qty).toBe(0);
  refuse = true; await expect(b.leg(r.ref, { kind: "add", side: "long", qty: 0.003, before: 0.005, stop: 64000, target: null, clientId: "tp-abc-3" })).rejects.toThrow(/add was closed straight away/);
  expect(m.sent("POST /fapi/v1/order").slice(-2).map((c) => [c.q.get("side"), c.q.get("quantity")])).toEqual([["BUY", "0.003"], ["SELL", "0.003"]]);
});
test("OANDA: partial close by units, an add is a second protected trade, and the last exit price is the real one", async () => {
  const A = "/v3/accounts/1", T = (id: string, units: string, state = "OPEN", x = {}) => ({ trade: { id, price: "1.1", initialUnits: "1000", currentUnits: units, state, ...x } });
  let shut = false;
  const m = mock({
    [`GET ${A}/instruments`]: { instruments: [{ displayPrecision: 5, tradeUnitsPrecision: 0, minimumTradeSize: "1" }] }, [`POST ${A}/orders`]: { orderFillTransaction: { tradeOpened: { tradeID: "8", units: "500", price: "1.12" } } },
    [`GET ${A}/trades/7`]: () => (shut ? T("7", "0", "CLOSED", { averageClosePrice: "1.115", closeTime: "2025-01-06T10:00:00Z", closingTransactionIDs: ["20", "31"] }) : T("7", "500")), [`GET ${A}/trades/8`]: () => (shut ? T("8", "0", "CLOSED", { averageClosePrice: "1.105", closeTime: "2025-01-06T09:59:59Z", closingTransactionIDs: ["30"] }) : T("8", "500")),
    [`PUT ${A}/trades/7/close`]: { orderFillTransaction: { price: "1.13" } }, [`PUT ${A}/trades/8/close`]: { orderFillTransaction: { price: "1.14" } }, [`PUT ${A}/trades/7/orders`]: {}, [`PUT ${A}/trades/8/orders`]: {}, [`GET ${A}/transactions/31`]: { transaction: { price: "1.1049" } },
  });
  const b = new OandaBroker({ env: "practice", token: "t", accountId: "1" }, m.f), leg = { side: "long" as const, before: 1000, stop: 1.09, target: null, clientId: "c" };
  expect(await b.leg({ id: "7", symbol: "EUR_USD" }, { ...leg, kind: "take", qty: 400.7 })).toMatchObject({ qty: 400, price: 1.13 }); expect(JSON.parse(m.sent(`PUT ${A}/trades/7/close`)[0].body)).toEqual({ units: "400" });
  const a = await b.leg({ id: "7", symbol: "EUR_USD" }, { ...leg, kind: "add", qty: 500 }); expect(a.ref.id).toBe("7,8"); expect(JSON.parse(m.sent(`POST ${A}/orders`)[0].body).order.stopLossOnFill.price).toBe("1.09000");
  await b.moveStop(a.ref, 1.1); expect(m.calls.filter((c) => c.key.endsWith("/orders") && c.key.startsWith("PUT"))).toHaveLength(2);
  expect((await b.close(a.ref)).price).toBeCloseTo(1.135); shut = true; expect(await b.status(a.ref)).toMatchObject({ open: false, price: 1.1049 });
  expect(await b.recoverLeg({ id: "7", symbol: "EUR_USD" }, { ...leg, kind: "take", qty: 1 })).toMatchObject({ qty: 1000 });
});

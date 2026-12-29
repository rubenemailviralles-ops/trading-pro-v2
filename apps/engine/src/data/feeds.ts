/** Market data sources. Each returns bars in [from, to) by open time, oldest first; the last may still be forming. */
import { realTrades, DEMO_SYMBOLS, DemoMarket, tfToMs, type Bar, type BitstampRow, type Timeframe } from "@tp/core";
import { config } from "../config";
import type { Connections } from "../connections";
import { AppError, request, type Fetch } from "../http";
import { oandaBars } from "./oanda-prices";
export { SYMBOLS } from "./symbols";

/** `cacheAs` keeps apart prices that share a source but differ by account. */
export interface Feed { cacheAs?(): string; bars(symbol: string, tf: Timeframe, from: number, to: number): Promise<Bar[]> }

const markets = new Map<string, DemoMarket>();
export const demoFeed: Feed = {
  async bars(symbol, tf, from, to) {
    const spec = DEMO_SYMBOLS[symbol];
    if (!spec) throw new AppError(`Unknown simulated market "${symbol}"`);
    let m = markets.get(symbol);
    if (!m) { m = new DemoMarket(spec); markets.set(symbol, m); }
    return m.bars(tf, from, Math.min(to, Date.now()));
  },
};

/** Binance USD-M futures klines. Public, no key. */
export const binanceFeed = (f: Fetch = fetch): Feed => ({
  async bars(symbol, tf, from, to) {
    const out: Bar[] = [];
    for (let at = from; at < to; ) {
      const q = new URLSearchParams({ symbol: symbol.toUpperCase(), interval: tf, startTime: String(at), endTime: String(to - 1), limit: "1500" });
      const rows = await request<[number, string, string, string, string, string][]>("Binance", `${config.urls.binanceLive}/fapi/v1/klines?${q}`, {}, f);
      for (const r of rows) out.push({ t: r[0], o: +r[1], h: +r[2], l: +r[3], c: +r[4], v: +r[5] });
      if (rows.length < 1500) break;
      at = rows[rows.length - 1][0] + tfToMs(tf);
    }
    return out;
  },
});

/** Bitstamp spot candles. Public, no key, and the longest free Bitcoin history at intraday detail. */
export const bitstampFeed = (f: Fetch = fetch): Feed => ({
  async bars(symbol, tf, from, to) {
    const out: Bar[] = [], ms = tfToMs(tf);
    for (let at = Math.ceil(from / ms) * ms; at < to; at += 1000 * ms) {
      const q = new URLSearchParams({ step: String(ms / 1000), limit: "1000", start: String(at / 1000), end: String((Math.min(to, at + 1000 * ms) - 1) / 1000 | 0) });
      const r = await request<{ data: { ohlc: BitstampRow[] } }>("Bitstamp", `${config.urls.bitstamp}/api/v2/ohlc/${encodeURIComponent(symbol.toLowerCase())}/?${q}`, {}, f);
      out.push(...realTrades(r.data.ohlc).filter((b) => b.t >= at && b.t < to));
    }
    return out;
  },
});

export const oandaFeed = (conn: Connections, f: Fetch = fetch): Feed => ({
  async bars(symbol, tf, from, to) {
    const c = conn.forData("oanda");
    if (c?.provider !== "oanda") throw new AppError("Connect an OANDA account first. A free practice account works");
    return oandaBars(c, symbol, tf, from, to, f);
  },
});

const ALPACA_TF: Record<Timeframe, string> = { "1m": "1Min", "5m": "5Min", "15m": "15Min", "30m": "30Min", "1h": "1Hour", "4h": "4Hour", "1d": "1Day" };
export const alpacaFeed = (conn: Connections, f: Fetch = fetch): Feed => ({
  async bars(symbol, tf, from, to) {
    const c = conn.forData("alpaca");
    if (c?.provider !== "alpaca") throw new AppError("Connect an Alpaca account first. A free paper account works");
    const out: Bar[] = [];
    let page = "";
    do {
      const q = new URLSearchParams({ timeframe: ALPACA_TF[tf], start: new Date(from).toISOString(), end: new Date(to - 1).toISOString(), limit: "10000", adjustment: "split", feed: config.urls.alpacaFeed });
      if (page) q.set("page_token", page);
      const r = await request<{ bars: { t: string; o: number; h: number; l: number; c: number; v: number }[] | null; next_page_token: string | null }>(
        "Alpaca", `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(symbol)}/bars?${q}`,
        { headers: { "APCA-API-KEY-ID": c.keyId, "APCA-API-SECRET-KEY": c.secret } }, f);
      for (const b of r.bars ?? []) out.push({ t: Date.parse(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
      page = r.next_page_token ?? "";
    } while (page);
    return out;
  },
});

/** Backtests use the first cTrader account, demo before live. A running strategy uses the prices of the account it trades. */
export const ctraderFeed = (conns: Connections): Feed => {
  const c = () => { const x = conns.forData("ctrader"); if (x?.provider !== "ctrader") throw new AppError("Connect a cTrader account first. A demo account works"); return x; };
  return { cacheAs: () => c().accountId, bars: (symbol, tf, from, to) => { const x = c(); return conns.ctrader.account({ env: x.env, accountId: Number(x.accountId), grantId: x.grantId }).bars(symbol, tf, from, to); } };
};

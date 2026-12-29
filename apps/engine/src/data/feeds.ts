/** Market data sources. Each returns bars in [from, to) by open time, oldest first; the last may still be forming. */
import { BINANCE_MARKETS, BINANCE_NOTE, BITSTAMP_MARKETS, BITSTAMP_NOTE, realTrades, DEMO_SYMBOLS, DemoMarket, tfToMs, type Bar, type BitstampRow, type Timeframe } from "@tp/core";
import { config } from "../config";
import type { Connections } from "../connections";
import { AppError, request, type Fetch } from "../http";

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

export const OANDA_URL = { practice: "https://api-fxpractice.oanda.com", live: "https://api-fxtrade.oanda.com" };
const OANDA_TF: Record<Timeframe, string> = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4", "1d": "D" };
export const oandaFeed = (conn: Connections, f: Fetch = fetch): Feed => ({
  async bars(symbol, tf, from, to) {
    const c = conn.forData("oanda");
    if (c?.provider !== "oanda") throw new AppError("Connect an OANDA account first. A free practice account works");
    const out: Bar[] = [], ms = tfToMs(tf);
    for (let at = from; at < to; ) {
      // Aligning to 00:00 UTC keeps 4h and daily bars consistent with every other source.
      const q = new URLSearchParams({ granularity: OANDA_TF[tf], price: "M", from: String(at / 1000), count: "5000", dailyAlignment: "0", alignmentTimezone: "UTC" });
      const { candles } = await request<{ candles: { time: string; volume: number; mid: Record<"o" | "h" | "l" | "c", string> }[] }>(
        "OANDA", `${OANDA_URL[c.env]}/v3/instruments/${encodeURIComponent(symbol)}/candles?${q}`,
        { headers: { Authorization: `Bearer ${c.token}`, "Accept-Datetime-Format": "UNIX" } }, f);
      for (const k of candles) {
        const t = Math.round(Number(k.time) * 1000);
        if (t >= at && t < to) out.push({ t, o: +k.mid.o, h: +k.mid.h, l: +k.mid.l, c: +k.mid.c, v: k.volume });
      }
      if (candles.length < 5000) break;
      at = Math.round(Number(candles[candles.length - 1].time) * 1000) + ms;
    }
    return out;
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

export const SYMBOLS: Record<string, { label: string; needsKey: boolean; note: string; symbols: { id: string; label: string }[] }> = {
  demo: { label: "Simulated markets", needsKey: false, note: "Random prices for learning the app. Results say nothing about real markets.", symbols: Object.entries(DEMO_SYMBOLS).map(([id, s]) => ({ id, label: s.label })) },
  bitstamp: { label: "Bitstamp, 10+ years", needsKey: false, note: BITSTAMP_NOTE, symbols: BITSTAMP_MARKETS },
  binance: { label: "Binance futures", needsKey: false, note: BINANCE_NOTE, symbols: BINANCE_MARKETS },
  oanda: {
    label: "OANDA", needsKey: true, note: "Real forex, metal, index and oil prices, usually with well over 10 years of history. Needs an OANDA connection; a free practice account works.",
    symbols: [["EUR_USD", "Euro / dollar"], ["GBP_USD", "Pound / dollar"], ["USD_JPY", "Dollar / yen"], ["USD_ZAR", "Dollar / rand"], ["XAU_USD", "Gold"], ["NAS100_USD", "US Nasdaq 100"], ["SPX500_USD", "US S&P 500"], ["DE30_EUR", "Germany 40"], ["GBP_JPY", "Pound / yen"], ["EUR_JPY", "Euro / yen"], ["AUD_USD", "Australian dollar"], ["NZD_USD", "New Zealand dollar"], ["USD_CAD", "Canadian dollar"], ["USD_CHF", "Swiss franc"], ["EUR_GBP", "Euro / pound"], ["XAG_USD", "Silver"], ["US30_USD", "US Wall St 30"], ["UK100_GBP", "UK 100"], ["BCO_USD", "Brent oil"], ["WTICO_USD", "US oil"]].map(([id, label]) => ({ id, label })),
  },
  ctrader: {
    label: "cTrader", needsKey: true, note: "Real prices from your own broker, as far back as it keeps them. Needs a cTrader connection; a demo account works. Bars are built from bid prices.",
    symbols: ["EURUSD", "GBPUSD", "USDJPY", "XAUUSD", "GBPJPY", "EURJPY", "AUDUSD", "USDCAD", "USDCHF", "NZDUSD", "EURGBP", "XAGUSD"].map((id) => ({ id, label: id })),
  },
  alpaca: { label: "Alpaca", needsKey: true, note: "Real US stock and ETF prices, as far back as your Alpaca data plan goes. Needs an Alpaca connection.", symbols: ["SPY", "QQQ", "IWM", "DIA", "GLD", "TLT", "AAPL", "NVDA", "TSLA", "MSFT", "AMD", "AMZN", "META", "GOOGL", "NFLX", "JPM", "XOM", "COIN", "PLTR", "BA"].map((id) => ({ id, label: id })) },
};

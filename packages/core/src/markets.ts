/** Markets offered by name. Any other symbol the source knows can be typed in. */
const usdt = (s: string) => s.split(" ").map((id) => ({ id: `${id}USDT`, label: `${id} / USDT` }));
export const BINANCE_MARKETS = usdt("BTC ETH SOL BNB XRP DOGE ADA AVAX LINK DOT LTC BCH TRX NEAR UNI AAVE ATOM ETC FIL SUI");
export const BITSTAMP_MARKETS = [["BTCUSD", "Bitcoin, from 2011"], ["ETHUSD", "Ether, from 2017"], ["XRPUSD", "XRP, from 2017"], ["LTCUSD", "Litecoin, from 2017"], ["EURUSD", "Euro, from 2016"], ["BTCEUR", "Bitcoin in euro"]].map(([id, label]) => ({ id, label }));
export const BINANCE_NOTE = "Real crypto prices, free, no key needed. Bitcoin futures start in 2019. Any USD-M perpetual symbol works.";
export const BYBIT_MARKETS = BINANCE_MARKETS;
export const BYBIT_NOTE = "Real crypto prices from Bybit, free, no key needed. Bitcoin starts in 2020. Any USDT perpetual works. Use this to trade on Bybit.";
export const BITSTAMP_NOTE = "Real spot prices, free, no key needed, with over 10 years of Bitcoin. For testing and paper trading. Costs start at typical futures fees; Bitstamp itself charges more.";
/** Bitstamp repeats the last price with zero volume when nobody traded. Those are not trades, so they are left out and the gap stays a gap. */
export interface BitstampRow { timestamp: string; open: string; high: string; low: string; close: string; volume: string }
export const realTrades = (rows: BitstampRow[]) => rows.filter((r) => Number(r.volume) > 0).map((r) => ({ t: Number(r.timestamp) * 1000, o: +r.open, h: +r.high, l: +r.low, c: +r.close, v: +r.volume }));

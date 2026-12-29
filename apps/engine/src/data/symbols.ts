/** Markets offered by name for each source. Used by the server and by the app itself. */
import { BINANCE_MARKETS, BINANCE_NOTE, BITSTAMP_MARKETS, BITSTAMP_NOTE, BYBIT_MARKETS, BYBIT_NOTE, DEMO_SYMBOLS } from "@tp/core";

export const SYMBOLS: Record<string, { label: string; needsKey: boolean; note: string; symbols: { id: string; label: string }[] }> = {
  demo: { label: "Simulated markets", needsKey: false, note: "Random prices for learning the app. Results say nothing about real markets.", symbols: Object.entries(DEMO_SYMBOLS).map(([id, s]) => ({ id, label: s.label })) },
  bitstamp: { label: "Bitstamp, 10+ years", needsKey: false, note: BITSTAMP_NOTE, symbols: BITSTAMP_MARKETS },
  binance: { label: "Binance futures", needsKey: false, note: BINANCE_NOTE, symbols: BINANCE_MARKETS },
  bybit: { label: "Bybit", needsKey: false, note: BYBIT_NOTE, symbols: BYBIT_MARKETS },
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

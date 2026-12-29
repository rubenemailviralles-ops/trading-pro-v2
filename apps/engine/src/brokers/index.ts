import { config } from "../config";
import type { Connection } from "../connections";
import { AlpacaBroker } from "./alpaca";
import { BinanceBroker } from "./binance";
import type { Broker } from "./broker";
import { BybitBroker } from "./bybit";
import type { CtraderHub } from "./ctrader-link";
import { OandaBroker } from "./oanda";

export function makeBroker(c: Connection, ctrader: CtraderHub): Broker {
  switch (c.provider) {
    case "oanda": return new OandaBroker(c);
    case "alpaca": return new AlpacaBroker(c);
    case "ctrader": return ctrader.account({ env: c.env, accountId: Number(c.accountId), grantId: c.grantId });
    case "binance": return new BinanceBroker(c, fetch, { live: config.urls.binanceLive, demo: config.urls.binanceTest });
    case "bybit": return new BybitBroker(c, fetch, { live: config.urls.bybitLive, demo: config.urls.bybitDemo });
  }
}

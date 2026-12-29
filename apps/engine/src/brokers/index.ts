import type { Connection } from "../connections";
import { AlpacaBroker } from "./alpaca";
import { BinanceBroker } from "./binance";
import type { Broker } from "./broker";
import { OandaBroker } from "./oanda";

export function makeBroker(c: Connection): Broker {
  switch (c.provider) {
    case "oanda": return new OandaBroker(c);
    case "alpaca": return new AlpacaBroker(c);
    case "binance": return new BinanceBroker(c);
  }
}

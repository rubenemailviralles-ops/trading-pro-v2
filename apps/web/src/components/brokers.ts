import type { Connection } from "@/lib/api";

/** cTrader signs in on its own site, so it has a form of its own. */
export type KeyBroker = Exclude<Connection["provider"], "ctrader">;
export const BROKERS: Record<KeyBroker, { name: string; what: string; practice: string; help: string; fields: [string, string, boolean][] }> = {
  bybit: { name: "Bybit", what: "Crypto perpetuals", practice: "Demo", help: "In Bybit, switch to Demo Trading, open API and create a system-generated key with read and write access to contract orders and positions. Leave withdrawals off. The real account needs its own key. Use one-way mode, not hedge mode.", fields: [["keyId", "API key", false], ["secret", "Secret key", true]] },
  oanda: { name: "OANDA", what: "Forex, gold, indices", practice: "Practice", help: "In OANDA's account hub, open Manage API Access and generate a token. The account ID looks like 101-004-1234567-001. Practice and live use different tokens.", fields: [["accountId", "Account ID", false], ["token", "API token", true]] },
  binance: { name: "Binance futures", what: "Crypto perpetuals", practice: "Testnet", help: "Create an API key with futures trading allowed and withdrawals off. On your own server, also limit the key to the server's IP address. Testnet keys come from Binance's futures demo site.", fields: [["keyId", "API key", false], ["secret", "Secret key", true]] },
  alpaca: { name: "Alpaca", what: "US stocks and ETFs", practice: "Paper", help: "On Alpaca's dashboard, switch to the paper or live account, then generate an API key. Each account has its own pair.", fields: [["keyId", "Key ID", false], ["secret", "Secret key", true]] },
};
/** What a website may talk to. The rest refuse calls from web pages and need the Android app or a server. */
export const WEB_BROKERS: KeyBroker[] = ["oanda"];

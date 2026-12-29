import { join } from "node:path";
import { serve } from "@hono/node-server";
import { config, dataDir } from "./config";
import { Connections } from "./connections";
import { ctraderFeed, alpacaFeed, binanceFeed, bitstampFeed, bybitFeed, demoFeed, oandaFeed } from "./data/feeds";
import { Headlines } from "./data/headlines";
import { DataService } from "./data/service";
import { Db } from "./db";
import { Manager } from "./live/manager";
import { Notifier } from "./notify/notifier";
import { createServer } from "./server";
import { Vault } from "./vault/vault";

const db = new Db(join(dataDir, "trading-pro.db"));
const vault = new Vault(config.masterKey);
const conns = new Connections(db, vault, config.ctrader);
const data = new DataService({ demo: demoFeed, binance: binanceFeed(), bitstamp: bitstampFeed(), bybit: bybitFeed(), oanda: oandaFeed(conns), alpaca: alpacaFeed(conns), ctrader: ctraderFeed(conns) }, join(dataDir, "bars"));
const notify = new Notifier(db, vault);
const manager = new Manager(db, data, conns, notify, config.allowLive);

const server = serve({ fetch: createServer({ headlines: new Headlines(fetch, config.headlineFeeds), db, data, conns, notify, manager, ...config }).fetch, hostname: config.host, port: config.port }, () => {
  console.log(`Engine on http://${config.host}:${config.port}. Real-money trading is ${config.allowLive ? "ENABLED" : "off"}.`);
  // Resume only once the port is ours: a second engine started by accident must not trade as well.
  manager.restore();
  // Build the default simulated market now, so the first strategy opens without a wait.
  setTimeout(() => void demoFeed.bars("SIM-NAS100", "15m", Date.now() - 86_400_000, Date.now()), 50);
});
server.on("error", (e: NodeJS.ErrnoException) => {
  console.error(e.code === "EADDRINUSE" ? `Port ${config.port} is taken. Is the engine already running?` : e.message);
  process.exit(1);
});
for (const sig of ["SIGINT", "SIGTERM"] as const) process.on(sig, () => { manager.shutdown(); server.close(); db.close(); process.exit(0); });

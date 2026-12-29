import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const root = resolve(dirname(fileURLToPath(import.meta.url)), "../../..");
for (const f of [".env.local", ".env"]) if (existsSync(join(root, f))) process.loadEnvFile(join(root, f));

const env = process.env;
export const dataDir = resolve(root, env.DATA_DIR ?? "data");
mkdirSync(dataDir, { recursive: true, mode: 0o700 });

/** Uses the environment variable, or creates a random secret once and keeps it in an owner-only file. */
function secret(name: string, file: string): string {
  const v = env[name];
  if (v) return v;
  const path = join(dataDir, file);
  if (!existsSync(path)) writeFileSync(path, randomBytes(32).toString("hex"), { mode: 0o600 });
  return readFileSync(path, "utf8").trim();
}

export const config = {
  host: env.ENGINE_HOST ?? "127.0.0.1",
  port: Number(env.ENGINE_PORT ?? 4100),
  token: secret("ENGINE_TOKEN", "engine.token"),
  masterKey: secret("MASTER_KEY", "master.key"),
  /** Real-money orders stay impossible until this is switched on deliberately. */
  allowLive: env.ALLOW_LIVE_TRADING === "true",
  publicUrl: env.PUBLIC_WEBHOOK_URL?.replace(/\/$/, "") ?? "",
  anthropicKey: env.ANTHROPIC_API_KEY ?? "",
  aiModel: env.AI_MODEL ?? "claude-sonnet-5-6",
  ctrader: {
    demo: env.CTRADER_DEMO_URL ?? "wss://demo.ctraderapi.com:5036", live: env.CTRADER_LIVE_URL ?? "wss://live.ctraderapi.com:5036",
    token: env.CTRADER_TOKEN_URL ?? "https://openapi.ctrader.com/apps/token",
  },
  ctraderSignIn: env.CTRADER_SIGNIN_URL ?? "https://id.ctrader.com/my/settings/openapi/grantingaccess/",
  /** For tests only. The normal list is in @tp/core. */
  headlineFeeds: env.HEADLINE_FEED ? [{ name: "Test feed", url: env.HEADLINE_FEED }] : undefined,
  urls: {
    binanceLive: env.BINANCE_LIVE_URL ?? "https://fapi.binance.com",
    bitstamp: env.BITSTAMP_URL ?? "https://www.bitstamp.net",
    binanceTest: env.BINANCE_TEST_URL ?? "https://demo-fapi.binance.com",
    bybitLive: env.BYBIT_LIVE_URL ?? "https://api.bybit.com",
    bybitDemo: env.BYBIT_DEMO_URL ?? "https://api-demo.bybit.com",
    alpacaFeed: env.ALPACA_FEED ?? "iex",
  },
};

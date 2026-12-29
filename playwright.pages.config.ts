import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig } from "@playwright/test";

/**
 * Tests the browser edition, alone and linked to a server. Build both first:
 *   NEXT_PUBLIC_BASE_PATH=/trading-pro-v2 npm run build:static && npm run build
 */
process.env.E2E_LINK_DATA ??= mkdtempSync(join(tmpdir(), "tp-link-"));
const env = { DATA_DIR: process.env.E2E_LINK_DATA, ENGINE_PORT: "4200", WEB_PORT: "3100", WEB_HOST: "127.0.0.1", APP_PASSWORD: "a-long-test-password", APP_ORIGINS: "http://localhost:4400", ALLOW_LIVE_TRADING: "false", ANTHROPIC_API_KEY: "", ENGINE_TOKEN: "", MASTER_KEY: "", BITSTAMP_URL: "http://127.0.0.1:4300", BINANCE_LIVE_URL: "http://127.0.0.1:4300", BYBIT_LIVE_URL: "http://127.0.0.1:4300", BINANCE_TEST_URL: "http://127.0.0.1:4300" };
export default defineConfig({
  testDir: "e2e", testMatch: /pages\.spec/, timeout: 240_000, workers: 1, reporter: "list",
  use: { storageState: { cookies: [], origins: [{ origin: "http://localhost:4400", localStorage: [{ name: "tp-mode", value: "full" }] }] }, baseURL: "http://localhost:4400", viewport: { width: 1440, height: 900 }, launchOptions: { executablePath: process.env.PW_CHROME, args: ["--no-proxy-server"] } },
  webServer: [
    { command: "npx tsx e2e/static-server.ts", url: "http://localhost:4400/trading-pro-v2/" },
    { command: "npx tsx e2e/fake-binance.ts", url: "http://127.0.0.1:4300/health", env },
    { command: "npx tsx e2e/fake-bybit.ts", url: "http://127.0.0.1:4320/health" },
    { command: "npx tsx e2e/fake-ctrader.ts", url: "http://127.0.0.1:4310/health", env },
    { command: "npm start", url: "http://localhost:3100/login", env, timeout: 60_000 },
  ],
});

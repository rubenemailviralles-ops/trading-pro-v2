import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { defineConfig, devices } from "@playwright/test";

// A fresh database per run, on its own ports, against a fake exchange. Your real data is never touched.
process.env.E2E_DATA ??= mkdtempSync(join(tmpdir(), "tp-e2e-"));
const env = { DATA_DIR: process.env.E2E_DATA, ENGINE_PORT: "4200", WEB_PORT: "3100", WEB_HOST: "127.0.0.1", APP_PASSWORD: "", ALLOW_LIVE_TRADING: "false", ANTHROPIC_API_KEY: "", ENGINE_TOKEN: "", MASTER_KEY: "", BITSTAMP_URL: "http://127.0.0.1:4300", BINANCE_LIVE_URL: "http://127.0.0.1:4300", BYBIT_LIVE_URL: "http://127.0.0.1:4300", BINANCE_TEST_URL: "http://127.0.0.1:4300", CTRADER_DEMO_URL: "ws://127.0.0.1:4310/demo", CTRADER_LIVE_URL: "ws://127.0.0.1:4310/live", CTRADER_TOKEN_URL: "http://127.0.0.1:4310/apps/token", CTRADER_SIGNIN_URL: "http://127.0.0.1:4310/signin", HEADLINE_FEED: "http://127.0.0.1:4300/rss" };
const use = { baseURL: "http://localhost:3100", timezoneId: "Africa/Johannesburg", launchOptions: { executablePath: process.env.PW_CHROME, args: ["--no-proxy-server"] } };

export default defineConfig({
  testDir: "e2e", timeout: 180_000, workers: 1, fullyParallel: false, reporter: "list", use: { storageState: { cookies: [], origins: [{ origin: "http://localhost:3100", localStorage: [{ name: "tp-mode", value: "full" }] }] }, ...use, trace: "retain-on-failure" },
  webServer: [
    { command: "npx tsx e2e/fake-binance.ts", url: "http://127.0.0.1:4300/health", env },
    { command: "npx tsx e2e/fake-ctrader.ts", url: "http://127.0.0.1:4310/health", env },
    { command: "npm start", url: "http://localhost:3100/api/engine/status", env, timeout: 60_000 },
  ],
  projects: [
    { name: "desktop", testMatch: /(app|simple|studio)\.spec/, use: { viewport: { width: 1440, height: 900 } } },
    { name: "devices", testMatch: /devices\.spec/, use: { ...devices["Pixel 7"] } },
  ],
});

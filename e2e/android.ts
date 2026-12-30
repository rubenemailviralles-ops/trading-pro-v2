/**
 * Runs the Android app on an emulator against a pretend Bybit and checks the one thing it exists for: trading goes on
 * with the phone locked and asleep, after Android kills the app, and after the phone restarts.
 * At the end it updates the app to a second version, the way a person would.
 *   node --import tsx e2e/android.ts path/to/version-1.apk path/to/version-2.apk
 */
import { execFileSync, spawn } from "node:child_process";
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { createServer } from "node:http";
import WebSocket from "ws";

const APP = "pro.trading.app", KEY = "demo-key-1234", SECRET = "demo-secret", PIN = "482913x", shots = "test-results/android";
mkdirSync(shots, { recursive: true });
const adb = (...a: string[]) => execFileSync("adb", a, { encoding: "utf8", maxBuffer: 5e7, timeout: 90_000 }).trim();
const sh = (c: string) => adb("shell", c), tryAdb = (...a: string[]) => { try { return adb(...a); } catch { return ""; } };
const wait = (ms: number) => new Promise((r) => setTimeout(r, ms)), log = (...x: unknown[]) => console.log(new Date().toISOString().slice(11, 19), ...x);
function check(ok: unknown, what: string): void { log(ok ? "  ok " : "FAIL ", what); if (!ok) throw new Error(what); }
async function until<T>(what: string, f: () => Promise<T> | T, ms = 60_000): Promise<NonNullable<T>> {
  const end = Date.now() + ms; let err: unknown;
  while (Date.now() < end) { try { const x = await f(); if (x) return x as NonNullable<T>; } catch (e) { err = e; } await wait(1000); }
  throw new Error(`Timed out: ${what}${err ? ` (${(err as Error).message})` : ""}`);
}
interface State { orders: { side: string; stopLoss?: string; avgPrice: string; at: number; reduceOnly?: boolean }[]; size: number; stopLoss: string; polls: number[]; hosts: string[]; echoes: { method: string; body: string }[] }
const state = async () => (await (await fetch("http://127.0.0.1:4320/state")).json()) as State;
const pid = () => tryAdb("shell", `pidof ${APP}`).split(/\s+/)[0];
const shot = (n: string) => { try { writeFileSync(`${shots}/${n}.png`, execFileSync("adb", ["exec-out", "screencap", "-p"], { maxBuffer: 5e7 })); } catch { /* only for looking at */ } };

/** Talks to the app's page the way Chrome's inspector does. */
async function page() {
  const p = await until("the app's page", pid);
  tryAdb("forward", "--remove", "tcp:9333"); adb("forward", "tcp:9333", `localabstract:webview_devtools_remote_${p}`);
  const t = await until("the page's inspector", async () => ((await (await fetch("http://127.0.0.1:9333/json")).json()) as { url: string; webSocketDebuggerUrl: string }[]).find((x) => x.url.includes("/trading-pro-v2/")));
  const ws = new WebSocket(t.webSocketDebuggerUrl); await new Promise((ok, no) => { ws.once("open", ok); ws.once("error", no); });
  let n = 0;
  const run = <T,>(code: string) => new Promise<T>((ok, no) => {
    const id = ++n, timer = setTimeout(() => no(new Error("The page did not answer")), 30_000);
    const on = (m: WebSocket.RawData) => { const r = JSON.parse(String(m)) as { id: number; result?: { result: { value: T }; exceptionDetails?: { exception?: { description?: string } } } }; if (r.id !== id) return; ws.off("message", on); clearTimeout(timer); if (r.result?.exceptionDetails) no(new Error(r.result.exceptionDetails.exception?.description)); else ok(r.result!.result.value); };
    ws.on("message", on); ws.send(JSON.stringify({ id, method: "Runtime.evaluate", params: { expression: code, awaitPromise: true, returnByValue: true, userGesture: true } }));
  });
  const press = (text: string) => until(`button "${text}"`, () => run<boolean>(`(() => { const b = [...document.querySelectorAll("button,a")].reverse().find((x) => x.textContent.trim().startsWith(${JSON.stringify(text)}) && !x.disabled); b?.click(); return !!b; })()`), 40_000);
  const fill = (label: string, v: string) => until(`field "${label}"`, () => run<boolean>(`(() => { const l = [...document.querySelectorAll("label")].reverse().find((x) => x.textContent.trim().startsWith(${JSON.stringify(label)})); const i = l && (l.control ?? l.querySelector("input")); if (!i) return false; Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(i, ${JSON.stringify(v)}); i.dispatchEvent(new Event("input", { bubbles: true })); return true; })()`), 40_000);
  const sees = (text: string, ms = 40_000) => until(`text "${text}"`, () => run<boolean>(`document.body.innerText.includes(${JSON.stringify(text)})`), ms);
  return { run, press, fill, sees, close: () => ws.close() };
}
const gaps = (t: number[], from: number, to: number) => { const x = [from, ...t.filter((v) => v > from && v < to), to]; return Math.max(...x.slice(1).map((v, i) => v - x[i])) / 1000; };
const tunnel = () => { adb("reverse", "tcp:4400", "tcp:4400"); adb("reverse", "tcp:4320", "tcp:4320"); adb("reverse", "tcp:4330", "tcp:4330"); };
/** Answers like GitHub's release page. Nothing newer exists until the update is tested. */
let newest = 1;
createServer((q, r) => {
  if (q.url === "/releases/latest") { r.writeHead(302, { location: `http://localhost:4330/releases/tag/android-${newest}` }); return r.end(); }
  if (q.url === "/releases/download/android-2/Trading-Pro.apk") { const b = readFileSync(process.argv[3]); r.writeHead(200, { "content-length": b.length }); return r.end(b); }
  r.writeHead(404); r.end();
}).listen(4330, "127.0.0.1");
/** Presses a button of Android itself, outside the page. */
const tap = (name: RegExp) => until(`Android's button ${name}`, () => {
  sh("uiautomator dump /sdcard/w.xml"); const x = sh("cat /sdcard/w.xml");
  for (const [n] of x.matchAll(/<node [^>]*>/g)) { const t = /text="([^"]*)"/.exec(n)?.[1] ?? "", b = /bounds="\[(\d+),(\d+)\]\[(\d+),(\d+)\]"/.exec(n); if (b && name.test(t) && n.includes('clickable="true"')) { sh(`input tap ${(+b[1] + +b[3]) / 2 | 0} ${(+b[2] + +b[4]) / 2 | 0}`); return true; } }
  return false;
}, 90_000);
const installed = (k: string) => new RegExp(`${k}=(\\S+( [\\d:]+)?)`).exec(sh(`dumpsys package ${APP}`))?.[1].replace(/ minSdk.*/, "");

const servers = ["e2e/static-server.ts", "e2e/fake-bybit.ts"].map((f) => spawn("npx", ["tsx", f], { stdio: "inherit", detached: true }));
async function main() {
  await until("the test servers", async () => (await fetch("http://127.0.0.1:4400/trading-pro-v2/")).ok && (await fetch("http://127.0.0.1:4320/health")).ok);
  tunnel(); adb("install", "-r", "-g", process.argv[2]);
  log("WebView", sh("dumpsys webviewupdate | grep -m1 'Current WebView'"), "Android", sh("getprop ro.build.version.release"));
  // What the person allows with the two buttons under Connections.
  sh(`dumpsys deviceidle whitelist +${APP}`);
  sh(`am start -W -n ${APP}/.MainActivity`);
  let p = await page();
  await p.sees("Systems"); shot("1-home");

  log("The bridge");
  // The page sets up its side of the bridge while loading; asking earlier loses the answer.
  await until("the engine in the page", () => p.run<boolean>("!!window.__tpPulse && !!window.__tpHttp && document.readyState === 'complete'")); await wait(2000);
  const call = (url: string, method: string) => p.run<string>(`new Promise((ok) => { const was = window.__tpHttp, id = 900000 + Math.random() * 1000 | 0; window.__tpHttp = (r) => { if (r.id === id) { window.__tpHttp = was; ok(r.error ?? r.status + r.body); } else was?.(r); }; TPNative.http(id, JSON.stringify({ url: ${JSON.stringify(url)}, method: ${JSON.stringify(method)}, headers: {}, body: ${method === "GET" || method === "DELETE" ? "null" : '"x=1"'} })); })`);
  for (const m of ["GET", "POST", "PUT", "PATCH", "DELETE"]) { const r = await call("https://paper-api.alpaca.markets/echo", m); check(r.startsWith("200") && r.includes(`"${m}"`), `${m} reaches a broker`); }
  for (const u of ["https://example.com/echo", "http://api.bybit.com/echo", "https://api.bybit.com@example.com/echo", "https://api.bybit.com:8443/echo"]) check((await call(u, "GET")) === "This address isn't allowed", `${u} is refused`);
  check((await state()).hosts.join() === "paper-api.alpaca.markets", "only the allowed broker was called");

  log("Connecting Bybit with a PIN");
  await p.run("location.href = '/trading-pro-v2/connections/'"); await wait(2000); p.close(); p = await page();
  await p.sees("Trade from this app"); await p.sees("with the screen locked");
  await p.fill("Choose a PIN", PIN); await p.fill("Type it again", PIN); await p.press("Set PIN");
  await p.press("Connect Bybit"); await p.fill("API key", KEY); await p.fill("Secret key", "wrong"); await p.press("Check and connect"); await p.sees("The secret key is wrong"); shot("2-wrong-key");
  await p.fill("Secret key", SECRET); await p.press("Check and connect"); await p.sees("Balance 50,000 USDT"); await p.sees("ends in 1234"); shot("3-connected");
  for (const b of ["Connect OANDA", "Connect Binance", "Connect Alpaca", "Connect cTrader"]) await p.sees(b);
  const stored = await p.run<string>("JSON.stringify({ ...localStorage })"); check(!stored.includes(SECRET) && !stored.includes(KEY) && !stored.includes(PIN), "no key or PIN is readable in storage");
  check(!sh(`run-as ${APP} cat shared_prefs/shell.xml`).includes(SECRET), "nor in the app's own files");

  log("Starting a strategy, then loading the page again: no PIN needed");
  // It enters when a minute ends, so start early in one: the phone must be asleep before the first trade.
  await until("a new minute", () => Date.now() % 60_000 > 2000 && Date.now() % 60_000 < 15_000, 70_000);
  await p.run(`(() => { const c = JSON.parse(localStorage.getItem("tp:keys")).list[0].id; localStorage.setItem("tp:deployment:lock-test-0001", JSON.stringify({ group: null, id: "lock-test-0001", strategyId: null, name: "Lock test", script: 'strategy "Always long"\\nlong when close > 0\\nstop 5%\\nrisk 1%\\n', mode: "script", hookToken: null, source: "bybit", symbol: "BTCUSDT", tf: "1m", costs: { commissionBps: 5.5, slippageBps: 1 }, connectionId: c, env: "practice", riskPct: 1, maxDailyLossR: 3, expected: null, status: "running", startedAt: Date.now(), startEquity: 10000, state: { pos: null, qty: 0, ref: null, pending: null, lastBar: 0, equity: 10000, seq: 0 } })); location.href = "/trading-pro-v2/live/"; })()`);
  await until("the first price check", async () => (await state()).polls.length > 0);
  await until("the permanent notification", () => sh("dumpsys notification --noredact").includes("1 strategy running")); shot("4-running");

  log("Locking the phone, pulling the charger and forcing deep sleep");
  // Notes when timers, the phone's pulse or a request run late, to tell them apart if a gap ever shows up.
  await wait(3000); p.close(); p = await page();
  await p.run(`(() => { const w = (window.__slow = []), t0 = Date.now(), note = (k, ms) => ms > 6000 && w.length < 60 && w.push(k + "@" + Math.round((Date.now() - t0) / 1000) + ":" + (ms / 1000).toFixed(1)); let a = Date.now(), b = a; setInterval(() => { note("timer", Date.now() - a); a = Date.now(); }, 1000); const pulse = window.__tpPulse; window.__tpPulse = () => { note("pulse", Date.now() - b); b = Date.now(); pulse(); }; const http = window.__tpHttp, sent = new Map(), go = TPNative.http.bind(TPNative); window.__tpHttp = (r) => { http(r); }; })()`);
  p.close(); sh("input keyevent KEYCODE_HOME"); await wait(1000); sh("input keyevent KEYCODE_SLEEP"); sh("dumpsys battery unplug"); await wait(2000);
  log(sh("dumpsys deviceidle force-idle")); const asleep = Date.now();
  check(sh("dumpsys power | grep -m1 mWakefulness=").match(/Asleep|Dozing/), "the screen is off"); check(sh("dumpsys deviceidle get deep") === "IDLE", "the phone is in deep sleep");
  const o = await until("an order while locked", async () => { const s = await state(); return s.orders.length ? s : null; }, 150_000);
  check(o.orders[0].at > asleep, `the trade opened ${Math.round((o.orders[0].at - asleep) / 1000)} s after locking`);
  check(Math.abs(Number(o.orders[0].stopLoss) / Number(o.orders[0].avgPrice) - 0.95) < 0.01, "its stop went in with the order");
  await wait(600_000);
  { const x = (await state()).polls.filter((v) => v > asleep); x.push(Date.now()); log("   slow moments, seconds after locking:", x.flatMap((v, i) => (i && v - x[i - 1] > 7000 ? [`${Math.round((x[i - 1] - asleep) / 1000)}+${((v - x[i - 1]) / 1000).toFixed(1)}`] : [])).join(" ") || "none", `(${x.length} checks)`); }
  { const q = await page(); log("   page", await q.run("JSON.stringify({ seen: document.visibilityState, events: JSON.parse(localStorage.getItem('tp:events') ?? '[]').slice(0, 5).map((e) => e.title + ': ' + e.body), slow: window.__slow })")); q.close(); }
  const s1 = await state(), gap = gaps(s1.polls, asleep, Date.now()); check(sh("dumpsys deviceidle get deep") === "IDLE", "still in deep sleep"); check(gap < 12, `checked the price all through ten minutes of sleep, longest gap ${gap.toFixed(1)} s`);
  check(s1.orders.length === 1, "one trade, not two");
  check(sh("dumpsys notification --noredact").includes("long BTCUSDT"), "the notification shows the open trade");

  log("Android kills the app"); const old = pid(); sh(`run-as ${APP} kill -9 ${old}`); const killed = Date.now();
  await until("the app to come back by itself", async () => { const n = pid(); return n && n !== old && (await state()).polls.at(-1)! > killed + 1000; }, 180_000); log(`   back after ${Math.round((Date.now() - killed) / 1000)} s`);
  await wait(75_000); check((await state()).orders.length === 1, "it picked up the open trade and opened no second one");

  log("The phone restarts"); adb("reboot"); await wait(10_000); adb("wait-for-device"); await until("the phone to start", () => tryAdb("shell", "getprop sys.boot_completed") === "1", 240_000); const booted = Date.now(); tunnel();
  await until("trading to continue without opening the app", async () => (await state()).polls.at(-1)! > booted, 240_000); log(`   back ${Math.round((Date.now() - booted) / 1000)} s after starting up`);
  await wait(420_000); { const s = await state(), g = gaps(s.polls, booted + 60_000 > s.polls.find((v) => v > booted)! ? booted + 60_000 : s.polls.find((v) => v > booted)!, Date.now()); check(s.orders.length === 1, "still the same single trade"); check(g < 15, `and kept checking for seven minutes, longest gap ${g.toFixed(1)} s`); }

  log("A new version of the app, with a trade open"); sh("input keyevent KEYCODE_WAKEUP"); sh("wm dismiss-keyguard"); await wait(1500);
  const first = installed("firstInstallTime"); check(installed("versionCode") === "1", "version 1 is installed");
  // The person allows this once, on a screen Android opens by itself.
  sh(`appops set ${APP} REQUEST_INSTALL_PACKAGES allow`); newest = 2; sh(`am force-stop ${APP}`); sh(`am start -W -n ${APP}/.MainActivity`);
  await wait(4000); shot("5-update"); await tap(/^update$/i); await wait(3000); shot("6-install"); await tap(/^(update|install)$/i);
  await until("the new version", () => installed("versionCode") === "2", 120_000); const updated = Date.now(); check(installed("firstInstallTime") === first, "it was updated, not installed from scratch");
  await until("trading to continue after the update without opening the app", async () => (await state()).polls.at(-1)! > updated + 1000, 180_000); log(`   back ${Math.round((Date.now() - updated) / 1000)} s after the update`);
  check((await state()).orders.length === 1, "still one trade");

  log("A new version of the site: it arrives on the way back into the app"); sh(`am start -W -n ${APP}/.MainActivity`); await wait(3000); p = await page(); await p.sees("Systems");
  sh("input keyevent KEYCODE_HOME"); await wait(6000); await p.run("window.__old = true"); const v = "apps/web/.next-static/version.json", was = readFileSync(v, "utf8");
  await wait(16_000); writeFileSync(v, JSON.stringify({ build: "newer" })); sh(`am start -W -n ${APP}/.MainActivity`);
  p.close(); await until("the page to load again", async () => { const q = await page(); try { return !(await q.run<boolean>("!!window.__old")); } finally { q.close(); } }, 60_000); check(true, "the page replaced itself"); writeFileSync(v, was);

  log("Opening the app and stopping"); sh("input keyevent KEYCODE_WAKEUP"); sh("wm dismiss-keyguard"); await wait(1500); sh(`am start -W -n ${APP}/.MainActivity`); p = await page();
  await p.run("location.href = '/trading-pro-v2/live/'"); await wait(3000); p.close(); p = await page(); await p.sees("Lock test"); check(!(await p.run<string>("document.body.innerText")).includes("Enter PIN"), "no PIN asked on the way in"); await p.sees("Open at your broker"); shot("5-live");
  await p.press("Close and stop everything"); await wait(1000); await p.press("Close and stop everything"); await until("the trade to close", async () => (await state()).size === 0);
  await until("the service to end", () => !sh("dumpsys notification --noredact").includes("strategy running")); check(!sh(`dumpsys activity services ${APP}`).includes("isForeground=true"), "nothing keeps the phone awake once strategies stop"); p.close();
  log("Everything passed");
}
main().then(() => 0, (e: Error) => { console.error(e.message); shot("failed"); console.log(tryAdb("logcat", "-d", "-t", "400", "TradingPro:V", "chromium:I", "ActivityManager:W", "AndroidRuntime:E", "*:S").slice(-9000)); return 1; }).then((code) => { for (const s of servers) try { process.kill(-s.pid!); } catch { /* gone */ } process.exit(code); });

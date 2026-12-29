import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, expect, test } from "vitest";
import { APP, FakeCtrader } from "../../../e2e/fake-ctrader";
import type { CtraderAccount } from "../src/brokers/ctrader";
import { Connections } from "../src/connections";
import { Db } from "../src/db";
import { UncertainError } from "../src/http";
import { Vault } from "../src/vault/vault";

const open: { stop(): void }[] = [];
afterEach(() => { for (const x of open.splice(0)) x.stop(); });
async function rig() {
  const f = await new FakeCtrader().start(), dir = mkdtempSync(join(tmpdir(), "tp-")), file = join(dir, "t.db"), db = new Db(file), conns = new Connections(db, new Vault("x".repeat(40)), f.urls());
  open.push({ stop: () => { conns.ctrader.reset(); f.stop(); } });
  conns.setCtraderApp(APP);
  const { grantId, accounts } = await conns.ctraderSignIn("one-minute-code", "https://me/ctrader"), a = conns.ctrader.account({ env: "practice", accountId: 501, grantId });
  const link = () => conns.add({ provider: "ctrader", env: "practice", label: "Demo", accountId: "501", grantId, login: "9001" });
  return { f, db, file, conns, grantId, accounts, a, link };
}
const long = (x: Partial<Parameters<CtraderAccount["open"]>[0]> = {}) => ({ symbol: "EURUSD", side: "long" as const, qty: 10_000, stop: 1.095, target: 1.12, clientId: "tp-1", ...x });

test("sign-in: accounts come from cTrader, secrets are unreadable on disk, a wrong secret is explained", async () => {
  const x = await rig(); x.link();
  expect(x.accounts).toEqual([{ accountId: 501, env: "practice", login: "9001", broker: "FakeBroker", connected: false }, { accountId: 502, env: "live", login: "9002", broker: "FakeBroker", connected: false }]);
  expect((await x.conns.ctraderAccount(x.grantId, "502")).env).toBe("live"); await expect(x.conns.ctraderAccount(x.grantId, "777")).rejects.toThrow(/not part of this sign-in/);
  const raw = readFileSync(x.file, "latin1") + readFileSync(`${x.file}-wal`, "latin1");
  for (const s of [APP.clientSecret, "access-10", "refresh-10"]) expect(raw.includes(s), s).toBe(false);
  expect(JSON.stringify(x.conns.list())).not.toMatch(/access|refresh|secret/i);
  x.conns.setCtraderApp({ ...APP, clientSecret: "nope" }); await expect(x.conns.ctraderSignIn("one-minute-code", "https://me/ctrader")).rejects.toThrow(/refused the sign-in/);
  await expect(x.conns.ctrader.account({ env: "practice", accountId: 501, grantId: x.grantId }).account()).rejects.toThrow(/client ID and secret/);
});
test("signing in again moves connected accounts to the new sign-in", async () => {
  const x = await rig(), c = x.link(); x.f.tokens.clear();
  const again = await x.conns.ctraderSignIn("one-minute-code", "https://me/ctrader"), full = x.conns.get(c.id);
  expect(again.accounts[0].connected).toBe(true); expect(full.provider === "ctrader" && full.grantId).toBe(again.grantId); expect(x.db.secrets("ctrader-grant")).toHaveLength(1);
});
test("the sign-in is renewed early, once, stored, and trading carries on", async () => {
  const x = await rig(); await x.a.account();
  const vault = new Vault("x".repeat(40)), g = vault.open<{ refreshToken: string; accessToken: string }>(x.grantId, x.db.secrets("ctrader-grant")[0].sealed);
  x.db.saveSecret(x.grantId, "ctrader-grant", {}, vault.seal(x.grantId, { ...g, expiresAt: Date.now() + 86_400_000 })); x.f.cut(); await new Promise((r) => setTimeout(r, 50));
  await Promise.all([x.a.account(), x.a.account()]);
  expect(x.f.log.filter((t) => t === 2173)).toHaveLength(1);
  const now = vault.open<{ refreshToken: string; expiresAt: number }>(x.grantId, x.db.secrets("ctrader-grant")[0].sealed); expect(now.refreshToken).not.toBe(g.refreshToken); expect(now.expiresAt).toBeGreaterThan(Date.now() + 25 * 86_400_000);
});
test("equity counts open trades, and size converts the quote currency", async () => {
  const x = await rig(); expect(await x.a.account()).toEqual({ equity: 50_000, balance: 50_000, currency: "USD" });
  // $500 over 50 pips on a dollar-quoted pair is 100,000 units.
  expect(await x.a.size("EURUSD", 500, 0.005)).toBe(100_000); expect(await x.a.size("eurusd", 1, 0.005)).toBe(0);
  // 0.5 yen a unit, at 150: rounded down to the 1,000-unit step.
  expect(await x.a.size("USDJPY", 500, 0.5)).toBe(150_000);
  await x.a.open(long()); x.f.move(1, 1.099); expect((await x.a.account()).equity).toBeCloseTo(50_000 - 10_000 * 0.0011, 1);
  expect((await x.a.symbols()).map((s) => s.id)).toEqual(["EURUSD", "USDJPY", "BTCUSD", "US_500_cash"]); expect(await x.a.size("US_500_cash", 100, 10)).toBe(10);
});
for (const names of [false, true]) test(`entry: never without a stop, then set to the exact prices${names ? " (enums sent as names)" : ""}`, async () => {
  const x = await rig(); x.f.stringEnums = names; const r = await x.a.open(long());
  expect(r).toMatchObject({ price: 1.1001, qty: 10_000 }); expect(x.f.orders[0].relativeStopLoss).toBe(510); expect(x.f.orders[0].stopLoss).toBeUndefined();
  expect(x.f.positions[0]).toMatchObject({ stopLoss: 1.095, takeProfit: 1.12, volume: 1_000_000 });
  await x.a.moveStop(r.ref, 1.0987654); expect(x.f.positions[0]).toMatchObject({ stopLoss: 1.09877, takeProfit: 1.12 });
  const s = await x.a.open(long({ side: "short", symbol: "USDJPY", stop: 150.5, target: null, clientId: "tp-2" })); expect(x.f.positions[1]).toMatchObject({ side: 2, stopLoss: 150.5 }); expect((await x.a.close(s.ref)).price).toBeCloseTo(150.01);
});
test("a refused stop closes the trade at once; a refused order opens nothing", async () => {
  const x = await rig(); x.f.refuse[2110] = "TRADING_BAD_STOPS"; await expect(x.a.open(long())).rejects.toThrow(/closed at once/); expect(x.f.positions).toHaveLength(0);
  x.f.refuse[2106] = "NOT_ENOUGH_MONEY"; await expect(x.a.open(long())).rejects.toThrow(/free margin/); expect(x.f.positions).toHaveLength(0);
  await expect(x.a.open(long({ stop: 1.2 }))).rejects.toThrow(/already past the stop/); expect(x.f.orders).toHaveLength(1);
});
test("lost reply: the order is found by its label, protected, and never repeated", async () => {
  const x = await rig(); await x.a.account(); await x.a.size("EURUSD", 1, 1); x.f.dropAfter = 2106;
  const p = x.a.open(long()); setTimeout(() => x.f.cut(), 300); await expect(p).rejects.toBeInstanceOf(UncertainError);
  x.f.dropAfter = null; expect(x.f.positions[0].takeProfit).toBeUndefined();
  expect(await x.a.recover(long())).toMatchObject({ price: 1.1001, qty: 10_000 }); expect(x.f.positions[0]).toMatchObject({ stopLoss: 1.095, takeProfit: 1.12 });
  expect(await x.a.recover(long({ clientId: "other" }))).toBeNull(); expect(x.f.orders).toHaveLength(1);
  // It was stopped out before anyone looked: still found, and closed at its real price.
  x.f.move(1, 1.09); const r = await x.a.recover(long()); expect(r).not.toBeNull(); expect(await x.a.status(r!.ref)).toMatchObject({ open: false, price: 1.09 });
});
test("partials and adds keep one position with its stop, and their lost replies are found", async () => {
  const x = await rig(), r = await x.a.open(long()), leg = (kind: "take" | "add", qty: number, before: number, clientId: string) => ({ kind, side: "long" as const, qty, stop: 1.095, target: 1.12, clientId, before });
  x.f.move(1, 1.105); expect(await x.a.leg(r.ref, leg("take", 5_400, 10_000, "a"))).toMatchObject({ price: 1.105, qty: 5_000 });
  expect(await x.a.leg(r.ref, leg("take", 500, 5_000, "b"))).toMatchObject({ qty: 0 }); expect(await x.a.leg(r.ref, leg("take", 5_000, 5_000, "c"))).toMatchObject({ qty: 0 });
  const added = await x.a.leg(r.ref, leg("add", 3_000, 5_000, "d")); expect(added.qty).toBe(3_000); expect(added.price).toBeCloseTo(1.1051); expect(x.f.positions).toHaveLength(1); expect(x.f.positions[0]).toMatchObject({ volume: 800_000, stopLoss: 1.095, takeProfit: 1.12 });
  expect((await x.a.recoverLeg(r.ref, leg("add", 3_000, 5_000, "d")))?.qty).toBe(3_000); expect(await x.a.recoverLeg(r.ref, leg("take", 3_000, 8_000, "e"))).toBeNull();
  expect(await x.a.status(r.ref)).toEqual({ open: true }); x.f.move(1, 1.094); expect(await x.a.status(r.ref)).toMatchObject({ open: false, price: 1.094 });
});
test("a part-filled order is managed at the size that really filled", async () => {
  const x = await rig(); x.f.partial = true; expect(await x.a.open(long())).toMatchObject({ qty: 9_000 }); expect(x.f.positions[0].stopLoss).toBe(1.095);
});
test("an account that merges trades refuses to touch a position that isn't ours", async () => {
  const x = await rig(); x.f.netted = true; await x.a.open(long()); await expect(x.a.open(long({ clientId: "tp-9" }))).rejects.toThrow(/already holds/);
});
test("history: complete across cTrader's limits, 4-hour bars on UTC, nothing invented for closed hours", async () => {
  const x = await rig(), T0 = Date.UTC(2026, 0, 5), H = 3_600_000;
  // Closed from hour 100 to 148, like a weekend.
  x.f.bars = (_s, p, from, to) => { const ms = p === 5 ? 300_000 : H, out = []; for (let t = Math.ceil(from / ms) * ms; t <= to; t += ms) { const h = (t - T0) / H; if (h >= 100 && h < 148) continue; const o = 1 + (((t - T0) / ms) % 50) / 1000; out.push({ t, o, h: o + 0.0005, l: o - 0.0005, c: o + 0.0002, v: 7 }); } return out; };
  const m5 = await x.a.bars("EURUSD", "5m", T0, T0 + 20 * 24 * H); expect(m5).toHaveLength((20 * 24 - 48) * 12); expect(new Set(m5.map((b) => b.t)).size).toBe(m5.length); expect(m5[1]).toEqual({ t: T0 + 300_000, o: 1.001, h: 1.0015, l: 1.0005, c: 1.0012, v: 7 });
  const h4 = await x.a.bars("EURUSD", "4h", T0, T0 + 10 * 24 * H); expect(h4.every((b) => b.t % (4 * H) === 0)).toBe(true); expect(h4).toHaveLength(60 - 12); expect(h4[0]).toMatchObject({ o: 1, h: 1.0035, l: 0.9995, c: 1.0032, v: 28 });
}, 30_000);
test("running strategies see every tick without asking for history each time", async () => {
  const x = await rig(), now = Date.now(), m = Math.floor(now / 60_000) * 60_000;
  x.f.bars = (_s, _p, from, to) => { const out = []; for (let t = Math.ceil(from / 60_000) * 60_000; t <= Math.min(to, m); t += 60_000) out.push({ t, o: 1.1, h: 1.1, l: 1.1, c: 1.1, v: 1 }); return out; };
  await x.a.live("EURUSD", "1m", m - 600_000, now + 1); const asked = x.f.log.filter((t) => t === 2137).length;
  x.f.move(1, 1.107); x.f.move(1, 1.093); x.f.move(1, 1.101); await new Promise((r) => setTimeout(r, 60));
  const b = (await x.a.live("EURUSD", "1m", m - 600_000, Date.now() + 1)).at(-1)!;
  if (Math.floor(Date.now() / 60_000) * 60_000 === m) { expect(b).toMatchObject({ h: 1.107, l: 1.093, c: 1.101 }); expect(x.f.log.filter((t) => t === 2137)).toHaveLength(asked); }
});

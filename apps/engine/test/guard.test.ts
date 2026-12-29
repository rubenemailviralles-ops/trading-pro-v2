import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { compile, type Bar } from "@tp/core";
import type { Broker, OpenRequest, TradeStatus } from "../src/brokers/broker";
import { Db, type DeploymentRow } from "../src/db";
import { Guard, Guards, guardKey, guardView, levels, type GuardConfig, type GuardRow } from "../src/live/guard";
import { Runner } from "../src/live/runner";
import { Notifier } from "../src/notify/notifier";
import { Vault } from "../src/vault/vault";

const H = 3_600_000, ftmo: GuardConfig = { size: 100_000, dailyPct: 5, maxPct: 10, drawdown: "static", tz: "Europe/Prague", stopAt: 0.8 };
function rig(config: GuardConfig, state: GuardRow["state"] = null) {
  const acc = { equity: config.size, balance: config.size }, said: string[] = [], saved: GuardRow[] = [];
  let atRisk = 0;
  const make = (row: GuardRow) => new Guard(row, { account: async () => ({ ...acc }), exposure: () => atRisk, save: (r) => void saved.push(structuredClone(r)), emit: (k, t) => void said.push(`${k}: ${t}`) }, 0);
  return { acc, said, saved, make, g: make({ key: "k", label: "FTMO", config, state }), risk: (x: number) => { atRisk = x; } };
}
// 22:00 UTC is midnight in Prague in summer, 23:00 in winter.
const T = Date.UTC(2026, 5, 10, 9);

describe("prop firm guard", () => {
  test("stops at the chosen share of the daily limit, and starts again at the firm's midnight", async () => {
    const x = rig(ftmo); await x.g.poll(T);
    x.acc.equity = 96_001; expect((await x.g.poll(T + H)).locked).toBeNull();
    x.acc.equity = 96_000; expect((await x.g.poll(T + 2 * H)).locked).toBe("day");
    // Recovering does not unlock it, and neither does UTC midnight's neighbour an hour too early.
    x.acc.equity = 99_000; x.acc.balance = 97_000; expect((await x.g.poll(T + 12.9 * H)).locked).toBe("day"); expect(await x.g.claim("a", 0.1, T + 12.9 * H)).toMatch(/today/);
    const s = await x.g.poll(T + 13.1 * H); expect(s.locked).toBeNull(); expect(s.dayStart).toBe(99_000);
    expect(x.said).toEqual(["warning: FTMO: stopped before the daily loss limit", "info: FTMO: trading again"]);
  });
  test("the total limit stays locked over midnight and restarts until it is reset", async () => {
    const x = rig(ftmo, { day: "2026-06-10", dayStart: 93_000, high: 100_000, equity: 93_000, at: 0, locked: null });
    x.acc.equity = 91_999; x.acc.balance = 91_999; expect((await x.g.poll(T)).locked).toBe("total");
    const again = x.make(x.saved.at(-1)!); x.acc.equity = 95_000; expect((await again.poll(T + 48 * H)).locked).toBe("total"); expect(await again.claim("a", 0.1, T + 48 * H)).toMatch(/this account/);
    again.reset(); expect((await again.poll(T + 49 * H)).locked).toBeNull();
  });
  test("a trailing limit follows the best day start, a static one does not", async () => {
    const at = async (drawdown: "static" | "trailing") => { const x = rig({ ...ftmo, drawdown }); await x.g.poll(T); x.acc.equity = x.acc.balance = 108_000; await x.g.poll(T + 24 * H); return levels(x.g.row.config, x.g.row.state!); };
    expect(await at("static")).toMatchObject({ totalStop: 92_000, totalLimit: 90_000 }); expect(await at("trailing")).toMatchObject({ totalStop: 100_000, totalLimit: 98_000 });
  });
  test("refuses a trade whose loss, added to every open stop, would pass the level", async () => {
    const x = rig(ftmo); await x.g.poll(T);
    x.risk(3_000); expect(await x.g.claim("a", 1, T + 1)).toBeNull(); expect(await x.g.claim("a", 1.01, T + 2)).toMatch(/past the guard's stop at 96,000/);
  });
  test("losses made while the app was off still count from the last known value", async () => {
    const x = rig(ftmo); await x.g.poll(T); x.acc.equity = x.acc.balance = 95_500;
    expect((await x.g.poll(T + 24 * H)).locked).toBe("day");
  });
  test("an unreadable account blocks trading instead of guessing", async () => {
    const x = rig(ftmo), g = new Guard(x.g.row, { account: async () => { throw new Error("offline"); }, exposure: () => 0, save: () => {}, emit: () => {} }, 0);
    await expect(g.claim("a", 1, T)).rejects.toThrow("offline");
    x.acc.equity = NaN; await expect(x.g.claim("a", 1, T)).rejects.toThrow(/could not be read/);
  });
  test("switching it on mid-day can count what was already lost", async () => {
    const x = rig(ftmo); x.g.configure("FTMO", ftmo, 99_000, T); x.acc.equity = x.acc.balance = 96_500; expect((await x.g.poll(T)).locked).toBeNull(); expect(guardView(x.g.row).dayStop).toBe(95_000);
  });
});

const ms = 60_000, T0 = Date.UTC(2025, 0, 6, 10), src = "long when close > 100.5 and close[1] < 100.5\nstop 2\ntarget 5R";
const bars = [...Array.from({ length: 400 }, (_, i): Bar => ({ t: T0 + i * ms, o: 100, h: 100.1, l: 99.9, c: 100, v: 1 })), ...([[100, 101, 100, 101], [101, 101.5, 100.5, 101], [101, 101, 99.2, 99.3], [99.3, 99.4, 99.2, 99.3], [99.3, 99.4, 99.2, 99.3]] as const).map(([o, h, l, c], i): Bar => ({ t: T0 + (400 + i) * ms, o, h, l, c, v: 1 }))];
function world(connectionId: string | null, config: GuardConfig, riskPct = 1, ids = ["one"], b?: Broker) {
  const db = new Db(join(mkdtempSync(join(tmpdir(), "tp-")), "t.db")), notify = new Notifier(db, new Vault("x".repeat(40))), runners = new Map<string, Runner>(), c = compile(src);
  if (!c.ok) throw new Error("script");
  let i = 0;
  const guards = new Guards(db, (kind, title, body) => void notify.emit({ kind, title, body, deploymentId: null, r: null }), async () => b!.account(), (id) => runners.get(id)?.exposure() ?? null);
  for (const id of ids) {
    const d: DeploymentRow = { id, strategyId: null, name: id, script: src, mode: "script", hookToken: null, source: "demo", symbol: id, tf: "1m", costs: { commissionBps: 0, slippageBps: 0 }, connectionId, env: connectionId ? "practice" : "paper", group: { id: "g", maxOpen: 5 }, riskPct, maxDailyLossR: 100, expected: null, status: "running", startedAt: 0, startEquity: 10_000, state: { pos: null, qty: 0, ref: null, pending: null, lastBar: 0, equity: 10_000, seq: 0 } };
    db.saveDeployment(d); guards.set(guardKey(d), { label: "Challenge", config });
    runners.set(id, new Runner(d, c.strategy, { db, notify, broker: b ?? null, guard: () => guards.for(d), now: () => bars[i].t + ms + 1, bars: async (from) => { const out = bars.filter((x, k) => k <= i && x.t >= from), n = bars[i + 1]; if (n) out.push({ ...n, h: n.o, l: n.o, c: n.o }); return out; } }));
  }
  return { db, guards, runners, all: [...runners.values()], step: async (k: number) => { i = k; await Promise.all([...runners.values()].map((r) => r.tick())); } };
}
const small: GuardConfig = { size: 10_000, dailyPct: 5, maxPct: 10, drawdown: "static", tz: "UTC", stopAt: 0.8 };

test("paper: the open loss alone closes the trade before its stop, and nothing opens again that day", async () => {
  // Risking 1% with a 0.8% stop level cannot enter at all; at exactly the level it can.
  const no = world(null, { ...small, dailyPct: 1 }); await no.step(399); await no.step(400); expect(no.all[0].d.state.pos).toBeNull(); expect(no.db.events().some((e) => /past the guard/.test(e.body))).toBe(true);
  const x = world(null, small); await x.step(399); await x.step(400); expect(x.all[0].d.state.pos).not.toBeNull();
  // Someone tightens the limit while the trade is open: 0.85R of open loss is now past it.
  x.guards.set("paper:g", { label: "Challenge", config: { ...small, dailyPct: 1 } }); await x.step(402);
  const [t] = x.db.trades("one"); expect(t.reason).toBe("guard"); expect(t.r).toBeCloseTo(-0.85, 2); expect(x.all[0].snapshot().message).toMatch(/Stopped for today/); expect(x.guards.list()[0].state!.locked).toBe("day");
});
test("two markets signalling together are judged together", async () => {
  // 4% may be lost today before stopping. One 2.5% trade fits, two do not.
  const x = world(null, small, 2.5, ["one", "two"]); await x.step(399); await x.step(400);
  expect(x.all.filter((r) => r.d.state.pos)).toHaveLength(1);
});
test("broker: one guard for the account closes every strategy's trade, even while prices are down", async () => {
  let equity = 10_000; const closed: string[] = [];
  const b: Broker = { account: async () => ({ equity, balance: 10_000, currency: "USD" }), size: async (_s, r, d) => r / d, open: async (r: OpenRequest) => ({ ref: { id: r.symbol }, price: 101, qty: r.qty }), recover: async () => null, moveStop: async (r) => r, leg: null, recoverLeg: null, close: async (r) => { closed.push(r.id); return { price: 100 }; }, status: async (): Promise<TradeStatus> => ({ open: true }) };
  const x = world("c", small, 1, ["one", "two"], b); await x.step(399); await x.step(400); expect(x.all.every((r) => r.d.state.pos)).toBe(true);
  equity = 9_599; for (const g of [x.guards.get("conn:c")!]) g.row.state!.at = 0;
  for (const r of x.all) (r as unknown as { deps: { bars: () => Promise<Bar[]> } }).deps.bars = async () => { throw new Error("feed down"); };
  await x.step(402); expect(closed.sort()).toEqual(["one", "two"]); expect(x.db.trades("two")[0].reason).toBe("guard");
});

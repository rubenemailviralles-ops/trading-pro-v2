import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import { DEMO_SYMBOLS, DemoMarket, compile, runBacktest, seriesFromBars, tfToMs, type Bar, type Timeframe } from "@tp/core";
import type { Broker, LegRequest, OpenRequest, TradeStatus } from "../src/brokers/broker";
import { Db, type DeploymentRow } from "../src/db";
import { AppError, UncertainError } from "../src/http";
import { groupView } from "../src/live/group";
import { Runner } from "../src/live/runner";
import { Notifier } from "../src/notify/notifier";
import { Vault } from "../src/vault/vault";

const costs = { commissionBps: 1, slippageBps: 0.5 };
const ok = (src: string) => { const r = compile(src); if (!r.ok) throw new Error(JSON.stringify(r.errors)); return r.strategy; };
function setup() {
  const dir = mkdtempSync(join(tmpdir(), "tp-")), db = new Db(join(dir, "t.db")), vault = new Vault("x".repeat(40));
  return { dir, db, vault, notify: new Notifier(db, vault) };
}
const row = (script: string, tf: Timeframe, x: Partial<DeploymentRow> = {}): DeploymentRow => ({
  id: "abcdef1234567890", strategyId: null, name: "Test", script, mode: "script", hookToken: null, source: "demo", symbol: "S", tf, costs, connectionId: null, env: "paper",
  riskPct: 1, maxDailyLossR: 1000, expected: null, status: "running", startedAt: 0, startEquity: 10_000, state: { pos: null, qty: 0, ref: null, pending: null, lastBar: 0, equity: 10_000, seq: 0 }, ...x,
});

/** Replays history as a live feed: at each bar close the runner sees finished bars plus the next bar's open. */
function replay(all: Bar[], ms: number) {
  let i = 0;
  return {
    at: (k: number) => { i = k; }, now: () => all[i].t + ms + 1,
    bars: async (from: number) => {
      const out = all.filter((b, k) => k <= i && b.t >= from), n = all[i + 1];
      // The next bar has only just opened, and only if the market didn't gap.
      if (n && n.t === all[i].t + ms) out.push({ t: n.t, o: n.o, h: n.o, l: n.o, c: n.o, v: 0 });
      return out;
    },
  };
}

describe("the live runner takes the same trades as the backtest", () => {
  const demo = new DemoMarket(DEMO_SYMBOLS["SIM-BTCUSD"]);
  test.each([
    ["fixed target", "15m", "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 1.5 * atr(14)\ntarget 2R"],
    ["trail, break-even, exit rule", "15m", "long when close > highest(high, 20)[1] and adx(14) > 20\nstop 2 * atr(14)\ntrail 2.5 * atr(14) after 1R\nbreakeven at 1R\nexit long when close < ema(50)"],
    ["sessions, daily limit, time exit", "15m", "long when rsi(14) crosses above 45\nshort when rsi(14) crosses below 55\nstop 1%\ntarget 1.5%\nsession london, newyork\nmax 2 trades per day\nexit after 12 bars\nclose at session end"],
    ["partial profits", "15m", "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 1.5 * atr(14)\ntarget 3R\ntake 50% at 1R\ntake 25% at 2R\nbreakeven at 1R"],
    ["adding to winners and on dips", "15m", "long when ema(9) crosses above ema(21)\nshort when ema(9) crosses below ema(21)\nstop 2 * atr(14)\ntarget 3R\nadd 50% at 1R\nadd 40% at -0.5R\nbreakeven at 2R"],
    ["news filter", "15m", "long when rsi(14) crosses above 45\nshort when rsi(14) crosses below 55\nstop 2 * atr(14)\ntarget 2R\navoid news 120 minutes\nclose before news"],
    ["higher timeframe filter", "5m", "t = ema(close, 20) on 1h\nlong when close > t and rsi(14) crosses below 35\nstop at lowest(low, 12) - atr(14)\ntarget 2R"],
  ] as const)("%s", async (_n, tf, src) => {
    const st = ok(src), ms = tfToMs(tf), start = Date.UTC(2025, 2, 1);
    const all = demo.bars(tf, start, start + 45 * 86_400_000), series = seriesFromBars("S", tf, all);
    const bt = runBacktest(st, series, { costs, startEquity: 10_000 }).trades.filter((t) => t.reason !== "end");
    // Join on a day boundary (the daily trade count starts at zero there) while the backtest is flat.
    const flatAt = (i: number) => !bt.some((t) => t.entryIdx <= i + 1 && t.exitIdx >= i);
    let join0 = Math.ceil(st.warmup(tf) * 1.3 + 400);
    while ((all[join0].t + ms) % 86_400_000 !== 0 || !flatAt(join0)) join0++;
    const want = bt.filter((t) => t.entryIdx > join0 + 1);
    const { db, notify } = setup(), feed = replay(all, ms);
    const run = new Runner(row(src, tf), st, { db, notify, broker: null, bars: feed.bars, now: feed.now });
    for (let i = join0; i < all.length; i++) { feed.at(i); await run.tick(); }
    const got = db.trades("abcdef1234567890");
    expect(want.length).toBeGreaterThan(15);
    expect(got.length).toBeGreaterThanOrEqual(want.length);
    want.forEach((w, i) => {
      const g = got[i];
      expect([g.side, g.reason]).toEqual([w.side, w.reason]);
      expect(g.entry / w.entry).toBeCloseTo(1, 6); expect(g.exit / w.exit).toBeCloseTo(1, 5); expect(g.r).toBeCloseTo(w.r, 2);
    });
    expect(run.snapshot().equity).toBeCloseTo(got.reduce((e, t) => e * (1 + t.r / 100), 10_000), 4);
  }, 60_000);
});

/** In-memory broker with switches for the failures that matter. */
class FakeBroker implements Broker {
  opened: OpenRequest[] = []; stops: number[] = []; closed = 0; state: TradeStatus = { open: true };
  mode: "ok" | "lostButFilled" | "lostNotFilled" | "reject" = "ok"; rejectMove = false; fill = 0;
  async account() { return { equity: 50_000, currency: "USD" }; }
  async size(_s: string, risk: number, dist: number) { return Math.floor(risk / dist * 1000) / 1000; }
  async open(r: OpenRequest) {
    this.opened.push(r);
    if (this.mode === "reject") throw new AppError("insufficient margin");
    if (this.mode !== "ok") throw new UncertainError("timed out");
    return { ref: { id: r.clientId }, price: this.fill, qty: r.qty };
  }
  async recover(r: OpenRequest) { return this.mode === "lostButFilled" ? { ref: { id: r.clientId }, price: this.fill, qty: r.qty } : null; }
  async moveStop(ref: Record<string, string>, s: number) { if (this.rejectMove) throw new AppError("stop too close"); this.stops.push(s); return ref; }
  legs: LegRequest[] = []; legMode: "ok" | "lostButFilled" | "lostNotFilled" | "reject" = "ok"; legPrice = 0;
  async leg(ref: Record<string, string>, r: LegRequest) {
    this.legs.push(r);
    if (this.legMode === "reject") throw new AppError("market closed");
    if (this.legMode !== "ok") throw new UncertainError("timed out");
    return { ref, price: this.legPrice, qty: r.qty };
  }
  async recoverLeg(ref: Record<string, string>, r: LegRequest) { return this.legMode === "lostButFilled" ? { ref, price: this.legPrice, qty: r.qty } : null; }
  async close() { this.closed++; this.state = { open: false, price: 0, time: 0 }; return { price: 101 }; }
  async status() { return this.state; }
}
describe("broker execution", () => {
  const ms = 60_000, T0 = Date.UTC(2025, 0, 6, 10);
  const flat = Array.from({ length: 400 }, (_, i): Bar => ({ t: T0 + i * ms, o: 100, h: 100.1, l: 99.9, c: 100, v: 1 }));
  /** Signal on bar 401 (index 400), then whatever follows. */
  const mk = (after: [number, number, number, number][]) => [...flat, ...[[100, 101, 100, 101] as const, ...after].map(([o, h, l, c], i): Bar => ({ t: T0 + (400 + i) * ms, o, h, l, c, v: 1 }))];
  const src = "long when close > 100.5 and close[1] < 100.5\nstop 2\ntarget 5R\nbreakeven at 1R";
  function rig(after: [number, number, number, number][], b = new FakeBroker(), rules = src, own: typeof costs = { commissionBps: 0, slippageBps: 0 }) {
    const s = setup(), feed = replay(mk(after), ms), d = row(rules, "1m", { env: "practice", connectionId: "c", costs: own });
    b.fill = 101.2;
    const make = () => new Runner(d, ok(rules), { db: s.db, notify: s.notify, broker: b, bars: feed.bars, now: feed.now });
    return { ...s, b, d, feed, run: make(), make, titles: () => s.db.events().map((e) => e.title).join("|") };
  }
  const calm: [number, number, number, number][] = [[101, 101.5, 100.5, 101], [101, 101.5, 100.5, 101], [101, 101.5, 100.5, 101]];

  test("sizes from account equity, attaches the stop, and measures R from the real fill", async () => {
    const x = rig(calm); x.feed.at(399); await x.run.tick(); x.feed.at(400); await x.run.tick();
    expect(x.b.opened[0]).toMatchObject({ side: "long", qty: 250, stop: 99, target: 111 });
    expect(x.d.state.pos).toMatchObject({ entry: 101.2 }); expect(x.d.state.pos!.risk).toBeCloseTo(2.2);
  });
  test("1% risk is 1% with every cost in it, using the broker's own commission and currency", async () => {
    // 5.5 bp commission from the broker instead of the 1 bp the strategy assumed, on an account in another currency.
    const b = Object.assign(new FakeBroker(), { fee: async () => 5.5, rate: async () => 18.5, size: async (_s: string, risk: number, dist: number) => Math.floor((risk / (dist * 18.5)) * 1000) / 1000 });
    const x = rig(calm, b, src, { commissionBps: 1, slippageBps: 1 }); b.fill = 101 * 1.0001; x.feed.at(399); await x.run.tick(); x.feed.at(400); await x.run.tick();
    const c = x.d.state.calc!, q = x.d.state.qty, entry = 101 * 1.0001, out = 99 * 0.9999;
    // Worked out by hand: price lost, commission in and commission out, converted to the account's currency.
    const lost = q * (entry - out + (entry + out) * 0.00055) * 18.5;
    expect(c).toMatchObject({ equity: 50_000, money: 500, rate: 18.5, costs: { commissionBps: 5.5, slippageBps: 1 } }); expect(c.loss).toBeCloseTo(lost, 6);
    expect(lost).toBeLessThanOrEqual(500 + 1e-6); expect(c.pct).toBeGreaterThan(0.995); expect(c.pct).toBeLessThanOrEqual(1 + 1e-9);
    x.b.state = { open: false, price: out, time: T0 + 402 * ms }; x.feed.at(401); await x.run.tick();
    const t = x.db.trades(x.d.id)[0]; expect(t.r).toBeCloseTo(-1, 9); expect(t.pnl).toBeCloseTo(-lost, 6); expect(t.calc?.qty).toBeCloseTo(q, 9);
  });
  test("the broker closing the trade is recorded once with its real price", async () => {
    const x = rig(calm); x.feed.at(399); await x.run.tick(); x.feed.at(400); await x.run.tick();
    x.b.state = { open: false, price: 98.9, time: T0 + 402 * ms };
    x.feed.at(401); await x.run.tick(); x.feed.at(402); await x.run.tick();
    expect(x.db.trades(x.d.id)).toHaveLength(1);
    expect(x.db.trades(x.d.id)[0]).toMatchObject({ reason: "stop", exit: 98.9 });
  });
  test("break-even is pushed to the broker", async () => {
    const x = rig([[101, 104, 101, 103.8], [103.8, 104, 103, 103.5]]); x.feed.at(399); await x.run.tick(); x.feed.at(400); await x.run.tick(); x.feed.at(401); await x.run.tick();
    expect(x.b.stops).toEqual([101.2]);
  });
  test("a stop refused because price has passed it closes the trade", async () => {
    const x = rig([[101, 104, 100.9, 101], [101, 101, 100, 100]]); x.b.rejectMove = true;
    x.feed.at(399); await x.run.tick(); x.feed.at(400); await x.run.tick(); x.feed.at(401); await x.run.tick();
    expect(x.b.closed).toBe(1); expect(x.d.state.pos).toBeNull();
  });
  test("lost reply, order filled: adopted after a restart, never sent twice", async () => {
    const x = rig(calm); x.b.mode = "lostButFilled"; x.feed.at(399); await x.run.tick(); x.feed.at(400); await x.run.tick();
    expect(x.d.state.pending).not.toBeNull(); expect(x.d.state.pos).toBeNull();
    const again = x.make(); x.feed.at(401); await again.tick();
    expect(x.d.state.pos).toMatchObject({ entry: 101.2 }); expect(x.b.opened).toHaveLength(1);
  });
  test("lost reply, order not filled: cleared and reported", async () => {
    const x = rig(calm); x.b.mode = "lostNotFilled"; x.feed.at(399); await x.run.tick(); x.feed.at(400); await x.run.tick(); x.feed.at(401); await x.run.tick();
    expect(x.d.state).toMatchObject({ pending: null, pos: null }); expect(x.titles()).toMatch(/no trade opened/);
  });
  test("rejection is reported and leaves no position", async () => {
    const x = rig(calm); x.b.mode = "reject"; x.feed.at(399); await x.run.tick(); x.feed.at(400); await x.run.tick();
    expect(x.d.state).toMatchObject({ pending: null, pos: null }); expect(x.db.events()[0].body).toMatch(/insufficient margin/);
  });
  test("never trades the bar that was already there at start-up, nor a stale signal", async () => {
    const x = rig(calm); x.feed.at(400); await x.run.tick(); expect(x.b.opened).toHaveLength(0);
    const y = rig(calm); y.feed.at(399); await y.run.tick(); y.feed.at(403); await y.run.tick(); expect(y.b.opened).toHaveLength(0);
  });
  const scaled = "long when close > 100.5 and close[1] < 100.5\nstop 2\ntarget 5R\ntake 50% at 1R";
  // The fourth number is the next open as well, which is the live price the runner sees at each tick.
  const rises: [number, number, number, number][] = [[101, 101.5, 100.5, 101], [104, 104.2, 103.9, 104], [104, 104.5, 103.8, 104], [104, 104.5, 103.8, 104]];
  const enter = async (b = new FakeBroker()) => { const x = rig(rises, b, scaled); b.legPrice = 104; for (const i of [399, 400]) { x.feed.at(i); await x.run.tick(); } return x; };
  test("a partial profit is one order, and the result adds up in money", async () => {
    const x = await enter(); for (const i of [401, 402, 403]) { x.feed.at(i); await x.run.tick(); }
    expect(x.b.legs).toHaveLength(1); expect(x.b.legs[0]).toMatchObject({ kind: "take", qty: 125, before: 250, stop: 99, target: 111 }); expect(x.d.state.qty).toBe(125);
    x.b.state = { open: false, price: 111, time: T0 + 404 * ms }; await x.run.tick();
    const t = x.db.trades(x.d.id)[0]; expect(t.r + t.feesR).toBeCloseTo((0.5 * 2.8 + 0.5 * 9.8) / 2.2); expect(t.pnl + t.feesR * 2.2 * 250).toBeCloseTo(125 * 2.8 + 125 * 9.8); expect(t.reason).toBe("target");
  });
  test("partial with a lost reply that did fill: found, booked once, not sent again, even after a restart", async () => {
    const x = await enter(); x.b.legMode = "lostButFilled"; x.feed.at(401); await x.run.tick(); expect(x.d.state.leg).not.toBeNull(); expect(x.d.state.qty).toBe(250);
    const again = x.make(); x.feed.at(402); await again.tick(); expect(x.d.state).toMatchObject({ leg: null, qty: 125 }); expect(x.b.legs).toHaveLength(1);
  });
  test("partial with a lost reply that never filled: sent again only after the broker confirms it is not there", async () => {
    const x = await enter(); x.b.legMode = "lostNotFilled"; x.feed.at(401); await x.run.tick(); expect(x.b.legs).toHaveLength(1);
    x.b.legMode = "ok"; x.feed.at(402); await x.run.tick(); expect(x.b.legs).toHaveLength(2); expect(x.d.state.qty).toBe(125); expect(x.b.legs[0].clientId).not.toBe(x.b.legs[1].clientId);
  });
  test("a refused partial is reported once and the trade carries on", async () => {
    const x = await enter(); x.b.legMode = "reject"; for (const i of [401, 402, 403]) { x.feed.at(i); await x.run.tick(); }
    expect(x.b.legs).toHaveLength(1); expect(x.d.state.pos).not.toBeNull(); expect(x.d.state.qty).toBe(250); expect(x.titles()).toMatch(/partial profit failed/);
  });
  test("markets sharing an account never exceed the cap, even when they signal together", async () => {
    const s = setup(), feed = replay(mk(calm), ms), group = { id: `g${Math.random()}`, maxOpen: 1 };
    const rows = ["aaaaaaaaaaaaaaaa", "bbbbbbbbbbbbbbbb", "cccccccccccccccc"].map((id, i) => row(src, "1m", { id, symbol: `S${i}`, group, state: { pos: null, qty: 0, ref: null, pending: null, lastBar: 0, equity: 10_000, seq: 0 } })); rows.forEach((d) => s.db.saveDeployment(d));
    const runs = rows.map((d) => new Runner(d, ok(src), { db: s.db, notify: s.notify, broker: null, bars: feed.bars, now: feed.now, group: groupView(s.db, d) }));
    for (const i of [399, 400]) { feed.at(i); await Promise.all(runs.map((r) => r.tick())); }
    expect(rows.filter((d) => d.state.pos)).toHaveLength(1); expect(s.db.events().filter((e) => /signal skipped/.test(e.title))).toHaveLength(2);
    // Sizing uses the shared balance, so a loss in one market shrinks the next trade in another.
    rows[1].state.equity = 9_000; s.db.saveDeployment(rows[1]); expect(groupView(s.db, rows[2])!.equity()).toBe(9_000);
  });
  test("a paused deployment takes no new trades", async () => {
    const x = rig(calm); x.feed.at(399); await x.run.tick(); await x.run.setStatus("paused"); x.feed.at(400); await x.run.tick();
    expect(x.b.opened).toHaveLength(0);
  });
  test("TradingView alerts need a stop and can't double up", async () => {
    const x = rig(calm), d = row("", "1m", { mode: "webhook" });
    const run = new Runner(d, null, { db: x.db, notify: x.notify, broker: null, bars: x.feed.bars, now: x.feed.now });
    x.feed.at(401);
    expect(await run.signal({ action: "buy" })).toMatch(/needs a stop/);
    expect(await run.signal({ action: "buy", stop: 99, target: 105 })).toBe("Opened");
    expect(await run.signal({ action: "buy", stop: 99 })).toMatch(/already in a trade/);
    expect(await run.signal({ action: "close" })).toBe("Closed");
    expect(x.db.trades(d.id)).toHaveLength(1);
  });
  test("daily loss limit blocks new entries", async () => {
    const x = rig(calm), d = row("", "1m", { mode: "webhook", maxDailyLossR: 1 });
    const run = new Runner(d, null, { db: x.db, notify: x.notify, broker: null, bars: x.feed.bars, now: x.feed.now });
    x.feed.at(401); await run.signal({ action: "buy", stop: 100.95 }); await run.signal({ action: "close" });
    const r = x.db.trades(d.id)[0].r; d.maxDailyLossR = Math.abs(r);
    expect(r).toBeLessThan(0);
    expect(await run.signal({ action: "buy", stop: 99 })).toMatch(/daily limit/);
  });
});

test("vault: round trip, wrong key, swapped record, nothing readable on disk", () => {
  const { dir, db, vault } = setup(), sealed = vault.seal("a", { token: "super-secret-token" });
  expect(vault.open("a", sealed)).toEqual({ token: "super-secret-token" });
  expect(() => new Vault("y".repeat(40)).open("a", sealed)).toThrow(/MASTER_KEY/);
  expect(() => vault.open("b", sealed)).toThrow();
  db.saveSecret("a", "connection", {}, sealed); db.close();
  expect(readFileSync(join(dir, "t.db")).includes("super-secret-token")).toBe(false);
});

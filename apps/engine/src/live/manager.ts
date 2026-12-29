/** Owns every runner: starts them, schedules their polling, and restores them after a restart. */
import { randomBytes, randomUUID } from "node:crypto";
import { compile, tfToMs, type Bar, type Costs, type Timeframe } from "@tp/core";
import { makeBroker } from "../brokers";
import type { Broker } from "../brokers/broker";
import type { Connections } from "../connections";
import type { DataService } from "../data/service";
import type { Db, DeploymentRow } from "../db";
import { AppError } from "../http";
import type { Notifier } from "../notify/notifier";
import { groupView } from "./group";
import { Guards, guardKey, type GuardInput } from "./guard";
import { Runner, type Snapshot } from "./runner";

export interface DeployInput {
  strategyId?: string; name: string; script: string; mode: "script" | "webhook";
  source: string; symbol: string; tf: Timeframe; costs: Costs; connectionId: string | null;
  riskPct: number; maxDailyLossR: number; startEquity: number; confirm?: string; expected?: DeploymentRow["expected"]; group?: DeploymentRow["group"]; guard?: GuardInput;
}
export interface TogetherInput { markets: { symbol: string; costs: Costs; expected?: DeploymentRow["expected"] }[]; maxOpen: number }

export class Manager {
  private runners = new Map<string, Runner>();
  private timers = new Map<string, NodeJS.Timeout>();
  private listeners = new Set<(s: Snapshot) => void>();
  readonly guards: Guards;
  constructor(private db: Db, private data: DataService, private conns: Connections, private notify: Notifier, private allowLive: boolean) {
    this.guards = new Guards(db, (kind, title, body) => void notify.emit({ kind, title, body, deploymentId: null, r: null }), (id) => makeBroker(conns.get(id), conns.ctrader).account(), (id) => this.runners.get(id)?.exposure() ?? null);
  }

  subscribe(l: (s: Snapshot) => void): () => void { this.listeners.add(l); return () => void this.listeners.delete(l); }

  restore(): void {
    for (const d of this.db.deployments()) if (d.status !== "stopped") {
      try { this.launch(d); } catch (e) {
        this.notify.emit({ kind: "error", title: `${d.name} could not resume`, body: (e as Error).message, deploymentId: d.id, r: null });
      }
    }
  }
  private launch(d: DeploymentRow): Runner {
    const c = d.mode === "script" ? compile(d.script) : null;
    if (c && !c.ok) throw new AppError(`Line ${c.errors[0].line}: ${c.errors[0].message}`);
    let broker: Broker | null = null;
    if (d.connectionId) broker = makeBroker(this.conns.get(d.connectionId), this.conns.ctrader);
    const feed = this.data.feed(d.source), own = d.connectionId ? this.conns.get(d.connectionId) : null;
    // Brokers on cTrader differ in price and symbols, so a strategy watches the very account it trades.
    const ct = own?.provider === "ctrader" ? own : d.source === "ctrader" ? this.conns.forData("ctrader") : null;
    const r = new Runner(d, c?.ok ? c.strategy : null, {
      db: this.db, notify: this.notify, broker, group: groupView(this.db, d), guard: () => this.guards.for(d),
      bars: (from: number, to: number): Promise<Bar[]> => (ct?.provider === "ctrader" ? this.conns.ctrader.account({ env: ct.env, accountId: Number(ct.accountId), grantId: ct.grantId }).live(d.symbol, d.tf, from, to) : feed.bars(d.symbol, d.tf, from, to)),
      onSnapshot: (s) => { for (const l of this.listeners) l(s); },
    });
    this.runners.set(d.id, r);
    this.loop(r);
    return r;
  }
  /** Polls steadily, and also right after each bar closes so entries fill as close to the next open as possible. */
  private loop(r: Runner): void {
    const every = r.d.source === "demo" ? 1000 : 5000, ms = tfToMs(r.d.tf);
    const run = async () => {
      await r.tick();
      if (r.d.status === "stopped" || !this.runners.has(r.d.id)) return;
      const now = Date.now(), toClose = (Math.floor(now / ms) + 1) * ms + 400 - now;
      this.timers.set(r.d.id, setTimeout(run, Math.min(every, toClose)));
    };
    void run();
  }

  /** Starts one runner per market, all sharing an account. Either every market starts or none does. */
  async deployTogether(x: DeployInput, t: TogetherInput): Promise<DeploymentRow[]> {
    const group = { id: randomUUID(), maxOpen: t.maxOpen }, done: DeploymentRow[] = [];
    try { for (const m of t.markets) done.push(this.deploy({ ...x, symbol: m.symbol, costs: m.costs, expected: m.expected ?? null, group })); }
    catch (e) { for (const d of done) { await this.stop(d.id).catch(() => {}); this.db.deleteDeployment(d.id); } throw e; }
    return done;
  }

  deploy(x: DeployInput): DeploymentRow {
    const conn = x.connectionId ? this.conns.get(x.connectionId) : null;
    if (conn) {
      if (conn.provider !== x.source) throw new AppError("Orders and prices must come from the same place. Pick data from the broker you are trading with");
      if (conn.env === "live") {
        if (!this.allowLive) throw new AppError("Real-money trading is switched off. Set ALLOW_LIVE_TRADING=true in .env and restart the engine", 403);
        if (x.confirm?.trim() !== x.name) throw new AppError("Type the deployment name exactly to confirm real-money trading");
      }
      const clash = this.db.deployments().find((d) => d.status !== "stopped" && d.connectionId === x.connectionId && d.symbol === x.symbol);
      if (clash) throw new AppError(`${clash.name} already trades ${x.symbol} on this account. Two strategies on one symbol would close each other's trades`, 409);
    }
    const c = x.mode === "script" ? compile(x.script) : null;
    if (conn && c?.ok && c.strategy.ast.legs.length && !makeBroker(conn, this.conns.ctrader).leg) throw new AppError("Alpaca keeps the shares locked under the stop, so \"take\" and \"add\" lines can't run there safely. Remove them, or use paper, OANDA, cTrader, Bybit or Binance");
    const now = Date.now();
    const d: DeploymentRow = {
      group: x.group ?? null,
      id: randomUUID(), strategyId: x.strategyId ?? null, name: x.name, script: x.mode === "script" ? x.script : "", mode: x.mode,
      hookToken: x.mode === "webhook" ? randomBytes(24).toString("base64url") : null,
      source: x.source, symbol: x.symbol, tf: x.tf, costs: x.costs, connectionId: x.connectionId, env: conn?.env ?? "paper",
      riskPct: x.riskPct, maxDailyLossR: x.maxDailyLossR, expected: x.expected ?? null, status: "running", startedAt: now, startEquity: x.startEquity,
      state: { pos: null, qty: 0, ref: null, pending: null, lastBar: 0, equity: x.startEquity, seq: 0 },
    };
    // Saved first: the guard adds up the account from what is stored.
    if (x.guard) this.guards.set(guardKey(d), x.guard);
    try { this.launch(d); } catch (e) { this.guards.tidy(); throw e; }
    this.db.saveDeployment(d);
    this.notify.emit({ kind: "info", title: `${d.name} started`, body: `${d.symbol} ${d.tf}, ${d.env === "live" ? "real money" : d.env === "practice" ? "broker practice account" : "simulated paper fills"}.`, deploymentId: d.id, r: null });
    return d;
  }
  runner(id: string): Runner {
    const r = this.runners.get(id);
    if (!r) throw new AppError("That deployment isn't running", 404);
    return r;
  }
  byHook(token: string): Runner | null { return [...this.runners.values()].find((r) => r.d.hookToken !== null && r.d.hookToken === token) ?? null; }
  list(): { deployment: DeploymentRow; live: Snapshot | null }[] {
    return this.db.deployments().map((d) => ({ deployment: d, live: this.runners.get(d.id)?.snapshot() ?? null }));
  }
  async stop(id: string): Promise<void> {
    const r = this.runner(id);
    await r.setStatus("stopped");
    clearTimeout(this.timers.get(id)); this.timers.delete(id); this.runners.delete(id);
  }
  /** Emergency stop: pause everything first so nothing re-enters, then close every trade. */
  async stopAll(): Promise<{ failed: string[] }> {
    const all = [...this.runners.values()], failed: string[] = [];
    await Promise.all(all.map((r) => r.setStatus("paused")));
    await Promise.all(all.map(async (r) => { try { await r.flatten(); await this.stop(r.d.id); } catch (e) { failed.push(`${r.d.name}: ${(e as Error).message}`); } }));
    return { failed };
  }
  shutdown(): void { for (const t of this.timers.values()) clearTimeout(t); this.runners.clear(); }
}

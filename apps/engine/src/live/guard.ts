/**
 * Prop firm guard. Watches the whole account, open trades included, and stops trading before the firm's
 * daily or total loss limit is reached. One guard covers every strategy on the account.
 *
 * Firms count open losses, so equity is what is watched. The day starts from the higher of balance and
 * equity at the firm's midnight, which is never kinder than the firm's own sum.
 */
import { localClock } from "@tp/core";
import type { DeploymentRow, EventKind } from "../db";

export interface GuardConfig {
  /** Size of the account when the challenge started. Limits are a share of this. */
  size: number; dailyPct: number; maxPct: number;
  /** static: total loss is measured from the starting size. trailing: from the highest start-of-day value. */
  drawdown: "static" | "trailing";
  /** Time zone whose midnight starts a new day. */
  tz: string;
  /** Share of each limit at which trading stops, 0.8 = at 4% of a 5% limit. */
  stopAt: number;
}
export interface GuardState { day: string; dayStart: number; high: number; equity: number; at: number; locked: "day" | "total" | null }
export interface GuardRow { key: string; label: string; config: GuardConfig; state: GuardState | null }
export interface GuardView extends GuardRow { /** Equity at which trading stops, and at which the firm's own limit sits. */ dayStop: number; dayLimit: number; totalStop: number; totalLimit: number }
export interface GuardDeps {
  account: () => Promise<{ equity: number; balance?: number }>;
  /** What would still be lost, in money, if every open or promised trade but this one hit its stop now. */
  exposure: (equity: number, except: string) => number;
  save: (r: GuardRow) => void;
  emit: (kind: EventKind, title: string, body: string) => void;
}

export function levels(c: GuardConfig, s: Pick<GuardState, "dayStart" | "high">) {
  const day = (c.size * c.dailyPct) / 100, max = (c.size * c.maxPct) / 100, base = c.drawdown === "static" ? c.size : Math.max(c.size, s.high);
  return { dayStop: s.dayStart - day * c.stopAt, dayLimit: s.dayStart - day, totalStop: base - max * c.stopAt, totalLimit: base - max };
}
const money = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: 0 });

export class Guard {
  private busy: Promise<GuardState> | null = null;
  /** Trades on their way in, so two markets signalling together are not each judged as if alone. */
  readonly promised = new Map<string, number>();
  constructor(public row: GuardRow, private deps: GuardDeps, private every = 4000) {}

  /** Reads the account at most every few seconds, however many strategies ask. Throws when it can't be read. */
  poll(now: number): Promise<GuardState> {
    const s = this.row.state;
    if (this.busy) return this.busy;
    if (s && now - s.at < this.every && now >= s.at) return Promise.resolve(s);
    return (this.busy = this.read(now).finally(() => { this.busy = null; }));
  }
  private async read(now: number): Promise<GuardState> {
    const a = await this.deps.account(), { config: c, label } = this.row, old = this.row.state;
    if (!Number.isFinite(a.equity)) throw new Error("The account balance could not be read");
    const day = localClock(c.tz)(now).day, fresh = !old || old.day !== day;
    // The last reading before midnight stands in for losses made while nothing was watching.
    const top = Math.max(a.equity, a.balance ?? a.equity, fresh && old ? old.equity : 0);
    const s: GuardState = { day, dayStart: fresh ? top : old.dayStart, high: Math.max(old?.high ?? c.size, fresh ? top : 0), equity: a.equity, at: now, locked: fresh && old?.locked === "day" ? null : (old?.locked ?? null) };
    if (old?.locked === "day" && !s.locked) this.deps.emit("info", `${label}: trading again`, "A new day started for the prop firm guard.");
    const l = levels(c, s);
    if (s.locked !== "total" && s.equity <= l.totalStop) {
      s.locked = "total";
      this.deps.emit("error", `${label}: stopped before the total loss limit`, `Equity is ${money(s.equity)}. The firm's limit is ${money(l.totalLimit)}. Every trade this app opened is being closed, and nothing trades until you reset the guard.`);
    } else if (!s.locked && s.equity <= l.dayStop) {
      s.locked = "day";
      this.deps.emit("warning", `${label}: stopped before the daily loss limit`, `Equity is ${money(s.equity)}, down ${money(s.dayStart - s.equity)} today. The firm's limit is ${money(l.dayLimit)}. Every trade this app opened is being closed. Trading resumes at midnight, ${c.tz.split("/").at(-1)!.replaceAll("_", " ")} time.`);
    }
    this.row = { ...this.row, state: s };
    this.deps.save(this.row);
    return s;
  }
  /** Could the account take this trade, and every open one, losing in full and still be above the stop level? */
  async claim(id: string, riskPct: number, now: number): Promise<string | null> {
    const s = await this.poll(now);
    if (s.locked) return s.locked === "day" ? "The prop firm guard has stopped trading for today" : "The prop firm guard has stopped trading on this account";
    const l = levels(this.row.config, s), worst = s.equity - this.deps.exposure(s.equity, id) - (s.equity * riskPct) / 100;
    if (worst >= Math.max(l.dayStop, l.totalStop) - 1e-9 * s.equity) { this.promised.set(id, riskPct); return null; }
    return `If this trade lost too, equity could fall to ${money(worst)}, past the guard's stop at ${money(Math.max(l.dayStop, l.totalStop))}`;
  }
  release(id: string): void { this.promised.delete(id); }
  /** `dayStart` is for a guard switched on after the day has already begun with losses. */
  configure(label: string, config: GuardConfig, dayStart?: number, now = Date.now()): void {
    const day = localClock(config.tz)(now).day;
    if (dayStart) { this.row = { ...this.row, label, config, state: { day, dayStart, high: Math.max(config.size, this.row.state?.high ?? 0), equity: this.row.state?.equity ?? dayStart, at: 0, locked: this.row.state?.locked ?? null } }; this.deps.save(this.row); return; }
    this.row = { ...this.row, label, config, state: this.row.state && { ...this.row.state, high: Math.max(config.size, this.row.state.high), at: 0 } };
    this.deps.save(this.row);
  }
  reset(): void { this.row = { ...this.row, state: null }; this.deps.save(this.row); }
}
export function guardView(row: GuardRow): GuardView { return { ...row, ...levels(row.config, row.state ?? { dayStart: row.config.size, high: row.config.size }) }; }
/** Broker accounts share one guard. A paper deployment has its own, or its group's. */
export const guardKey = (d: { connectionId: string | null; id: string; group?: { id: string } | null }) => (d.connectionId ? `conn:${d.connectionId}` : `paper:${d.group?.id ?? d.id}`);

export interface GuardInput { label: string; config: GuardConfig; dayStart?: number }
export interface GuardStore { guards(): GuardRow[]; saveGuard(r: GuardRow): void; deleteGuard(key: string): void; deployments(): DeploymentRow[] }
export interface Exposure { /** Open profit or loss, in money. */ pnl: number; /** Further loss, in money, if the stop is hit from here. */ atRisk: number }

/** Every guard on this machine, and the sums that need to look across strategies. */
export class Guards {
  private all = new Map<string, Guard>();
  constructor(private store: GuardStore, private emit: GuardDeps["emit"], private broker: (connectionId: string) => Promise<{ equity: number; balance?: number }>, private open: (deploymentId: string) => Exposure | null) {
    for (const r of store.guards()) this.make(r);
  }
  private make(row: GuardRow): Guard {
    const members = () => this.store.deployments().filter((d) => guardKey(d) === row.key);
    const g = new Guard(row, {
      save: (r) => this.store.saveGuard(r), emit: this.emit,
      account: async () => {
        if (row.key.startsWith("conn:")) return this.broker(row.key.slice(5));
        const xs = members(), balance = xs.reduce((a, d) => a + d.state.equity - d.startEquity, xs[0]?.startEquity ?? row.config.size);
        return { balance, equity: balance + xs.reduce((a, d) => a + (this.open(d.id)?.pnl ?? 0), 0) };
      },
      exposure: (equity, except) => members().filter((d) => d.id !== except && d.status !== "stopped").reduce((a, d) => {
        const share = Math.max(g.promised.get(d.id) ?? 0, d.state.pending ? d.riskPct : 0);
        return a + (d.state.pos ? (this.open(d.id)?.atRisk ?? (equity * d.riskPct) / 100) : (equity * share) / 100);
      }, 0),
    }, row.key.startsWith("paper:") ? 900 : 4000);
    this.all.set(row.key, g);
    return g;
  }
  for(d: Pick<DeploymentRow, "connectionId" | "id" | "group">): Guard | null { return this.all.get(guardKey(d)) ?? null; }
  get(key: string): Guard | null { return this.all.get(key) ?? null; }
  set(key: string, x: GuardInput): void {
    const g = this.all.get(key) ?? this.make({ key, label: x.label, config: x.config, state: null });
    g.configure(x.label, x.config, x.dayStart);
  }
  remove(key: string): void { this.all.delete(key); this.store.deleteGuard(key); }
  /** Drops a paper guard once the last strategy it covered is gone. */
  tidy(): void { const used = new Set(this.store.deployments().map(guardKey)); for (const k of this.all.keys()) if (k.startsWith("paper:") && !used.has(k)) this.remove(k); }
  list(): GuardView[] { return [...this.all.values()].map((g) => guardView(g.row)); }
}

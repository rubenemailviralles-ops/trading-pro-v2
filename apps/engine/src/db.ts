/** SQLite through Node's built-in driver, so there is nothing native to install. */
import { DatabaseSync } from "node:sqlite";
import type { GuardRow } from "./live/guard";
import type { DrawnTrade, Shape, Position, Sizing, Trade, Timeframe, Costs } from "@tp/core";

export interface StrategyRow {
  id: string; name: string; description: string; script: string;
  source: string; symbol: string; tf: Timeframe; costs: Costs;
  /** Example trades the user drew on the chart. */
  drawings?: DrawnTrade[];
  shapes?: Shape[];
  /** Other markets to trade with the same rules, and how many trades may be open at once. */
  basket?: { symbols: string[]; maxOpen: number } | null;
  /** Tests the person ran and kept, newest first. */
  tests?: StrategyTest[];
  /** Headline of the latest backtest, for the library page. */
  summary: { trades: number; totalR: number; winRate: number; profitFactor: number | null; maxDrawdownR: number; from: number; to: number; curve: number[] } | null;
  createdAt: number; updatedAt: number;
}
export interface StrategyTest { id: string; at: number; asked: number; trades: number; source: string; markets: string[]; tf: Timeframe; riskPct: number; costs: Costs; balance: number; end: number; fees: number; winRate: number; profitFactor: number | null; totalR: number; avgR: number; stdR: number; tradesPerWeek: number; maxDrawdownPct: number; from: number; to: number; curve: number[]; script: string }
export interface VersionRow { id: number; at: number; note: string; script: string; symbol: string; tf: string; summary: StrategyRow["summary"] }
/** What the backtest led us to expect, kept with the deployment so live results can be judged against it. */
export interface Expected { trades: number; avgR: number; stdR: number; winRate: number; tradesPerWeek: number }
export type DeploymentStatus = "running" | "paused" | "stopped";
export type Env = "paper" | "practice" | "live";
export interface Pending { clientId: string; at: number; pos: Position; qty: number; calc?: Sizing }
/** A partial profit or add that has been sent but not confirmed. */
export interface PendingLeg { kind: "take" | "add"; atR: number; clientId: string; at: number; before: number; qty: number }
export interface DeploymentRow {
  /** Set when the same strategy trades several markets on one account. */
  group?: { id: string; maxOpen: number } | null;
  id: string; strategyId: string | null; name: string;
  /** Frozen copy: editing the strategy later never changes what is trading. Empty for TradingView signals. */
  script: string;
  mode: "script" | "webhook"; hookToken: string | null;
  source: string; symbol: string; tf: Timeframe; costs: Costs;
  /** null means simulated paper fills. */
  connectionId: string | null; env: Env;
  riskPct: number; maxDailyLossR: number;
  expected: Expected | null;
  status: DeploymentStatus; startedAt: number; startEquity: number;
  state: { pos: Position | null; qty: number; ref: Record<string, string> | null; pending: Pending | null; lastBar: number; equity: number; seq: number; /** Quantity that loses 1R at the first stop. Differs from qty once a trade is scaled. */ unit?: number; /** How the open trade was sized. */ calc?: Sizing | null; leg?: PendingLeg | null };
}
export interface LiveTrade extends Trade { deploymentId: string; qty: number; pnl: number; calc?: Sizing; note?: string; tags?: string[] }
export interface EventRow { id: number; at: number; kind: EventKind; title: string; body: string; deploymentId: string | null; r: number | null; read: boolean }
export type EventKind = "opened" | "closed" | "stop" | "warning" | "error" | "info";

const j = JSON.stringify;

export class Db {
  private d: DatabaseSync;
  constructor(path: string) {
    this.d = new DatabaseSync(path);
    this.d.exec(`
      PRAGMA journal_mode = WAL; PRAGMA synchronous = FULL; PRAGMA foreign_keys = ON;
      CREATE TABLE IF NOT EXISTS strategies (id TEXT PRIMARY KEY, updated INTEGER NOT NULL, doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS versions (id INTEGER PRIMARY KEY AUTOINCREMENT, strategy TEXT NOT NULL REFERENCES strategies(id) ON DELETE CASCADE, doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS deployments (id TEXT PRIMARY KEY, started INTEGER NOT NULL, doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS trades (deployment TEXT NOT NULL, seq INTEGER NOT NULL, exit_time INTEGER NOT NULL, doc TEXT NOT NULL, PRIMARY KEY (deployment, seq));
      CREATE TABLE IF NOT EXISTS events (id INTEGER PRIMARY KEY AUTOINCREMENT, at INTEGER NOT NULL, read INTEGER NOT NULL DEFAULT 0, doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS guards (key TEXT PRIMARY KEY, doc TEXT NOT NULL);
      CREATE TABLE IF NOT EXISTS secrets (id TEXT PRIMARY KEY, kind TEXT NOT NULL, meta TEXT NOT NULL, sealed TEXT NOT NULL);
    `);
  }
  private rows<T>(sql: string, ...a: (string | number)[]): T[] { return this.d.prepare(sql).all(...a) as T[]; }
  private run(sql: string, ...a: (string | number)[]) { return this.d.prepare(sql).run(...a); }

  strategies(): StrategyRow[] { return this.rows<{ doc: string }>("SELECT doc FROM strategies ORDER BY updated DESC").map((r) => JSON.parse(r.doc)); }
  strategy(id: string): StrategyRow | null { const r = this.rows<{ doc: string }>("SELECT doc FROM strategies WHERE id = ?", id)[0]; return r ? JSON.parse(r.doc) : null; }
  saveStrategy(s: StrategyRow) { this.run("INSERT INTO strategies VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET updated = excluded.updated, doc = excluded.doc", s.id, s.updatedAt, j(s)); }
  deleteStrategy(id: string) { this.run("DELETE FROM strategies WHERE id = ?", id); }

  versions(strategy: string): VersionRow[] { return this.rows<{ id: number; doc: string }>("SELECT id, doc FROM versions WHERE strategy = ? ORDER BY id DESC", strategy).map((r) => ({ ...JSON.parse(r.doc), id: r.id })); }
  addVersion(strategy: string, v: Omit<VersionRow, "id">): VersionRow { return { ...v, id: Number(this.run("INSERT INTO versions (strategy, doc) VALUES (?,?)", strategy, j(v)).lastInsertRowid) }; }
  deleteVersion(strategy: string, id: number) { this.run("DELETE FROM versions WHERE strategy = ? AND id = ?", strategy, id); }

  deployments(): DeploymentRow[] { return this.rows<{ doc: string }>("SELECT doc FROM deployments ORDER BY started DESC").map((r) => JSON.parse(r.doc)); }
  saveDeployment(x: DeploymentRow) { this.run("INSERT INTO deployments VALUES (?,?,?) ON CONFLICT(id) DO UPDATE SET doc = excluded.doc", x.id, x.startedAt, j(x)); }
  deleteDeployment(id: string) { this.run("DELETE FROM trades WHERE deployment = ?", id); this.run("DELETE FROM deployments WHERE id = ?", id); }
  /** The trade and the now-flat state are written together, so a crash can't record one without the other. */
  closeTrade(x: DeploymentRow, t: LiveTrade) {
    this.d.exec("BEGIN IMMEDIATE");
    try { this.run("INSERT INTO trades VALUES (?,?,?,?)", x.id, t.id, Math.round(t.exitTime), j(t)); this.saveDeployment(x); this.d.exec("COMMIT"); }
    catch (e) { this.d.exec("ROLLBACK"); throw e; }
  }
  trades(deployment: string): LiveTrade[] { return this.rows<{ doc: string }>("SELECT doc FROM trades WHERE deployment = ? ORDER BY seq", deployment).map((r) => JSON.parse(r.doc)); }

  guards(): GuardRow[] { return this.rows<{ doc: string }>("SELECT doc FROM guards ORDER BY key").map((r) => JSON.parse(r.doc)); }
  saveGuard(g: GuardRow) { this.run("INSERT INTO guards VALUES (?,?) ON CONFLICT(key) DO UPDATE SET doc = excluded.doc", g.key, j(g)); }
  deleteGuard(key: string) { this.run("DELETE FROM guards WHERE key = ?", key); }

  annotate(deployment: string, seq: number, x: { note: string; tags: string[] }): LiveTrade | null {
    const t = this.trades(deployment).find((y) => y.id === seq);
    if (!t) return null;
    const next = { ...t, ...x };
    this.run("UPDATE trades SET doc = ? WHERE deployment = ? AND seq = ?", j(next), deployment, seq);
    return next;
  }

  addEvent(e: Omit<EventRow, "id" | "read">): EventRow {
    const r = this.run("INSERT INTO events (at, doc) VALUES (?,?)", e.at, j(e));
    return { ...e, id: Number(r.lastInsertRowid), read: false };
  }
  events(limit = 100, deployment?: string): EventRow[] {
    return this.rows<{ id: number; read: number; doc: string }>("SELECT * FROM events ORDER BY id DESC LIMIT ?", deployment ? 2000 : limit)
      .map((r) => ({ ...JSON.parse(r.doc), id: r.id, read: !!r.read }) as EventRow)
      .filter((e) => !deployment || e.deploymentId === deployment).slice(0, limit);
  }
  markRead() { this.run("UPDATE events SET read = 1 WHERE read = 0"); }

  secrets(kind: string): { id: string; meta: Record<string, string>; sealed: string }[] {
    return this.rows<{ id: string; meta: string; sealed: string }>("SELECT * FROM secrets WHERE kind = ?", kind).map((r) => ({ ...r, meta: JSON.parse(r.meta) }));
  }
  saveSecret(id: string, kind: string, meta: object, sealed: string) { this.run("INSERT INTO secrets VALUES (?,?,?,?) ON CONFLICT(id) DO UPDATE SET meta = excluded.meta, sealed = excluded.sealed", id, kind, j(meta), sealed); }
  deleteSecret(id: string) { this.run("DELETE FROM secrets WHERE id = ?", id); }
  close() { this.d.close(); }
}

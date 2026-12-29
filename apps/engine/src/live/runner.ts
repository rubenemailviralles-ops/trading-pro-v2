/**
 * Runs one deployed strategy. Entries, stops, trailing and exits all come from @tp/core's position
 * functions, the same ones the backtester calls; this file only supplies the clock, the prices and the orders.
 *
 * Paper: the runner decides when a stop or target is hit.
 * Broker: the broker holds the stop and target, and the runner asks it what happened.
 */
import {
  EXIT_LABEL, checkRange, entrySignal, makeTrade, onBarClose, openPosition, seriesFromBars, sign, tfToMs, toR, tradingAllowed,
  type Bar, type CompiledStrategy, type Evaluated, type ExitReason, type Position, type Side,
} from "@tp/core";
import type { Broker } from "../brokers/broker";
import type { Db, DeploymentRow, LiveTrade } from "../db";
import { UncertainError } from "../http";
import type { Notifier } from "../notify/notifier";

const DAY = 86_400_000;
const RECOVER_AFTER = 10_000;

export interface Snapshot {
  id: string; price: number | null; priceAt: number;
  position: null | { side: Side; entry: number; entryTime: number; stop: number; stopKind: Position["stopKind"]; initialStop: number; target: number | null; qty: number; risk: number; r: number; mfeR: number; maeR: number; pnl: number };
  todayR: number; tradesToday: number; equity: number;
  health: "ok" | "waiting" | "retrying"; message: string; nextBarAt: number;
}
export interface RunnerDeps {
  db: Pick<Db, "trades" | "saveDeployment" | "closeTrade">; notify: Pick<Notifier, "emit">; broker: Broker | null;
  bars: (from: number, to: number) => Promise<Bar[]>;
  now?: () => number;
  onSnapshot?: (s: Snapshot) => void;
}
export interface HookSignal { action: "buy" | "sell" | "close" | "stop"; stop?: number; target?: number }

const fmt = (x: number) => x.toLocaleString("en-US", { maximumFractionDigits: x >= 1000 ? 2 : x >= 10 ? 3 : 5 });
const rText = (r: number) => `${r >= 0 ? "+" : "−"}${Math.abs(r).toFixed(2)}R`;

export class Runner {
  private closed: Bar[] = [];
  private forming: Bar | null = null;
  private price: number | null = null;
  private priceAt = 0;
  private fails = 0;
  private message = "Loading history";
  private chain: Promise<unknown> = Promise.resolve();
  private limitDay = -1;
  private readonly ms: number;
  private readonly keep: number;
  private readonly now: () => number;

  constructor(readonly d: DeploymentRow, private strategy: CompiledStrategy | null, private deps: RunnerDeps) {
    this.ms = tfToMs(d.tf);
    this.keep = Math.max(300, strategy?.warmup(d.tf) ?? 0) + 50;
    this.now = deps.now ?? Date.now;
  }

  /** Ticks, webhook signals and button presses all queue here, so two orders can never race each other. */
  private exclusive<T>(f: () => Promise<T>): Promise<T> {
    const p = this.chain.then(f, f);
    this.chain = p.catch(() => {});
    return p;
  }

  tick(): Promise<void> {
    return this.exclusive(async () => {
      if (this.d.status === "stopped") return;
      try {
        await this.step();
        if (this.fails >= 3) this.event("info", "Connection restored", "The strategy is running normally again.");
        this.fails = 0;
        if (this.d.state.pending) this.message = "Confirming an order with the broker";
        else this.message = this.d.status === "paused" ? "Paused: no new trades" : this.d.state.pos ? "In a trade" : this.d.mode === "webhook" ? "Waiting for a TradingView alert" : "Waiting for a signal";
      } catch (e) {
        this.fails++;
        this.message = (e as Error).message;
        if (this.fails === 3) {
          const held = this.d.state.pos ? (this.deps.broker ? " The stop and target are still resting at the broker." : " The simulated trade is not being updated.") : "";
          this.event("error", `${this.d.name}: connection problem`, this.message + held);
        }
      }
      this.publish();
    });
  }

  private async step(): Promise<void> {
    const now = this.now(), st = this.d.state;
    if (st.pending) await this.resolvePending(now);
    await this.loadBars(now);
    if (!this.closed.length) { this.message = "The feed has no bars for this symbol"; return; }

    // The broker is the authority on whether a real position still exists.
    if (st.pos && this.deps.broker) await this.syncBroker();

    const fresh = this.closed.filter((b) => b.t > st.lastBar);
    if (fresh.length) {
      const first = st.lastBar === 0;
      const ev = this.strategy ? this.strategy.evaluate(seriesFromBars(this.d.symbol, this.d.tf, this.closed)) : null;
      const base = this.closed.length - fresh.length;
      for (let k = first ? fresh.length - 1 : 0; k < fresh.length; k++) await this.barClosed(ev, base + k, k === fresh.length - 1 && !first, now);
    }
    // Price since the last closed bar. The bar's own high and low catch moves between polls.
    if (st.pos && !this.deps.broker && this.forming) {
      const isEntry = this.forming.t === st.pos.entryIdx * this.ms;
      const x = isEntry ? checkRange(st.pos, this.price!, this.price!, this.price!, st.pos.entryIdx, true)
        : checkRange(st.pos, this.forming.o, this.forming.h, this.forming.l, Math.floor(this.forming.t / this.ms), false);
      if (x) this.finish(x.slips ? this.slip(x.price, st.pos.side, false) : x.price, x.reason, now);
    } else if (st.pos && this.price !== null) this.track(st.pos, this.price);
  }

  private async loadBars(now: number): Promise<void> {
    const last = this.closed.at(-1);
    // Weekends and overnight gaps mean calendar time must reach further back than the bar count suggests.
    const reach = this.ms >= DAY ? 1.6 : 4;
    const from = last ? last.t : Math.floor((now - this.keep * this.ms * reach - 4 * DAY) / this.ms) * this.ms;
    const got = await this.deps.bars(from, now + 1);
    this.forming = null;
    for (const b of got) {
      if (b.t + this.ms <= now) { if (!last || b.t > last.t) this.closed.push(b); }
      else this.forming = b;
    }
    if (this.closed.length > this.keep * 2) this.closed.splice(0, this.closed.length - this.keep);
    const p = this.forming?.c ?? this.closed.at(-1)?.c ?? null;
    if (p !== null) { this.price = p; this.priceAt = this.forming ? now : this.closed.at(-1)!.t + this.ms; }
  }

  private async barClosed(ev: Evaluated | null, i: number, newest: boolean, now: number): Promise<void> {
    const st = this.d.state, bar = this.closed[i], idx = Math.round(bar.t / this.ms);
    st.lastBar = bar.t;
    let ruleExit = false;
    if (st.pos && idx >= st.pos.entryIdx) {
      const x = checkRange(st.pos, bar.o, bar.h, bar.l, idx, idx === st.pos.entryIdx);
      if (x && !this.deps.broker) {
        this.finish(x.slips ? this.slip(x.price, st.pos.side, false) : x.price, x.reason, Math.min(now, bar.t + this.ms), x.ambiguous);
      } else if (this.strategy && ev) {
        const { exit, stopMoved } = onBarClose(st.pos, ev, i, idx, this.strategy.ast);
        if (exit) { await this.exit(exit, exit === "session" ? bar.c : undefined); ruleExit = true; }
        else if (stopMoved) await this.pushStop();
      }
    }
    this.save();
    if (!ev || !newest || st.pos || st.pending || ruleExit || this.d.status !== "running") return;
    const side = entrySignal(ev, i);
    if (!side) return;
    // After downtime the signal may be old; a late entry is a different trade from the one that was tested.
    if (now - (bar.t + this.ms) > Math.min(60_000, this.ms / 2)) { this.event("info", `${this.d.name}: signal missed`, `A ${side} signal arrived too late to act on.`); return; }
    if (this.blocked(now)) return;
    await this.enter(ev, i, side, now);
  }

  private today(now: number): { r: number; n: number } {
    const day = Math.floor(now / DAY), all = this.deps.db.trades(this.d.id);
    const n = all.filter((t) => Math.floor(t.entryTime / DAY) === day).length + (this.d.state.pos && Math.floor(this.d.state.pos.entryTime / DAY) === day ? 1 : 0);
    return { r: all.filter((t) => Math.floor(t.exitTime / DAY) === day).reduce((a, t) => a + t.r, 0), n };
  }
  private blocked(now: number): boolean {
    const { r, n } = this.today(now), max = this.strategy?.ast.maxTradesPerDay;
    if (max && n >= max) return true;
    if (r <= -this.d.maxDailyLossR + 1e-9) {
      const day = Math.floor(now / DAY);
      if (this.limitDay !== day) { this.limitDay = day; this.event("warning", `${this.d.name}: daily loss limit reached`, `Down ${Math.abs(r).toFixed(2)}R today. No new trades until 00:00 UTC.`); }
      return true;
    }
    return false;
  }

  private slip(price: number, side: Side, entry: boolean): number {
    return price * (1 + (entry ? 1 : -1) * sign(side) * (this.d.costs.slippageBps / 10_000));
  }

  private async enter(ev: Evaluated, i: number, side: Side, now: number): Promise<void> {
    if (this.price === null) return;
    const st = this.d.state, { broker } = this.deps;
    const quote = broker ? this.price : this.slip(this.price, side, true);
    const o = openPosition(ev, side, i, quote, now, Math.floor(now / this.ms));
    if (!o.ok) { this.event("warning", `${this.d.name}: signal skipped`, `${o.why}.`); return; }
    const pos = o.pos;
    if (!broker) {
      const qty = (st.equity * this.d.riskPct) / 100 / pos.risk;
      this.opened(pos, qty, null);
      return;
    }
    const { equity } = await broker.account();
    st.equity = equity;
    const qty = await broker.size(this.d.symbol, (equity * this.d.riskPct) / 100, pos.risk, quote);
    if (!(qty > 0)) { this.event("warning", `${this.d.name}: signal skipped`, `Risking ${this.d.riskPct}% is less than the smallest size the broker accepts for this stop.`); return; }
    // Written down before the order leaves, so a crash or lost reply can be reconciled instead of repeated.
    st.seq++;
    st.pending = { clientId: `tp-${this.d.id.slice(0, 12)}-${st.seq}`, at: now, pos, qty };
    this.save();
    try {
      this.adopt(pos, await broker.open(this.pendingRequest()!));
    } catch (e) {
      if (e instanceof UncertainError) { this.event("warning", `${this.d.name}: order not confirmed`, "The broker's reply was lost. Checking whether the trade opened."); return; }
      st.pending = null; this.save();
      this.event("error", `${this.d.name}: entry failed`, (e as Error).message);
    }
  }
  private pendingRequest() {
    const p = this.d.state.pending;
    return p && { symbol: this.d.symbol, side: p.pos.side, qty: p.qty, stop: p.pos.stop, target: p.pos.target, clientId: p.clientId };
  }
  private async resolvePending(now: number): Promise<void> {
    const st = this.d.state, p = st.pending!, broker = this.deps.broker!;
    const found = await broker.recover(this.pendingRequest()!);
    if (found) { this.adopt(p.pos, found); return; }
    if (now - p.at > RECOVER_AFTER) { st.pending = null; this.save(); this.event("info", `${this.d.name}: no trade opened`, "The broker confirmed that the unconfirmed order was never filled."); }
  }
  /** Rebases the planned position on the real fill. Stop and target stay where the broker has them; 1R is re-measured. */
  private adopt(pos: Position, f: { ref: Record<string, string>; price: number; qty: number }): void {
    const risk = (f.price - pos.initialStop) * sign(pos.side);
    // A fill beyond the stop is about to be stopped out; keep the planned R so the loss is still measurable.
    const real: Position = { ...pos, entry: f.price, risk: risk > 0 ? risk : pos.risk, mfePrice: f.price, maePrice: f.price };
    this.opened(real, f.qty, f.ref);
  }
  private opened(pos: Position, qty: number, ref: Record<string, string> | null): void {
    const st = this.d.state;
    st.pos = pos; st.qty = qty; st.ref = ref; st.pending = null;
    if (!this.deps.broker) st.seq++;
    this.save();
    this.event("opened", `${this.d.name}: ${pos.side} ${this.d.symbol}`, `Entry ${fmt(pos.entry)}, stop ${fmt(pos.stop)}, ${pos.target === null ? "no target" : `target ${fmt(pos.target)}`}.`);
  }

  private async pushStop(): Promise<void> {
    const st = this.d.state;
    if (this.deps.broker && st.ref) {
      try { st.ref = await this.deps.broker.moveStop(st.ref, st.pos!.stop); }
      catch (e) {
        // Usually price is already through the new stop. The old stop is still in place, so check before anything else.
        await this.syncBroker();
        if (!st.pos) return;
        const beyond = this.price !== null && (this.price - st.pos.stop) * sign(st.pos.side) <= 0;
        this.event("warning", `${this.d.name}: stop not moved`, beyond ? "Price is already past the new stop, so the trade is being closed." : `The broker kept the previous stop. ${(e as Error).message}`);
        if (beyond) await this.exit(st.pos.stopKind);
        return;
      }
    }
    this.save();
    this.event("stop", `${this.d.name}: stop moved`, `Stop is now ${fmt(st.pos!.stop)} (${rText(toR(st.pos!, st.pos!.stop))}).`);
  }

  private async exit(reason: ExitReason, paperPrice?: number): Promise<void> {
    const st = this.d.state;
    if (!st.pos) return;
    if (this.deps.broker && st.ref) {
      const s = await this.deps.broker.status(st.ref);
      const { price } = s.open ? await this.deps.broker.close(st.ref) : s;
      this.finish(price, reason, this.now());
    } else this.finish(this.slip(paperPrice ?? this.price ?? st.pos.entry, st.pos.side, false), reason, this.now());
  }
  private track(p: Position, price: number): void {
    const d = sign(p.side);
    if ((price - p.mfePrice) * d > 0) p.mfePrice = price;
    if ((price - p.maePrice) * d < 0) p.maePrice = price;
  }
  private async syncBroker(): Promise<void> {
    const st = this.d.state;
    if (!st.pos || !st.ref) return;
    const s = await this.deps.broker!.status(st.ref);
    if (s.open) return;
    // Name the exit by which resting order the fill is closest to.
    const p = st.pos, near = (x: number | null) => x !== null && Math.abs(s.price - x) <= p.risk * 0.25;
    this.finish(s.price, near(p.target) ? "target" : near(p.stop) || (s.price - p.stop) * sign(p.side) < 0 ? p.stopKind : "broker", s.time);
  }

  private finish(price: number, reason: ExitReason, time: number, ambiguous = false): void {
    const st = this.d.state, p = st.pos!;
    this.track(p, price);
    const t = makeTrade(p, this.deps.db.trades(this.d.id).length + 1, Math.max(p.entryIdx, Math.floor(time / this.ms)), time, price, reason, ambiguous, this.d.costs.commissionBps);
    const live: LiveTrade = { ...t, deploymentId: this.d.id, qty: st.qty, pnl: t.r * p.risk * st.qty };
    if (!this.deps.broker) st.equity += live.pnl;
    st.pos = null; st.ref = null; st.qty = 0;
    this.deps.db.closeTrade(this.d, live);
    const word = t.r > 0.05 ? "won" : t.r < -0.05 ? "lost" : "flat";
    this.event("closed", `${this.d.name}: ${word} ${rText(t.r)}`, `${EXIT_LABEL[reason]} at ${fmt(price)} on ${this.d.symbol}. Best open profit was ${rText(t.mfeR)}.`, t.r);
  }

  /** TradingView alert. The alert must carry a stop, because nothing trades here without one. */
  signal(s: HookSignal): Promise<string> {
    return this.exclusive(async () => {
      const st = this.d.state, now = this.now();
      if (this.d.status === "stopped") return "Deployment is stopped";
      await this.loadBars(now);
      if (this.deps.broker && st.pos) await this.syncBroker();
      if (s.action === "close") { if (!st.pos) return "Already flat"; await this.exit("signal"); this.publish(); return "Closed"; }
      if (s.action === "stop") {
        if (!st.pos || !s.stop) return "Nothing to move";
        if ((s.stop - st.pos.stop) * sign(st.pos.side) <= 0) return "Ignored: a stop can only tighten";
        st.pos.stop = s.stop; st.pos.stopKind = "trail"; st.pos.stopPath.push({ idx: Math.floor(now / this.ms), stop: s.stop });
        await this.pushStop(); this.publish(); return "Stop moved";
      }
      if (this.d.status !== "running") return "Deployment is paused";
      if (st.pos || st.pending) return "Ignored: already in a trade";
      if (!s.stop) { this.event("warning", `${this.d.name}: alert ignored`, "The alert had no stop price."); return "Ignored: the alert needs a stop price"; }
      if (this.blocked(now)) return "Ignored: a daily limit is reached";
      const level = (v: number) => ({ k: "level" as const, long: v, short: v });
      const none = new Uint8Array(0);
      await this.enter({ long: null, short: null, exitLong: null, exitShort: null, allow: none, trail: null, stop: level(s.stop), target: s.target ? level(s.target) : null }, 0, s.action === "buy" ? "long" : "short", now);
      this.publish();
      return st.pos ? "Opened" : "Not opened, see the activity log";
    });
  }

  setStatus(status: DeploymentRow["status"]): Promise<void> {
    return this.exclusive(async () => {
      if (status === "stopped" && (this.d.state.pos || this.d.state.pending)) throw new Error("Close the open trade before stopping");
      this.d.status = status; this.save(); this.message = status === "paused" ? "Paused: no new trades" : status === "stopped" ? "Stopped" : "Running"; this.publish();
    });
  }
  flatten(): Promise<void> {
    return this.exclusive(async () => {
      if (this.d.state.pending) await this.resolvePending(this.now());
      if (this.d.state.pending) throw new Error("An order is still being confirmed with the broker. Try again in a few seconds");
      await this.exit("manual"); this.publish();
    });
  }

  history(): { closed: Bar[]; forming: Bar | null } { return { closed: this.closed, forming: this.forming }; }
  snapshot(): Snapshot {
    const st = this.d.state, p = st.pos, now = this.now(), t = this.today(now), px = this.price;
    const next = (Math.floor(now / this.ms) + 1) * this.ms;
    const outside = this.strategy && !tradingAllowed(this.strategy.ast, now);
    return {
      id: this.d.id, price: px, priceAt: this.priceAt,
      position: p && {
        side: p.side, entry: p.entry, entryTime: p.entryTime, stop: p.stop, stopKind: p.stopKind, initialStop: p.initialStop, target: p.target, qty: st.qty, risk: p.risk,
        r: px === null ? 0 : toR(p, px), mfeR: Math.max(0, toR(p, p.mfePrice)), maeR: Math.min(0, toR(p, p.maePrice)), pnl: px === null ? 0 : (px - p.entry) * sign(p.side) * st.qty,
      },
      todayR: t.r, tradesToday: t.n, equity: st.equity,
      health: this.fails ? "retrying" : this.closed.length ? "ok" : "waiting",
      message: !this.fails && !p && !st.pending && this.d.status === "running" && outside ? "Outside its trading hours" : this.message, nextBarAt: next,
    };
  }
  private publish() { this.deps.onSnapshot?.(this.snapshot()); }
  private save() { this.deps.db.saveDeployment(this.d); }
  private event(kind: "opened" | "closed" | "stop" | "warning" | "error" | "info", title: string, body: string, r: number | null = null) {
    const env = this.d.env === "live" ? "Live" : this.d.env === "practice" ? "Practice" : "Paper";
    this.deps.notify.emit({ kind, title, body: `${body} [${env}]`, deploymentId: this.d.id, r, at: this.now() });
  }
}

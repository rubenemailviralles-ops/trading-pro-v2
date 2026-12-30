/**
 * Runs one deployed strategy. Entries, stops, trailing and exits all come from @tp/core's position
 * functions, the same ones the backtester calls; this file only supplies the clock, the prices and the orders.
 *
 * Paper: the runner decides when a stop or target is hit.
 * Broker: the broker holds the stop and target, and the runner asks it what happened.
 */
import {
  EXIT_LABEL, NEWS_TO, applyLeg, checkRange, closesAll, dueLeg, entrySignal, legWeight, makeTrade, onBarClose, openPosition, rebase, resultR, seriesFromBars, sign, sizeTrade, stopCost, tfToMs, toR, tradingAllowed,
  type Bar, type CompiledStrategy, type Costs, type Evaluated, type ExitReason, type LegPrice, type Position, type Side, type Sizing,
} from "@tp/core";
import type { Broker, LegRequest } from "../brokers/broker";
import type { Db, DeploymentRow, LiveTrade } from "../db";
import { UncertainError } from "../http";
import type { Notifier } from "../notify/notifier";
import type { GroupView } from "./group";
import type { Exposure, Guard } from "./guard";

const DAY = 86_400_000;
const RECOVER_AFTER = 10_000;

export interface Snapshot {
  id: string; price: number | null; priceAt: number;
  position: null | { side: Side; entry: number; entryTime: number; stop: number; stopKind: Position["stopKind"]; initialStop: number; target: number | null; qty: number; risk: number; r: number; mfeR: number; maeR: number; pnl: number; calc?: Sizing; legs?: { kind: "take" | "add"; part: number; price: number; done: boolean }[] };
  todayR: number; tradesToday: number; equity: number;
  health: "ok" | "waiting" | "retrying"; message: string; nextBarAt: number;
}
export interface RunnerDeps {
  db: Pick<Db, "trades" | "saveDeployment" | "closeTrade">; notify: Pick<Notifier, "emit">; broker: Broker | null;
  bars: (from: number, to: number) => Promise<Bar[]>;
  now?: () => number;
  /** Present when several markets share one account. */
  group?: GroupView | null;
  /** The prop firm guard on this account, looked up each time because it can be added while running. */
  guard?: () => Guard | null;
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
  private keep: number;
  private readonly now: () => number;

  constructor(readonly d: DeploymentRow, private strategy: CompiledStrategy | null, private deps: RunnerDeps) {
    this.ms = tfToMs(d.tf);
    this.keep = Math.max(300, strategy?.warmup(d.tf) ?? 0) + 50;
    this.now = deps.now ?? Date.now;
    if (strategy?.ast.avoidNews && this.now() > NEWS_TO - 30 * DAY) this.event("warning", `${d.name}: news calendar is running out`, "The built-in list of news dates ends on 31 December 2027. Update the app, or this strategy will stop avoiding news.");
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
        else if (!this.d.state.pos && this.d.status === "running" && this.deps.guard?.()?.row.state?.locked) this.message = this.deps.guard()!.row.state!.locked === "day" ? "Stopped for today by the prop firm guard" : "Stopped by the prop firm guard";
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
    // With a broker this comes before the prices, so a feed that is down never leaves the account unwatched.
    if (this.deps.broker) await this.guardCheck(now);
    await this.loadBars(now);
    if (!this.closed.length) { this.message = "The feed has no bars for this symbol"; return; }

    // The broker is the authority on whether a real position still exists.
    if (st.pos && this.deps.broker) { await this.syncBroker(); await this.brokerLegs(now); }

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
      const x = isEntry ? this.range(st.pos, this.price!, this.price!, this.price!, st.pos.entryIdx, true, now)
        : this.range(st.pos, this.forming.o, this.forming.h, this.forming.l, Math.floor(this.forming.t / this.ms), false, now);
      if (x) this.finish(x.slips ? this.slip(x.price, st.pos.side, false) : x.price, x.reason, now);
    } else if (st.pos && this.price !== null) this.track(st.pos, this.price);
    if (!this.deps.broker) await this.guardCheck(now);
  }
  private async guardCheck(now: number): Promise<void> {
    const guard = this.deps.guard?.(), st = this.d.state;
    if (guard && (await guard.poll(now)).locked && st.pos && !st.leg) await this.exit("guard");
  }
  /** What the guard needs to know about this strategy's open trade. */
  exposure(): Exposure {
    const { pos: p, unit, qty } = this.d.state, px = this.price;
    if (!p || px === null) return { pnl: 0, atRisk: 0 };
    const each = (unit ?? qty) * (this.d.state.calc?.rate ?? 1), money = p.risk * each, r = resultR(p, px), extra = (stopCost(p, this.costs()).total - p.risk) * each, adds = p.scale?.legs.some((l) => l.kind === "add" && !l.done);
    return { pnl: r * money, atRisk: Math.max(0, r - Math.min(resultR(p, p.stop), adds ? -1 : Infinity)) * money + extra };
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
    // An anchored VWAP needs every bar since its anchor, so its history grows.
    if (this.closed.length > this.keep * 2) this.keep = Math.max(this.keep, (this.strategy?.warmup(this.d.tf) ?? 0) + 50);
    if (this.closed.length > this.keep * 2) this.closed.splice(0, this.closed.length - this.keep);
    const p = this.forming?.c ?? this.closed.at(-1)?.c ?? null;
    if (p !== null) { this.price = p; this.priceAt = this.forming ? now : this.closed.at(-1)!.t + this.ms; }
  }

  private async barClosed(ev: Evaluated | null, i: number, newest: boolean, now: number): Promise<void> {
    const st = this.d.state, bar = this.closed[i], idx = Math.round(bar.t / this.ms);
    st.lastBar = bar.t;
    let ruleExit = false;
    if (st.pos && idx >= st.pos.entryIdx) {
      const x = this.range(st.pos, bar.o, bar.h, bar.l, idx, idx === st.pos.entryIdx, Math.min(now, bar.t + this.ms));
      if (x && !this.deps.broker) {
        this.finish(x.slips ? this.slip(x.price, st.pos.side, false) : x.price, x.reason, Math.min(now, bar.t + this.ms), x.ambiguous);
      } else if (this.strategy && ev) {
        const { exit, stopMoved } = onBarClose(st.pos, ev, i, idx, this.strategy.ast);
        if (exit) { await this.exit(exit, exit === "session" || exit === "news" ? bar.c : undefined); ruleExit = true; }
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

  /** checkRange, plus the bookkeeping for simulated partials and adds. With a broker those are real orders, sent by brokerLegs. */
  private range(p: Position, o: number, h: number, l: number, idx: number, isEntry: boolean, time: number) {
    const st = this.d.state, had = p.scale?.fills.length ?? 0;
    const priceOf: LegPrice = this.deps.broker ? null : (leg, level) => this.slip(level, p.side, leg.kind === "add");
    const x = checkRange(p, o, h, l, idx, isEntry, priceOf, time);
    if (p.scale && p.scale.fills.length > had) {
      st.qty = p.scale.size * st.unit!;
      this.save();
      for (const f of p.scale.fills.slice(had)) this.legEvent(f.kind, f.part, f.price);
    }
    return x;
  }
  private legEvent(kind: "take" | "add", part: number, price: number): void {
    const p = this.d.state.pos!, pct = `${Math.round(part * 100)}%`;
    this.event("stop", `${this.d.name}: ${kind === "take" ? `took ${pct} off` : `added ${pct}`}`, `At ${fmt(price)} on ${this.d.symbol} (${rText(toR(p, price))}). ${rText(p.scale!.banked)} banked so far.`);
  }
  private legRequest(): LegRequest {
    const { pos, leg } = this.d.state;
    return { kind: leg!.kind, side: pos!.side, qty: leg!.qty, stop: pos!.stop, target: pos!.target, clientId: leg!.clientId, before: leg!.before };
  }
  /** Sends partial profits and adds to the broker when price reaches them, one confirmed order at a time. */
  private async brokerLegs(now: number): Promise<void> {
    const st = this.d.state, broker = this.deps.broker!;
    if (!st.pos?.scale || !broker.leg || this.price === null) return;
    if (st.leg) {
      const r = await broker.recoverLeg!(st.ref!, this.legRequest());
      if (r) this.legDone(r, now);
      else if (now - st.leg.at > RECOVER_AFTER) { st.leg = null; this.save(); }
      else return;
    }
    for (let leg = dueLeg(st.pos, this.price); leg; leg = dueLeg(st.pos, this.price)) {
      if (closesAll(st.pos, leg)) { await this.exit("target"); return; }
      st.seq++;
      // Written down before it leaves, like an entry, so a lost reply is looked up and never sent twice.
      st.leg = { kind: leg.kind, atR: leg.atR, clientId: `tp-${this.d.id.slice(0, 12)}-${st.seq}`, at: now, before: st.qty, qty: legWeight(st.pos, leg) * st.unit! };
      this.save();
      try { this.legDone(await broker.leg(st.ref!, this.legRequest()), now); }
      catch (e) {
        const what = leg.kind === "take" ? "partial profit" : "add";
        if (e instanceof UncertainError) { this.event("warning", `${this.d.name}: ${what} not confirmed`, "The broker's reply was lost. Checking what happened before doing anything else."); return; }
        st.leg = null; leg.done = true; this.save();
        await this.syncBroker();
        if (st.pos) this.event("warning", `${this.d.name}: ${what} failed`, `${(e as Error).message} The rest of the trade continues with its stop in place.`);
        return;
      }
    }
  }
  private legDone(r: { ref: Record<string, string>; price: number | null; qty: number }, now: number): void {
    const st = this.d.state, p = st.pos!, k = st.leg!, leg = p.scale!.legs.find((l) => !l.done && l.kind === k.kind && l.atR === k.atR);
    st.leg = null; st.ref = r.ref;
    if (leg && !(r.qty > 0)) { leg.done = true; this.event("info", `${this.d.name}: ${k.kind === "take" ? "partial profit" : "add"} skipped`, "It is smaller than the broker's minimum size."); }
    else if (leg) {
      const price = r.price ?? leg.price;
      st.qty += k.kind === "take" ? -r.qty : r.qty;
      applyLeg(p, leg, price, Math.floor(now / this.ms), now, r.qty / st.unit!);
      this.legEvent(k.kind, p.scale!.fills.at(-1)!.part, price);
    }
    this.save();
  }

  private today(now: number): { r: number; n: number } {
    const day = Math.floor(now / DAY), all = this.deps.db.trades(this.d.id);
    const n = all.filter((t) => Math.floor(t.entryTime / DAY) === day).length + (this.d.state.pos && Math.floor(this.d.state.pos.entryTime / DAY) === day ? 1 : 0);
    return { r: this.deps.group ? this.deps.group.todayR(now) : all.filter((t) => Math.floor(t.exitTime / DAY) === day).reduce((a, t) => a + t.r, 0), n };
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

  /** What this trade pays: the broker's own commission where it tells us, otherwise the costs the strategy was tested with. */
  private costs(): Costs { return this.d.state.calc?.costs ?? this.d.costs; }
  private async enter(ev: Evaluated, i: number, side: Side, now: number): Promise<void> {
    if (this.price === null) return;
    const { group } = this.deps, guard = this.deps.guard?.() ?? null;
    if (group && !group.claim()) { this.event("info", `${this.d.name}: signal skipped`, `A ${side} signal on ${this.d.symbol}, but ${this.d.group!.maxOpen} ${this.d.group!.maxOpen === 1 ? "trade is" : "trades are"} already open in this group.`); return; }
    try {
      const why = await guard?.claim(this.d.id, this.d.riskPct, now);
      if (why) { this.event("info", `${this.d.name}: signal skipped`, `${why}.`); return; }
      await this.enterNow(ev, i, side, now, this.price);
    } finally { group?.release(); guard?.release(this.d.id); }
  }
  private async enterNow(ev: Evaluated, i: number, side: Side, now: number, price: number): Promise<void> {
    const st = this.d.state, { broker } = this.deps;
    const quote = broker ? price : this.slip(price, side, true);
    const o = openPosition(ev, side, i, quote, now, Math.floor(now / this.ms));
    if (!o.ok) { this.event("warning", `${this.d.name}: signal skipped`, `${o.why}.`); return; }
    const pos = o.pos;
    if (!broker) {
      const calc = sizeTrade(pos, this.deps.group?.equity() ?? st.equity, this.d.riskPct, this.d.costs);
      st.calc = calc; this.opened(pos, calc.qty * (pos.scale?.unit ?? 1), null);
      return;
    }
    const { equity } = await broker.account();
    st.equity = equity;
    const fee = (await broker.fee?.(this.d.symbol)) ?? null, costs = fee === null ? this.d.costs : { ...this.d.costs, commissionBps: fee }, rate = (await broker.rate?.(this.d.symbol)) ?? 1, share = pos.scale?.unit ?? 1;
    // Sized for the price it will probably get, not the one on the screen, so slippage on the way in doesn't add risk.
    const plan = sizeTrade(rebase(pos, this.slip(quote, side, true)), equity, this.d.riskPct, costs, { rate });
    const qty = await broker.size(this.d.symbol, plan.money * share, plan.total, quote);
    if (!(qty > 0)) { this.event("warning", `${this.d.name}: signal skipped`, `Risking ${this.d.riskPct}% is less than the smallest size the broker accepts for this stop.`); return; }
    // Written down before the order leaves, so a crash or lost reply can be reconciled instead of repeated.
    st.seq++;
    st.pending = { clientId: `tp-${this.d.id.slice(0, 12)}-${st.seq}`, at: now, pos, qty, calc: sizeTrade(rebase(pos, this.slip(quote, side, true)), equity, this.d.riskPct, costs, { rate, qty: qty / share }) };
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
    const real = rebase(pos, f.price), c = this.d.state.pending?.calc;
    // Worked out again with the price and quantity that were really filled.
    this.d.state.calc = c ? sizeTrade(real, c.equity, c.riskPct, c.costs, { rate: c.rate, qty: f.qty / (real.scale?.unit ?? 1) }) : null;
    this.opened(real, f.qty, f.ref);
  }
  private opened(pos: Position, qty: number, ref: Record<string, string> | null): void {
    const st = this.d.state;
    st.pos = pos; st.qty = qty; st.unit = qty / (pos.scale?.unit ?? 1); st.leg = null; st.ref = ref; st.pending = null;
    if (!this.deps.broker) st.seq++;
    this.save();
    this.event("opened", `${this.d.name}: ${pos.side} ${this.d.symbol}`, `Entry ${fmt(pos.entry)}, stop ${fmt(pos.stop)}, ${pos.target === null ? "no target" : `target ${fmt(pos.target)}`}.${st.calc ? ` If the stop is hit it loses ${st.calc.loss.toFixed(2)}, costs included: ${st.calc.pct.toFixed(2)}% of the account.` : ""}`);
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
    if (p.scale) { const r = resultR(p, price); p.scale.hi = Math.max(p.scale.hi, r); p.scale.lo = Math.min(p.scale.lo, r); }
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
    const t = makeTrade(p, this.deps.db.trades(this.d.id).length + 1, Math.max(p.entryIdx, Math.floor(time / this.ms)), time, price, reason, ambiguous, this.costs());
    const live: LiveTrade = { ...t, deploymentId: this.d.id, qty: st.qty, pnl: t.r * stopCost(p, this.costs()).total * (st.unit ?? st.qty) * (st.calc?.rate ?? 1), ...(st.calc && { calc: st.calc }) };
    if (!this.deps.broker) st.equity += live.pnl;
    st.pos = null; st.ref = null; st.qty = 0; st.unit = 0; st.leg = null; st.calc = null;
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
      if (this.d.state.leg && this.deps.broker) { this.price ??= this.d.state.pos?.entry ?? null; await this.brokerLegs(this.now()); }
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
        r: px === null ? 0 : resultR(p, px), mfeR: p.scale ? p.scale.hi : Math.max(0, toR(p, p.mfePrice)), maeR: p.scale ? p.scale.lo : Math.min(0, toR(p, p.maePrice)), pnl: px === null ? 0 : resultR(p, px) * p.risk * (st.unit ?? st.qty) * (st.calc?.rate ?? 1), ...(st.calc && { calc: st.calc }),
        ...(p.scale && { legs: p.scale.legs.map(({ kind, part, price, done }) => ({ kind, part, price, done })) }),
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

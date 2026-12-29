/**
 * Position state machine. The backtester and the live runner both drive positions through these
 * functions, so stops, targets, trailing and exits cannot behave differently between them.
 *
 * Fill rules, all chosen to avoid flattering results:
 *  - A signal on a closed bar fills at the next bar's open.
 *  - If one bar touches both stop and target, the stop is assumed to have come first.
 *  - A gap through the stop fills at the open, not at the stop price.
 *  - Trailing and break-even moves take effect from the next bar.
 *  - If one bar touches the stop and a level where profit is taken, the profit is not counted. If it
 *    touches the stop and a level where size is added, the size was added first, which loses more.
 */
import type { LegRule } from "../lang/ast";
import type { DistRule, Evaluated } from "../lang/compile";
import type { Val } from "../lang/functions";
import type { Side } from "../types";

export type ExitReason = "stop" | "trail" | "breakeven" | "target" | "signal" | "time" | "session" | "news" | "guard" | "manual" | "broker" | "end";
export const EXIT_LABEL: Record<ExitReason, string> = {
  stop: "Stop", trail: "Trailing stop", breakeven: "Break-even stop", target: "Target", signal: "Exit rule",
  time: "Time exit", session: "Session end", news: "Closed before news", guard: "Prop firm guard", manual: "Closed by hand", broker: "Closed at broker", end: "End of data",
};

/** One partial profit or added entry that has filled. */
export interface LegFill { idx: number; time: number; kind: "take" | "add"; price: number; /** Share of the first entry. */ part: number }
/**
 * Bookkeeping for a trade that changes size. Sizes are weights: 1 is the size that would lose 1R at the
 * first stop. With planned adds the first entry is smaller, so that even with every add filled and the
 * stop hit, the whole trade still loses about 1R.
 */
export interface Scale {
  /** Weight of the first entry. */
  unit: number;
  size: number;
  /** Average price of what is open. */
  avg: number;
  /** R already realised by partial exits, before commission. */
  banked: number;
  /** Weight times price of every fill so far, for commission. */
  turn: number;
  /** Best and worst open result in R. */
  hi: number; lo: number;
  legs: (LegRule & { price: number; done: boolean })[];
  fills: LegFill[];
}

export interface Position {
  /** Present only when the rules take partial profits or add to the trade. */
  scale?: Scale;
  side: Side;
  entryTime: number;
  /** Bar index the entry filled on. Live positions count from their own entry bar. */
  entryIdx: number;
  entry: number;
  initialStop: number;
  /** Price distance of 1R. */
  risk: number;
  stop: number;
  stopKind: "stop" | "trail" | "breakeven";
  target: number | null;
  /** Most favourable and most adverse price seen while the trade was open. */
  mfePrice: number;
  maePrice: number;
  mfeIdx: number;
  barsHeld: number;
  /** Every stop change, so replay can draw the stop as it was at any moment. */
  stopPath: { idx: number; stop: number }[];
}
export interface Exit { price: number; reason: ExitReason; ambiguous: boolean; /** false when the exit is a resting limit, which has no slippage */ slips: boolean }

const at = (v: Val, i: number) => (typeof v === "number" ? v : v[i]);
export const sign = (s: Side): 1 | -1 => (s === "long" ? 1 : -1);

/** Price distance for a rule, or an absolute level converted to a distance. NaN when it can't be computed. */
function distance(rule: DistRule, side: Side, i: number, entry: number, risk: number, favourable: boolean): number {
  switch (rule.k) {
    case "price": return at(rule.v, i);
    case "pct": return (entry * rule.v) / 100;
    case "r": return risk * rule.v;
    case "level": {
      const v = side === "long" ? rule.long : rule.short;
      return v === undefined ? NaN : (at(v, i) - entry) * sign(side) * (favourable ? 1 : -1);
    }
  }
}

export type OpenResult = { ok: true; pos: Position } | { ok: false; why: string };

/** @param i signal bar; its values set the stop and target. @param fill the actual entry price. */
export function openPosition(ev: Evaluated, side: Side, i: number, fill: number, time: number, entryIdx: number): OpenResult {
  const d = sign(side);
  const risk = distance(ev.stop, side, i, fill, NaN, false);
  if (!(risk > 0) || !Number.isFinite(risk)) return { ok: false, why: "Stop was on the wrong side of the entry or not available yet" };
  // Below a millionth of price the "risk" is rounding noise and R would explode.
  if (risk < fill * 1e-6) return { ok: false, why: "Stop was too close to the entry" };
  const stop = fill - d * risk;
  if (stop <= 0) return { ok: false, why: "Stop would be below zero" };
  let target: number | null = null;
  if (ev.target) {
    const t = distance(ev.target, side, i, fill, risk, true);
    if (!(t > 0) || !Number.isFinite(t)) return { ok: false, why: "Target was on the wrong side of the entry or not available yet" };
    target = fill + d * t;
  }
  return {
    ok: true,
    pos: {
      ...(ev.legs?.length ? { scale: planScale(ev.legs, d, fill, risk) } : {}),
      side, entryTime: time, entryIdx, entry: fill, initialStop: stop, risk, stop, stopKind: "stop", target,
      mfePrice: fill, maePrice: fill, mfeIdx: entryIdx, barsHeld: 0, stopPath: [{ idx: entryIdx, stop }],
    },
  };
}

/** Share of the full planned size that goes in at the first entry. */
export const firstShare = (legs: LegRule[]) => 1 / (1 + legs.reduce((a, l) => a + (l.kind === "add" ? l.part * (1 + l.atR) : 0), 0));
/** How a trade that takes profit in parts or adds to itself is laid out. */
export function planScale(legs: LegRule[], d: number, entry: number, risk: number): Scale {
  const unit = firstShare(legs);
  return {
    unit, size: unit, avg: entry, banked: 0, turn: unit * entry, hi: 0, lo: 0, fills: [],
    // Nearest first, so a bar that crosses several levels fills them in the order price met them.
    legs: legs.map((l) => ({ ...l, price: entry + d * l.atR * risk, done: false })).sort((a, b) => Math.abs(a.atR) - Math.abs(b.atR)),
  };
}
/** The planned position moved onto the price the broker actually gave. The stop stays where it is; 1R is re-measured. */
export function rebase(p: Position, fill: number): Position {
  const d = sign(p.side), dist = (fill - p.initialStop) * d;
  // A fill beyond the stop is about to be stopped out; keep the planned R so the loss is still measurable.
  const risk = dist > 0 ? dist : p.risk;
  return { ...p, entry: fill, risk, mfePrice: fill, maePrice: fill, ...(p.scale && { scale: planScale(p.scale.legs.map(({ kind, part, atR }) => ({ kind, part, atR })), d, fill, risk) }) };
}
/** Result of the whole trade in R if what is still open closed at this price, before commission. */
export function resultR(p: Position, price: number): number {
  const s = p.scale;
  return s ? s.banked + (s.size * (price - s.avg) * sign(p.side)) / p.risk : toR(p, price);
}
/** Books a partial profit or an add. `weight` defaults to the planned amount; brokers may round it. */
export function applyLeg(p: Position, leg: Scale["legs"][number], price: number, idx: number, time: number, weight = legWeight(p, leg)): void {
  const s = p.scale!;
  leg.done = true;
  if (!(weight > 0)) return;
  if (leg.kind === "take") { s.banked += (weight * (price - s.avg) * sign(p.side)) / p.risk; s.size -= weight; }
  else { s.avg = (s.avg * s.size + price * weight) / (s.size + weight); s.size += weight; }
  s.turn += weight * price;
  s.fills.push({ idx, time, kind: leg.kind, price, part: weight / s.unit });
}
export const legWeight = (p: Position, leg: LegRule) => { const s = p.scale!, w = leg.part * s.unit; return leg.kind === "take" ? Math.min(w, s.size) : w; };
/** True when a take would close everything that is left, which makes it the end of the trade. */
export const closesAll = (p: Position, leg: LegRule) => leg.kind === "take" && p.scale!.size - legWeight(p, leg) < p.scale!.unit * 1e-6;
/** The next partial or add that price has reached, for live trading where each one is an order of its own. */
export function dueLeg(p: Position, price: number): Scale["legs"][number] | null {
  const d = sign(p.side);
  return p.scale?.legs.find((l) => !l.done && (l.atR > 0 ? (price - l.price) * d >= 0 : (price - l.price) * d <= 0)) ?? null;
}

/** Supplies the real price for a partial or add, for example with slippage. null means the broker handles sizes. */
export type LegPrice = ((leg: LegRule, level: number) => number) | null;
/** checkRange for a trade that changes size on the way. */
function checkScaled(p: Position, o: number, h: number, l: number, idx: number, isEntryBar: boolean, priceOf: LegPrice, time: number): Exit | null {
  const s = p.scale!, long = p.side === "long", d = sign(p.side), adverse = long ? l : h, favourable = long ? h : l, { target } = p;
  const see = (x: number) => { const r = resultR(p, x); if (r > s.hi) s.hi = r; if (r < s.lo) s.lo = r; };
  const up = (x: number) => { improve(p, long, x, idx); see(x); }, down = (x: number) => { worsen(p, long, x); see(x); };
  const open = priceOf ? s.legs.filter((g) => !g.done) : [];
  const fill = (g: Scale["legs"][number], level: number): Exit | null => {
    up(level); down(level);
    if (closesAll(p, g)) { g.done = true; return { price: level, reason: "target", ambiguous: false, slips: true }; }
    applyLeg(p, g, priceOf!(g, level), idx, time);
    return null;
  };
  if (!isEntryBar) {
    if ((o - p.stop) * d <= 0) { down(o); return { price: o, reason: p.stopKind, ambiguous: false, slips: true }; }
    if (target !== null && (o - target) * d >= 0) { up(o); return { price: o, reason: "target", ambiguous: false, slips: false }; }
    for (const g of open) if (g.atR > 0 ? (o - g.price) * d >= 0 : (o - g.price) * d <= 0) { const x = fill(g, o); if (x) return x; }
  }
  const ahead = open.filter((g) => !g.done && g.atR > 0 && (favourable - g.price) * d >= 0 && (target === null || (target - g.price) * d > 0));
  const hitTarget = target !== null && (favourable - target) * d >= 0;
  if ((adverse - p.stop) * d <= 0) {
    up(o);
    for (const g of open) if (!g.done && g.kind === "add" && (g.atR < 0 ? (g.price - p.stop) * d > 0 : ahead.includes(g))) fill(g, g.price);
    down(p.stop);
    return { price: p.stop, reason: p.stopKind, ambiguous: hitTarget || ahead.length > 0, slips: true };
  }
  down(adverse);
  for (const g of ahead) { const x = fill(g, g.price); if (x) return x; }
  if (hitTarget) { up(target!); return { price: target!, reason: "target", ambiguous: false, slips: false }; }
  for (const g of open) if (!g.done && g.atR < 0 && (adverse - g.price) * d <= 0) { fill(g, g.price); down(adverse); }
  up(favourable);
  return null;
}

/** Tests a price range against the resting stop and target, updating excursions. Works for a full bar or a single live tick. */
export function checkRange(p: Position, o: number, h: number, l: number, idx: number, isEntryBar: boolean, priceOf: LegPrice = null, time = 0): Exit | null {
  if (p.scale) return checkScaled(p, o, h, l, idx, isEntryBar, priceOf, time);
  // Hot path: runs for every bar in a trade, so it allocates nothing unless the trade ends.
  const long = p.side === "long", adverse = long ? l : h, favourable = long ? h : l, { stop, target } = p;
  const hitStop = long ? adverse <= stop : adverse >= stop, hitTarget = target !== null && (long ? favourable >= target : favourable <= target);

  if (!isEntryBar) {
    if (long ? o <= stop : o >= stop) { worsen(p, long, o); return { price: o, reason: p.stopKind, ambiguous: false, slips: true }; }
    if (target !== null && (long ? o >= target : o <= target)) { improve(p, long, o, idx); return { price: o, reason: "target", ambiguous: false, slips: false }; }
  }
  if (hitStop) {
    // Only the open is certain to have traded before the stop, so later highs don't count as excursion.
    improve(p, long, o, idx); worsen(p, long, stop);
    return { price: stop, reason: p.stopKind, ambiguous: hitTarget, slips: true };
  }
  worsen(p, long, adverse);
  if (hitTarget) { improve(p, long, target!, idx); return { price: target!, reason: "target", ambiguous: false, slips: false }; }
  improve(p, long, favourable, idx);
  return null;
}
function worsen(p: Position, long: boolean, x: number): void { if (long ? x < p.maePrice : x > p.maePrice) p.maePrice = x; }
function improve(p: Position, long: boolean, x: number, idx: number): void { if (long ? x > p.mfePrice : x < p.mfePrice) { p.mfePrice = x; p.mfeIdx = idx; } }

export interface CloseDecision { exit: ExitReason | null; stopMoved: boolean }

/** Runs once per closed bar while in a trade: moves the stop, then looks for rule-based exits. */
export function onBarClose(
  p: Position, ev: Evaluated, i: number, idx: number,
  rules: { breakevenR?: number; maxBars?: number; closeAtSessionEnd: boolean },
): CloseDecision {
  const d = sign(p.side);
  p.barsHeld++;
  const mfeR = ((p.mfePrice - p.entry) * d) / p.risk;
  let stop = p.stop, kind = p.stopKind;
  // A stop only ever tightens.
  if (rules.breakevenR !== undefined && mfeR >= rules.breakevenR && ((p.scale?.avg ?? p.entry) - stop) * d > 0) { stop = p.scale?.avg ?? p.entry; kind = "breakeven"; }
  if (ev.trail && mfeR >= ev.trail.afterR) {
    const t = distance(ev.trail.dist, p.side, i, p.entry, p.risk, true), x = p.mfePrice - d * t;
    if (t > 0 && (x - stop) * d > 0) { stop = x; kind = "trail"; }
  }
  const stopMoved = stop !== p.stop;
  if (stopMoved) { p.stop = stop; p.stopKind = kind; p.stopPath.push({ idx: idx + 1, stop }); }

  const rule = p.side === "long" ? ev.exitLong : ev.exitShort;
  const exit: ExitReason | null = rule?.[i] === 1 ? "signal"
    : rules.maxBars !== undefined && p.barsHeld >= rules.maxBars ? "time"
      : rules.closeAtSessionEnd && ev.allow[i] === 0 ? "session" : ev.newsExit?.[i] === 1 ? "news" : null;
  return { exit, stopMoved };
}

export const toR = (p: Pick<Position, "side" | "entry" | "risk">, price: number) => ((price - p.entry) * sign(p.side)) / p.risk;

/** Entry signal on a closed bar. If both sides fire at once the bar is ambiguous and is skipped. */
export function entrySignal(ev: Evaluated, i: number): Side | null {
  if (!ev.allow[i] || ev.quiet?.[i] === 1 || ev.newsExit?.[i] === 1) return null;
  const l = ev.long?.[i] === 1, s = ev.short?.[i] === 1;
  return l === s ? null : l ? "long" : "short";
}

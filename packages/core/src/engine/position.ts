/**
 * Position state machine. The backtester and the live runner both drive positions through these
 * functions, so stops, targets, trailing and exits cannot behave differently between them.
 *
 * Fill rules, all chosen to avoid flattering results:
 *  - A signal on a closed bar fills at the next bar's open.
 *  - If one bar touches both stop and target, the stop is assumed to have come first.
 *  - A gap through the stop fills at the open, not at the stop price.
 *  - Trailing and break-even moves take effect from the next bar.
 */
import type { DistRule, Evaluated } from "../lang/compile";
import type { Val } from "../lang/functions";
import type { Side } from "../types";

export type ExitReason = "stop" | "trail" | "breakeven" | "target" | "signal" | "time" | "session" | "manual" | "broker" | "end";
export const EXIT_LABEL: Record<ExitReason, string> = {
  stop: "Stop", trail: "Trailing stop", breakeven: "Break-even stop", target: "Target", signal: "Exit rule",
  time: "Time exit", session: "Session end", manual: "Closed by hand", broker: "Closed at broker", end: "End of data",
};

export interface Position {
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
      side, entryTime: time, entryIdx, entry: fill, initialStop: stop, risk, stop, stopKind: "stop", target,
      mfePrice: fill, maePrice: fill, mfeIdx: entryIdx, barsHeld: 0, stopPath: [{ idx: entryIdx, stop }],
    },
  };
}

/** Tests a price range against the resting stop and target, updating excursions. Works for a full bar or a single live tick. */
export function checkRange(p: Position, o: number, h: number, l: number, idx: number, isEntryBar: boolean): Exit | null {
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
  if (rules.breakevenR !== undefined && mfeR >= rules.breakevenR && (p.entry - stop) * d > 0) { stop = p.entry; kind = "breakeven"; }
  if (ev.trail && mfeR >= ev.trail.afterR) {
    const t = distance(ev.trail.dist, p.side, i, p.entry, p.risk, true), x = p.mfePrice - d * t;
    if (t > 0 && (x - stop) * d > 0) { stop = x; kind = "trail"; }
  }
  const stopMoved = stop !== p.stop;
  if (stopMoved) { p.stop = stop; p.stopKind = kind; p.stopPath.push({ idx: idx + 1, stop }); }

  const rule = p.side === "long" ? ev.exitLong : ev.exitShort;
  const exit: ExitReason | null = rule?.[i] === 1 ? "signal"
    : rules.maxBars !== undefined && p.barsHeld >= rules.maxBars ? "time"
      : rules.closeAtSessionEnd && ev.allow[i] === 0 ? "session" : null;
  return { exit, stopMoved };
}

export const toR = (p: Pick<Position, "side" | "entry" | "risk">, price: number) => ((price - p.entry) * sign(p.side)) / p.risk;

/** Entry signal on a closed bar. If both sides fire at once the bar is ambiguous and is skipped. */
export function entrySignal(ev: Evaluated, i: number): Side | null {
  if (!ev.allow[i]) return null;
  const l = ev.long?.[i] === 1, s = ev.short?.[i] === 1;
  return l === s ? null : l ? "long" : "short";
}

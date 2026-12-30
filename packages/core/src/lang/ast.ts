import type { Session, Zone } from "../time";

export interface Span { line: number; col: number; endCol: number }

export type Expr =
  | { k: "num"; v: number; at: Span }
  | { k: "name"; name: string; at: Span }
  | { k: "call"; fn: string; args: Expr[]; at: Span }
  | { k: "bin"; op: BinOp; l: Expr; r: Expr; at: Span }
  | { k: "not"; e: Expr; at: Span }
  | { k: "neg"; e: Expr; at: Span }
  | { k: "prev"; e: Expr; n: number; at: Span }
  | { k: "on"; e: Expr; tf: string; at: Span };

export type BinOp = "+" | "-" | "*" | "/" | ">" | "<" | ">=" | "<=" | "==" | "!=" | "and" | "or" | "crossUp" | "crossDown";

/** How far away a stop, target or trail sits. */
export type Distance =
  | { k: "price"; e: Expr }
  | { k: "pct"; v: number }
  | { k: "r"; v: number }
  /** An absolute price, which can differ per side. */
  | { k: "level"; long?: Expr; short?: Expr };

/** Part of the trade taken off, or added, when price reaches a level measured in R from the first entry. */
export interface LegRule { kind: "take" | "add"; /** Share of the first entry, 0.5 = half. */ part: number; atR: number }

export interface ClockWindow { from: number; to: number; zone: Zone }

export interface StrategyAst {
  name: string;
  lets: { name: string; e: Expr; at: Span }[];
  long?: Expr;
  short?: Expr;
  exitLong?: Expr;
  exitShort?: Expr;
  stop?: Distance;
  target?: Distance;
  trail?: { dist: Distance; afterR: number };
  breakevenR?: number;
  legs: LegRule[];
  /** Minutes either side of major US news with no new trades. */
  avoidNews?: number;
  closeBeforeNews: boolean;
  maxBars?: number;
  closeAtSessionEnd: boolean;
  sessions: Session[];
  /** 0 = Sunday. Empty means every day. */
  days: number[];
  window?: ClockWindow;
  maxTradesPerDay?: number;
  riskPct: number;
}

export interface ScriptError extends Span { message: string }

const PREC: Record<BinOp, number> = {
  or: 1, and: 2, ">": 4, "<": 4, ">=": 4, "<=": 4, "==": 4, "!=": 4, crossUp: 4, crossDown: 4, "+": 5, "-": 5, "*": 6, "/": 6,
};
const WORD: Partial<Record<BinOp, string>> = { crossUp: "crosses above", crossDown: "crosses below" };

/** Which settings of a drawing are moments. */
const MOMENTS: Record<string, number[]> = { line: [0, 2, 4], level: [0], avwap: [0], after: [0] };
export const moment = (ms: number): string => new Date(ms).toISOString().slice(0, 16).replace("T", " ");

export function clock(m: number): string {
  return `${String(Math.floor(m / 60)).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
}

/** Canonical source text. Doubles as the memoisation key when evaluating. */
export function show(e: Expr, parent = 0): string {
  switch (e.k) {
    case "num": return String(e.v);
    case "name": return e.name;
    case "call": {
      const isRange = e.fn === "range_high" || e.fn === "range_low";
      const times = MOMENTS[e.fn], given = e.fn === "line" && e.args[4]?.k === "num" && e.args[4].v === 0 ? e.args.slice(0, 4) : e.args;
      const args = given.map((a, i) => (a.k !== "num" ? show(a) : isRange && i < 2 ? clock(a.v) : times?.includes(i) ? `"${moment(a.v)}"` : show(a)));
      return `${e.fn}(${args.join(", ")})`;
    }
    case "neg": return `-${show(e.e, 7)}`;
    case "not": { const s = `not ${show(e.e, 3)}`; return parent > 3 ? `(${s})` : s; }
    case "prev": return `${show(e.e, 9)}[${e.n}]`;
    case "on": return `${show(e.e, 9)} on ${e.tf}`;
    case "bin": {
      const p = PREC[e.op];
      const s = `${show(e.l, p)} ${WORD[e.op] ?? e.op} ${show(e.r, p + 1)}`;
      return p < parent ? `(${s})` : s;
    }
  }
}

export function walk(e: Expr, f: (e: Expr) => void): void {
  f(e);
  switch (e.k) {
    case "call": e.args.forEach((a) => walk(a, f)); break;
    case "bin": walk(e.l, f); walk(e.r, f); break;
    case "not": case "neg": case "prev": case "on": walk(e.e, f); break;
  }
}

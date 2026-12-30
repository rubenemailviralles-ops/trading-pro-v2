/**
 * Turns a strategy into one line of text for the Trading Pro robot in cTrader (apps/ctrader-bot). The robot is
 * the same file for every strategy; this line tells it what to do. It holds rules only, never anything about an
 * account, and ends with a checksum so a line that was cut off while pasting is refused.
 */
import { firstShare } from "../engine/position";
import type { Session, Zone } from "../time";
import { tfToMs, type Timeframe } from "../types";
import { show, type Distance, type Expr, type StrategyAst } from "./ast";
import { expandAst } from "./expand";
import { FUNCTIONS } from "./functions";

const ZONE: Record<Zone, number> = { utc: 0, london: 1, newyork: 2, tokyo: 3 };
const HOURS: Record<Session, [Zone, number, number]> = { asia: ["tokyo", 540, 1080], london: ["london", 480, 1020], newyork: ["newyork", 480, 1020] };
const OPS: Record<string, string> = { "+": "add", "-": "sub", "*": "mul", "/": "div", ">": "gt", "<": "lt", ">=": "ge", "<=": "le", "==": "eq", "!=": "ne", and: "and", or: "or", crossUp: "up", crossDown: "down" };
/** Also written in C#, in Program.cs of the robot. */
export function checksum(s: string): string { let h = 2166136261; for (let i = 0; i < s.length; i++) h = Math.imul(h ^ s.charCodeAt(i), 16777619) >>> 0; return h.toString(36); }

export function toBotCode(rules: StrategyAst, tf: Timeframe, warmup: number): string {
  const ast = expandAst(rules);
  const lets = new Map(ast.lets.map((l) => [l.name, l.e])), out: string[] = [], known = new Map<string, number>(), base = tfToMs(tf) / 1000;
  const sub = (e: Expr): Expr => { switch (e.k) { case "num": return e; case "name": return lets.has(e.name) ? sub(lets.get(e.name)!) : e; case "call": return { ...e, args: e.args.map(sub) }; case "bin": return { ...e, l: sub(e.l), r: sub(e.r) }; default: return { ...e, e: sub(e.e) }; } };
  const n = (v: number) => (Number.isInteger(v) ? String(v) : String(+v.toPrecision(12)).includes("e") ? v.toFixed(12) : String(+v.toPrecision(12)));
  /** Adds the steps that work out an expression and returns the number of the last one. */
  function node(e: Expr, sec: number): number {
    const key = `${sec}|${show(e)}`, old = known.get(key);
    if (old !== undefined) return old;
    const add = (...parts: (string | number)[]) => { out.push(["n", sec, ...parts].join()); known.set(key, out.length - 1); return out.length - 1; };
    switch (e.k) {
      case "num": return add("num", n(e.v));
      case "name": return add(e.name);
      case "neg": return add("neg", node(e.e, sec));
      case "not": return add("not", node(e.e, sec));
      case "prev": return add("prev", node(e.e, sec), e.n);
      case "bin": return add(OPS[e.op], node(e.l, sec), node(e.r, sec));
      case "on": { const to = tfToMs(e.tf) / 1000; if (to === sec) return node(e.e, sec); const inner = node(e.e, to); return add("on", inner, to); }
      case "call": { const kinds = FUNCTIONS[e.fn].args; return add(e.fn, ...e.args.map((a, i) => (kinds[i] === "src" || kinds[i] === "cond" ? node(a, sec) : a.k === "num" ? (kinds[i] === "time" ? Math.round(a.v / 1000) : n(a.v)) : ZONE[(a as { name: Zone }).name]))); }
    }
  }
  const at = (e?: Expr) => (e ? node(sub(e), base) : -1);
  const dist = (what: string, d?: Distance) => { if (!d) return []; switch (d.k) { case "price": return [`d,${what},price,${at(d.e)}`]; case "pct": return [`d,${what},pct,${n(d.v)}`]; case "r": return [`d,${what},r,${n(d.v)}`]; case "level": return [`d,${what},level,${at(d.long)},${at(d.short)}`]; } };
  const lines = [`r,${at(ast.long)},${at(ast.short)},${at(ast.exitLong)},${at(ast.exitShort)}`, ...dist("stop", ast.stop), ...dist("target", ast.target), ...dist("trail", ast.trail?.dist)];
  const zone = ZONE[ast.window?.zone ?? "utc"];
  const text = ["TP1", `h,${base},${n(ast.riskPct)},${Math.max(500, Math.ceil(warmup * 1.3) + 60)},${n(ast.breakevenR ?? 0)},${ast.maxBars ?? 0},${ast.maxTradesPerDay ?? 0},${+ast.closeAtSessionEnd},${+ast.closeBeforeNews},${(ast.avoidNews ?? 0) * 60},${n(ast.trail?.afterR ?? 0)},${n(+firstShare(ast.legs).toFixed(8))}`,
    ...out, ...lines, ...ast.sessions.map((s) => { const [z, f, t] = HOURS[s]; return `s,${ZONE[z]},${f},${t}`; }), ...(ast.window ? [`w,${zone},${ast.window.from},${ast.window.to}`] : []), ...(ast.days.length ? [`y,${zone},${ast.days.join(".")}`] : []),
    ...[...ast.legs].sort((a, b) => Math.abs(a.atR) - Math.abs(b.atR)).map((l) => `l,${l.kind},${n(l.part)},${n(l.atR)}`)].join(";");
  return `${text};c,${checksum(text)}`;
}

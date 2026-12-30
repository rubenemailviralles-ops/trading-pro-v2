/** Replaces the indicators from macros.ts with the basic functions they stand for. */
import type { Expr, Distance, StrategyAst } from "./ast";
import { FUNCTIONS, SOURCES } from "./functions";
import { parseExpr } from "./parser";

const NAMES = ["a", "b"], templates = new Map<string, Expr>(), done = new WeakMap<Expr, Expr>();
/** `types` says for each of NAMES whether it stands for a condition. */
const template = (text: string, types = ""): Expr => { const key = types + text; let e = templates.get(key); if (!e) templates.set(key, (e = parseExpr(text, Object.fromEntries(NAMES.map((n, i) => [n, types[i] === "c" ? "cond" : "price"]))))); return e; };
function put(e: Expr, args: Record<string, Expr>): Expr {
  switch (e.k) {
    case "num": return e;
    case "name": return args[e.name] ?? e;
    case "call": return { ...e, args: e.args.map((x) => put(x, args)) };
    case "bin": return { ...e, l: put(e.l, args), r: put(e.r, args) };
    default: return { ...e, e: put(e.e, args) };
  }
}
/** One step: what this call stands for, or null when it is a basic function. */
export function unfold(e: Expr): Expr | null {
  const known = done.get(e); if (known) return known;
  let out: Expr | null = null;
  if (e.k === "name" && SOURCES[e.name]?.text) out = template(SOURCES[e.name].text!);
  else if (e.k === "call" && FUNCTIONS[e.fn].text) {
    const def = FUNCTIONS[e.fn], args: Record<string, Expr> = {}; let k = 0, types = "";
    const plain = e.args.map((x, i) => { if (def.args[i] === "src" || def.args[i] === "cond") { types += def.args[i][0]; args[NAMES[k++]] = x; return NAMES[k - 1]; } return x.k === "num" ? x.v : x.k === "name" ? x.name : NaN; });
    out = put(template(def.text!(plain), types), args);
  }
  if (out) done.set(e, out);
  return out;
}
/** All the way down. */
export function expand(e: Expr): Expr {
  const x = unfold(e); if (x) return expand(x);
  switch (e.k) {
    case "num": case "name": return e;
    case "call": return { ...e, args: e.args.map(expand) };
    case "bin": return { ...e, l: expand(e.l), r: expand(e.r) };
    default: return { ...e, e: expand(e.e) };
  }
}
const some = (e?: Expr) => e && expand(e);
const dist = <D extends Distance | undefined>(d: D): D => (d?.k === "price" ? { ...d, e: expand(d.e) } : d?.k === "level" ? { ...d, long: some(d.long), short: some(d.short) } : d) as D;
/** The same strategy in basic functions only, for the exports. */
export const expandAst = (a: StrategyAst): StrategyAst => ({ ...a, lets: a.lets.map((l) => ({ ...l, e: expand(l.e) })), long: some(a.long), short: some(a.short), exitLong: some(a.exitLong), exitShort: some(a.exitShort), stop: dist(a.stop), target: dist(a.target), trail: a.trail && { ...a.trail, dist: dist(a.trail.dist) } });

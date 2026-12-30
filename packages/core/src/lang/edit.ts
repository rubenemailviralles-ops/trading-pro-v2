/** Changes to the text of a strategy made by buttons instead of typing. Everything not touched stays exactly as written. */
import { show, walk, type Expr } from "./ast";
import { parse } from "./parser";

interface Statement { text: string; from: number; to: number }
/** Lines that belong together: a rule and the and/or lines or open brackets that continue it. */
function statements(lines: string[]): Statement[] {
  const out: Statement[] = []; let depth = 0;
  lines.forEach((raw, i) => {
    const t = raw.replace(/"[^"]*"|“[^”]*”/g, '""').replace(/#.*/, "").trim(); if (!t) return;
    const more = out.length > 0 && (depth > 0 || /^(?:and|or)\b/i.test(t)); if (!more) depth = 0;
    for (const c of t) depth += c === "(" ? 1 : c === ")" ? -1 : 0;
    if (more) { const s = out[out.length - 1]; s.text += ` ${raw.replace(/#.*/, "").trim()}`; s.to = i; } else out.push({ text: raw.replace(/#(?=(?:[^"]*"[^"]*")*[^"]*$).*/, "").trim(), from: i, to: i });
  });
  return out;
}
const NAME = /^([A-Za-z_]\w*)\s*=(?!=)/, norm = (s: string) => s.toLowerCase().replace(/\s+/g, " ");
const join = (lines: string[]) => lines.join("\n").replace(/\n{3,}/g, "\n\n").replace(/^\n+/, "").replace(/\s*$/, "\n");
const splice = (lines: string[], s: Statement, by: string[]) => [...lines.slice(0, s.from), ...by, ...lines.slice(s.to + 1)];

export const defined = (script: string): string[] => statements(script.split("\n")).flatMap((s) => NAME.exec(s.text)?.[1] ?? []);
/** Adds definitions, or replaces those that already have that name. */
export function define(script: string, defs: { name: string; def: string }[]): string {
  let lines = script.split("\n");
  for (const d of defs) {
    const st = statements(lines), old = st.find((s) => NAME.exec(s.text)?.[1] === d.name), text = `${d.name} = ${d.def}`;
    if (old) { lines = splice(lines, old, [text]); continue; }
    const last = st.filter((s) => NAME.test(s.text)).at(-1) ?? st.find((s) => /^strategy\b/i.test(s.text));
    lines = last ? [...lines.slice(0, last.to + 1), ...(NAME.test(last.text) ? [] : [""]), text, ...lines.slice(last.to + 1)] : [text, ...lines];
  }
  return join(lines);
}
/** Gives names that are in the script their new definition, and leaves the rest alone. */
export const redefine = (script: string, defs: { name: string; def: string }[]): string => { const has = new Set(defined(script)), use = defs.filter((d) => has.has(d.name)); return use.length ? define(script, use) : script; };

export type Head = "long when" | "short when" | "exit long when" | "exit short when";
const starts = (s: Statement, head: string) => norm(s.text).startsWith(`${head} `);
/** Sets a condition. how: instead of the present one, together with it, or either of the two. */
export function setRule(script: string, head: Head, cond: string, how: "replace" | "and" | "or"): string {
  const lines = script.split("\n"), st = statements(lines), old = st.find((s) => starts(s, head));
  if (!old) {
    const order: Head[] = ["long when", "short when", "exit long when", "exit short when"], before = st.filter((s) => NAME.test(s.text) || /^strategy\b/i.test(s.text) || order.slice(0, order.indexOf(head)).some((h) => starts(s, h))).at(-1), at = before ? before.to + 1 : 0;
    return join([...lines.slice(0, at), ...(before && (NAME.test(before.text) || /^strategy\b/i.test(before.text)) ? [""] : []), `${head} ${cond}`, ...lines.slice(at)]);
  }
  if (how === "replace") return join(splice(lines, old, [`${head} ${cond}`]));
  const was = old.text.slice(head.length).trim(), loose = (x: string, op: string) => (op === "and" && /\bor\b/i.test(x) ? `(${x})` : x);
  if (norm(was).includes(norm(cond))) return script;
  return join(splice(lines, old, how === "and" ? [`${head} ${loose(was, "and")}`, `  and ${loose(cond, "and")}`] : [`${head} (${was})`, `  or (${cond})`]));
}
/** Takes one rule out. */
export function dropRule(script: string, head: Head): string { const lines = script.split("\n"), s = statements(lines).find((x) => starts(x, head)); return s ? join(splice(lines, s, [])) : script; }
/** Puts the stop or target at a price line. Sides without an entry need none. */
export function setExitAt(script: string, what: "stop" | "target", at: { long: string; short: string }): string {
  let lines = script.split("\n"); const { ast } = parse(script);
  for (;;) { const old = statements(lines).find((s) => new RegExp(`^${what}\\b`, "i").test(s.text)); if (!old) break; lines = splice(lines, old, []); }
  const rows = [...(ast.long || !ast.short ? [`${what} long at ${at.long}`] : []), ...(ast.short ? [`${what} short at ${at.short}`] : [])], st = statements(lines), after = st.filter((s) => NAME.test(s.text) || /^(?:strategy|long|short|exit|stop)\b/i.test(s.text)).at(-1);
  const i = after ? after.to + 1 : lines.length; return join([...lines.slice(0, i), ...rows, ...lines.slice(i)]);
}
const uses = (e: Expr, names: Set<string>): boolean => { let hit = false; walk(e, (x) => { if (x.k === "name" && names.has(x.name)) hit = true; }); return hit; };
/** What is left of a condition once the parts that mention these names are gone. */
function without(e: Expr, names: Set<string>): Expr | null {
  if (e.k === "bin" && (e.op === "and" || e.op === "or")) { const l = without(e.l, names), r = without(e.r, names); return l && r ? { ...e, l, r } : l ?? r; }
  return uses(e, names) ? null : e;
}
/** Every name that is built on one of these. */
function reach(script: string, names: string[]): Set<string> { const all = new Set(names), { ast } = parse(script); for (const l of ast.lets) if (uses(l.e, all)) all.add(l.name); return all; }
/** Is this name part of an entry, exit, stop or target? */
export function inRules(script: string, names: string[]): boolean { const all = reach(script, names), lines = script.split("\n"); return statements(lines).some((s) => !NAME.test(s.text) && [...s.text.matchAll(/[A-Za-z_]\w*/g)].some((m) => all.has(m[0]))); }
/** Takes names out of the strategy, with every part of a rule that needs them. */
export function forget(script: string, names: string[]): string {
  const all = reach(script, names), { ast, errors } = parse(script); let lines = script.split("\n"), noStop = false;
  const conds: [Head, Expr | undefined][] = [["long when", ast.long], ["short when", ast.short], ["exit long when", ast.exitLong], ["exit short when", ast.exitShort]];
  if (!errors.length) for (const [head, e] of conds) { if (!e || !uses(e, all)) continue; const s = statements(lines).find((x) => starts(x, head)), left = without(e, all); if (s) lines = splice(lines, s, left ? [`${head} ${show(left)}`] : []); }
  for (;;) {
    const bad = statements(lines).find((s) => { const n = NAME.exec(s.text)?.[1]; return n ? all.has(n) : [...s.text.replace(/"[^"]*"/g, "").matchAll(/[A-Za-z_]\w*/g)].some((m) => all.has(m[0])); });
    if (!bad) break; if (/^stop\b/i.test(bad.text)) noStop = true; lines = splice(lines, bad, []);
  }
  // Half a stop is no stop: both sides go back to a plain one.
  if (noStop) { for (;;) { const s = statements(lines).find((x) => /^stop\b/i.test(x.text)); if (!s) break; lines = splice(lines, s, []); } lines.push("stop 2 * atr(14)"); }
  return join(lines);
}

"use client";
/** Turns something on the chart (a drawing or an indicator) into a rule, by choosing instead of typing. */
import { define, defined, dropRule, explain, forget, parse, setExitAt, setRule, type ReadyRule, type Scale } from "@tp/core";
import { useMemo, useState } from "react";
import { cn } from "@/lib/format";
import { useWorkspace } from "@/lib/store";
import { Button, Dialog, Input, Notice, Select } from "../ui";

export interface Usable { title: string; note?: string; lines: { name: string; label: string; def: string }[]; edges?: [string, string] | null; ideas?: ReadyRule[]; settings?: React.ReactNode }
interface Choice { id: string; group: "Enter a trade" | "Only trade when" | "Leave a trade"; say: string; kind: "entry" | "filter" | "exit" | "stop" | "target"; long?: string; short?: string }

/** The example a new strategy starts with. It goes as soon as there is a real rule. */
const EXAMPLE = /^long when fast crosses above slow\nshort when fast crosses below slow$/m, isExample = (s: string) => EXAMPLE.test(s) && /^fast = ema\(close, 20\)$/m.test(s);
export const paneOf = (scale: Scale | undefined) => (scale === "cond" ? "cond" : scale === "price" ? "price" : "value");

function choices(pick: string, u: Usable, scale: "cond" | "price" | "value", level: string): Choice[] {
  const [a, b] = pick === "*" && u.edges ? u.edges : [pick, pick], out: Choice[] = (u.ideas ?? []).map((x, i) => ({ id: `idea${i}`, group: x.filter ? "Only trade when" : "Enter a trade", say: x.say, kind: x.filter ? "filter" : "entry", long: x.long, short: x.short }));
  const E = "Enter a trade", F = "Only trade when", X = "Leave a trade", n = level;
  if (scale === "cond") return [...out, { id: "clong", group: E, say: "Buy when it happens", kind: "entry", long: a }, { id: "cshort", group: E, say: "Sell when it happens", kind: "entry", short: a }, { id: "cfilter", group: F, say: "It is true", kind: "filter", long: a, short: a }];
  if (scale === "value") return [...out, { id: "vup", group: E, say: `Buy when it crosses above ${n}`, kind: "entry", long: `${a} crosses above ${n}` }, { id: "vdown", group: E, say: `Sell when it crosses below ${n}`, kind: "entry", short: `${a} crosses below ${n}` }, { id: "vupsell", group: E, say: `Buy when it crosses below ${n}`, kind: "entry", long: `${a} crosses below ${n}` }, { id: "vdownsell", group: E, say: `Sell when it crosses above ${n}`, kind: "entry", short: `${a} crosses above ${n}` }, { id: "vabove", group: F, say: `It is above ${n}`, kind: "filter", long: `${a} > ${n}`, short: `${a} > ${n}` }, { id: "vbelow", group: F, say: `It is below ${n}`, kind: "filter", long: `${a} < ${n}`, short: `${a} < ${n}` }];
  const pad = "0.1 * atr(14)";
  return [...out,
    { id: "break", group: E, say: "Buy when price closes above it, sell when price closes below it", kind: "entry", long: `close crosses above ${a}`, short: `close crosses below ${b}` }, { id: "bounce", group: E, say: "Trade the bounce, both ways", kind: "entry", long: `low <= ${a} and close > ${b}`, short: `high >= ${b} and close < ${a}` },
    { id: "breaklong", group: E, say: "Buy when price closes above it", kind: "entry", long: `close crosses above ${a}` }, { id: "bouncelong", group: E, say: "Buy when price touches it and closes back above", kind: "entry", long: `low <= ${a} and close > ${b}` },
    { id: "breakshort", group: E, say: "Sell when price closes below it", kind: "entry", short: `close crosses below ${b}` }, { id: "bounceshort", group: E, say: "Sell when price touches it and closes back below", kind: "entry", short: `high >= ${b} and close < ${a}` },
    { id: "side", group: F, say: "Buys above it, sells below it", kind: "filter", long: `close > ${a}`, short: `close < ${b}` }, ...(a !== b ? [{ id: "inside", group: F, say: "Price is inside it", kind: "filter", long: `close < ${a} and close > ${b}`, short: `close < ${a} and close > ${b}` } as const] : []),
    { id: "exit", group: X, say: "Close when price closes on the wrong side of it", kind: "exit", long: `close crosses below ${b}`, short: `close crosses above ${a}` },
    { id: "stop", group: X, say: "Stop loss just beyond it", kind: "stop", long: `${b} - ${pad}`, short: `${a} + ${pad}` }, { id: "target", group: X, say: "Take profit at it", kind: "target", long: a, short: b }];
}
/** The strategy with the choice worked in. */
function apply(script: string, u: Usable, pick: string, c: Choice, how: "replace" | "and" | "or"): string {
  const text = [c.long, c.short].join(" "), need = u.lines.filter((l) => new RegExp(`\\b${l.name}\\b`).test(text)), example = isExample(script);
  let s = define(script, need); const { ast } = parse(s);
  if (c.kind === "stop" || c.kind === "target") return setExitAt(s, c.kind, { long: c.long!, short: c.short! });
  if (c.kind === "exit") { if (ast.long && c.long) s = setRule(s, "exit long when", c.long, "or"); if (ast.short && c.short) s = setRule(s, "exit short when", c.short, "or"); return s; }
  if (c.kind === "filter") { if (ast.long && c.long) s = setRule(s, "long when", c.long, "and"); if (ast.short && c.short) s = setRule(s, "short when", c.short, "and"); return s; }
  if (example) s = forget(s, ["fast", "slow"]);
  const way = example ? "replace" : how;
  if (way === "replace") { if (!c.long) s = dropRule(s, "long when"); if (!c.short) s = dropRule(s, "short when"); }
  if (c.long) s = setRule(s, "long when", c.long, way); if (c.short) s = setRule(s, "short when", c.short, way);
  return s;
}

export function UseDialog({ u, onClose, onDone }: { u: Usable; onClose: () => void; onDone: (script: string, said: string) => void }) {
  const script = useWorkspace((s) => s.script), [pick, setPick] = useState(u.edges ? "*" : u.lines[0].name), [id, setId] = useState<string | null>(null), [how, setHow] = useState<"replace" | "and" | "or">("and"), [level, setLevel] = useState("50");
  const vars = useMemo(() => parse(define(script, u.lines)).vars, [script, u.lines]), scale = paneOf(vars.get(pick === "*" ? u.edges![0] : pick)), all = choices(pick, u, scale, Number.isFinite(Number(level)) && level.trim() ? level.trim() : "0"), c = all.find((x) => x.id === id) ?? all[0];
  const next = useMemo(() => apply(script, u, pick, c, how), [script, u, pick, c, how]), bad = parse(next).errors[0], said = useMemo(() => (bad ? [] : explain(parse(next).ast)), [next, bad]), asks = c.kind === "entry" && !isExample(script) && /^\s*(?:long|short) when/m.test(script);
  const show = { entry: ["Buy", "Sell"], filter: ["Buy", "Sell"], exit: ["Close buys early", "Close sells early"], stop: ["Stop loss"], target: ["Take profit"] }[c.kind];
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={u.title} description={u.note} wide>
      <div className="space-y-5">
        {u.settings}
        {u.lines.length > 1 && <label className="block"><span className="mb-1 block text-sm text-ink2">Which line?</span><Select label="Which line?" className="w-full" value={pick} onChange={(v) => { setPick(v); setId(null); }} options={[...(u.edges ? [{ value: "*", label: "The whole of it, top to bottom" }] : []), ...u.lines.map((l) => ({ value: l.name, label: l.label }))]} /></label>}
        {scale === "value" && <label className="block"><span className="mb-1 block text-sm text-ink2">Level to compare it with</span><Input inputMode="decimal" value={level} onChange={(e) => setLevel(e.target.value.replace(/[^\d.-]/g, ""))} className="max-w-32" /></label>}
        {(["Enter a trade", "Only trade when", "Leave a trade"] as const).map((g) => { const xs = all.filter((x) => x.group === g); return !!xs.length && <fieldset key={g}><legend className="mb-1.5 text-sm font-medium">{g}</legend><div className="divide-y rounded-md border">{xs.map((x) => <label key={x.id} className={cn("flex cursor-pointer items-center gap-3 px-3 py-2.5 text-sm hover:bg-raised", x.id === c.id && "bg-raised")}><input type="radio" name="use" checked={x.id === c.id} onChange={() => setId(x.id)} className="size-4 shrink-0 accent-[var(--color-sel)]" />{x.say}</label>)}</div></fieldset>; })}
        {asks && <label className="block"><span className="mb-1 block text-sm text-ink2">You already have an entry. This one is</span><Select label="How to combine" className="w-full" value={how} onChange={setHow} options={[{ value: "and", label: "Needed as well: both must be true" }, { value: "or", label: "Another way in: either one is enough" }, { value: "replace", label: "Instead of it" }]} /></label>}
        <section aria-label="Your system will be" className="rounded-md border bg-bg p-3 text-sm"><h3 className="mb-1.5 font-medium">Your system will be</h3>{bad ? <Notice kind="error">{bad.message}</Notice> : <dl className="space-y-1">{said.filter((x) => show.includes(x.label)).map((x) => <div key={x.label} className="grid grid-cols-[6.5rem_minmax(0,1fr)] gap-2"><dt className={cn("text-ink2", x.label === "Buy" && "text-up", x.label === "Sell" && "text-down")}>{x.label}</dt><dd>{x.text}</dd></div>)}</dl>}</section>
        <Button variant="primary" className="h-12 w-full text-base" disabled={!!bad || next === script} onClick={() => onDone(next, said.find((x) => show.includes(x.label))?.text ?? "")}>{next === script ? "Already in your system" : "Add to my system"}</Button>
      </div>
    </Dialog>
  );
}
export const isUsed = (script: string, names: string[]) => { const d = new Set(defined(script)); return names.some((n) => d.has(n)); };

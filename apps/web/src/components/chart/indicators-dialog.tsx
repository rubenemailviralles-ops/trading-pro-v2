"use client";
/** The list of indicators, and the ones already on the chart with their settings. */
import { FAVOURITES, INDICATORS, INDICATOR_GROUPS, define, defined, forget, inRules, lineName, nameIndicator, ideaRule, parse, show, usesDrawings, type Expr, type Indicator } from "@tp/core";
import { ChevronRight, Search, Trash2 } from "lucide-react";
import { useMemo, useState } from "react";
import { useWorkspace } from "@/lib/store";
import { Button, Dialog, Input, Tip } from "../ui";
import { UseDialog, type Usable } from "./use-dialog";

/** The numbers inside an expression that are settings, in reading order, and the same expression with one changed. */
function settings(e: Expr): number[] { const out: number[] = []; edit(e, (v) => { out.push(v); return v; }); return out; }
function edit(e: Expr, f: (v: number) => number): Expr { switch (e.k) { case "num": return { ...e, v: f(e.v) }; case "name": return e; case "call": return { ...e, args: e.args.map((a) => edit(a, f)) }; case "bin": return { ...e, l: edit(e.l, f), r: edit(e.r, f) }; default: return { ...e, e: edit(e.e, f) }; } }

export function IndicatorsDialog({ onClose, change }: { onClose: () => void; change: (script: string, said?: string) => void }) {
  const script = useWorkspace((s) => s.script), [q, setQ] = useState(""), [pick, setPick] = useState<{ x: Indicator; v: string[]; ref: string } | null>(null), k = q.trim().toLowerCase();
  const { ast } = useMemo(() => parse(script), [script]), mine = ast.lets.filter((l) => !usesDrawings({ ...ast, long: l.e, short: undefined, exitLong: undefined, exitShort: undefined, stop: undefined, target: undefined, trail: undefined }));
  const hits = k ? INDICATORS.filter((x) => k.split(/\s+/).every((w) => `${x.name} ${x.also} ${x.group}`.toLowerCase().includes(w))) : [];
  const open = (x: Indicator) => setPick({ x, v: x.inputs.map((i) => String(i[1])), ref: nameIndicator(x, defined(script)) });
  if (pick) {
    const { x, v, ref } = pick, nums = v.map(Number), ok = nums.every((n, i) => n > 0 && (Number.isInteger(n) || !Number.isInteger(x.inputs[i][1]) || /multipl|factor|deviat|percent|limit|swing %|errors/i.test(x.inputs[i][0])));
    const lines = x.lines(ok ? nums : x.inputs.map((i) => i[1])).map((l) => ({ name: lineName(ref, l.key), label: l.label, def: l.def })), has = (n: string) => lines.find((l) => l.name === `${ref}_${n}`)?.name;
    const edges = has("top") && has("bottom") ? ([has("top")!, has("bottom")!] as [string, string]) : null;
    const u: Usable = { title: x.name, lines, edges, ideas: x.ideas.map((i) => ({ ...i, long: ideaRule(i.long, ref), short: ideaRule(i.short, ref) })), settings: <>
      {x.inputs.length > 0 && <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">{x.inputs.map(([label], i) => <label key={label} className="block"><span className="mb-1 block text-sm text-ink2">{label}</span><Input inputMode="decimal" value={v[i]} aria-invalid={!(Number(v[i]) > 0)} onChange={(e) => setPick({ ...pick, v: v.map((y, j) => (j === i ? e.target.value.replace(/[^\d.]/g, "") : y)) })} /></label>)}</div>}
      <Button className="w-full" disabled={!ok} onClick={() => { change(define(script, lines), `${x.name} is on the chart`); onClose(); }}>Only show it on the chart</Button></> };
    return <UseDialog key={ref} u={u} onClose={() => setPick(null)} onDone={(s, said) => { change(define(s, lines.filter((l) => !defined(s).includes(l.name))), `${x.name} is in your system${said ? `: ${said}` : ""}`); onClose(); }} />;
  }
  const row = (x: Indicator) => <li key={x.id}><button type="button" onClick={() => open(x)} className="flex w-full items-center justify-between gap-3 px-3 py-2.5 text-left text-sm hover:bg-raised"><span>{x.name}</span><ChevronRight className="size-4 shrink-0 text-ink3" /></button></li>;
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Indicators" wide>
      <div className="relative mb-4"><Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-ink3" /><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder={`Search ${INDICATORS.length} indicators`} aria-label="Search indicators" className="pl-9" /></div>
      {k ? hits.length ? <ul className="divide-y rounded-md border">{hits.map(row)}</ul> : <p className="py-6 text-sm text-ink2">Nothing matches “{q}”.</p> : <>
        {mine.length > 0 && <details open={mine.length < 7} className="mb-4 rounded-md border"><summary className="px-3 py-2.5 text-sm font-medium">On your chart ({mine.length})</summary><ul className="divide-y border-t">{mine.map((l) => { const nums = settings(l.e); return (
          <li key={l.name} className="flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2 text-sm"><span className="min-w-0 flex-1 basis-40"><span className="block truncate font-medium">{l.name.replace(/^my_/, "").replace(/_/g, " ")}</span><span className="block truncate font-mono text-xs text-ink3">{show(l.e)}</span></span>
            {nums.length > 0 && nums.length <= 4 && <span className="flex gap-1.5">{nums.map((n, i) => <input key={`${i}-${n}`} aria-label={`${l.name} setting ${i + 1}`} inputMode="decimal" defaultValue={n} onBlur={(e) => { const to = Number(e.target.value); if (!e.target.value.trim() || !Number.isFinite(to) || to === n) return; let j = 0; const next = define(script, [{ name: l.name, def: show(edit(l.e, (y) => (j++ === i ? to : y))) }]); if (parse(next).errors.length) { e.target.value = String(n); return; } change(next); }} className="num h-8 w-16 rounded-sm border border-line2 bg-bg px-2 text-sm pointer-coarse:h-10" />)}</span>}
            <Tip text={inRules(script, [l.name]) ? "Remove, with the rules that use it" : "Remove"}><Button variant="ghost" size="icon" aria-label={`Remove ${l.name}`} onClick={() => change(forget(script, [l.name]), inRules(script, [l.name]) ? "Removed, together with the rules that used it" : "Removed")}><Trash2 className="size-3.5" /></Button></Tip></li>); })}</ul></details>}
        <div className="space-y-2">{INDICATOR_GROUPS.map((g) => { const xs = g === "Favourites" ? FAVOURITES.map((id) => INDICATORS.find((x) => x.id === id)!) : INDICATORS.filter((x) => x.group === g); return <details key={g} open={g === "Favourites"} className="rounded-md border"><summary className="px-3 py-2.5 text-sm font-medium">{g} <span className="font-normal text-ink3">{xs.length}</span></summary><ul className="divide-y border-t">{xs.map(row)}</ul></details>; })}</div></>}
    </Dialog>
  );
}

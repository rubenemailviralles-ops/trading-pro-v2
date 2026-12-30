"use client";
/** Drawing and indicators on a strategy's chart: the toolbar, what is selected, and how it gets into the rules. */
import { GROUPS, TOOLS, explain, forget, inRules, nameShape, redefine, parse, shapeEdges, shapeLines, tfToMs, type BarSeries, type DrawnName, type Pt, type Shape, type ToolId } from "@tp/core";
import { Check, Magnet, MousePointer2, Trash2, Undo2, Wrench, X } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from "react";
import { toast } from "sonner";
import type { PlotData } from "@/lib/backtest.worker";
import { cn } from "@/lib/format";
import { useWorkspace, type Market } from "@/lib/store";
import { Button, Dialog, Input, Tip } from "../ui";
import { IndicatorsDialog } from "./indicators-dialog";
import type { PriceChart } from "./price-chart";
import { SHAPE_COLORS, ShapeLayer, type Band } from "./shape-layer";
import { UseDialog, isUsed, type Usable } from "./use-dialog";

const QUICK: ToolId[] = ["trend", "hline", "channel", "fib", "rect", "longpos", "brush", "text"], WITH_TEXT = new Set<ToolId>(["text", "note", "callout", "comment", "pricenote", "signpost", "flag", "up", "down", "left", "right"]);
const ICONS = ["⭐", "🔥", "✅", "❌", "⚠️", "🚀", "🎯", "💰", "🐂", "🐻", "❓", "📌"];
/** Pairs of lines that belong together get a filled area between them, such as Michael's Bands or a fair value gap. */
export function bandsOf(plots: PlotData[]): Band[] {
  const out: Band[] = [], find = (re: RegExp) => plots.find((p) => !p.pane && re.test(p.id)), pair = (a: RegExp, b: RegExp, kind: Band["kind"]) => { const t = find(a), l = find(b); if (t && l) out.push({ top: t.values, bottom: l.values, kind }); };
  pair(/^michaels_fast\(/, /^michaels_slow\(/, "trend"); if (!out.length) pair(/^michaels_top\(/, /^michaels_bottom\(/, "plain");
  pair(/^bull_fvg_top\(/, /^bull_fvg_bottom\(/, "bull"); pair(/^bear_fvg_top\(/, /^bear_fvg_bottom\(/, "bear"); pair(/^bull_ob_top\(/, /^bull_ob_bottom\(/, "bull"); pair(/^bear_ob_top\(/, /^bear_ob_bottom\(/, "bear"); pair(/^ichi_span_a\(/, /^ichi_span_b\(/, "trend");
  for (const x of ["bb", "kc", "env", "se", "vwap"]) pair(new RegExp(`^${x}_upper\\(`), new RegExp(`^${x}_lower\\(`), "plain"); pair(/^dc_upper\(/, /^dc_lower\(/, "plain");
  return out;
}
const here = (s: Shape, m: Market) => s.source === m.source && s.symbol === m.symbol;
/** What the drawings on this market are called, for the plain-English reader. */
export function drawnNames(shapes: Shape[], m: Market, bars: BarSeries | null): DrawnName[] {
  return shapes.filter((s) => here(s, m)).flatMap((s): DrawnName[] => {
    const l = shapeLines(s, bars), e = shapeEdges(s, l), code = (x: typeof l) => x.map((y) => `${y.name} = ${y.def}`).join("\n"); if (!l.length || TOOLS[s.tool].group === "Measure" && s.tool === "daterange" || s.tool === "vline") return [];
    if (/^fib/.test(s.tool)) return l.flatMap((x) => { const r = x.label.replace(/^\D+/, ""); return [{ label: `fib ${r}`, name: x.name, def: code([x]) }, { label: `${r} fib`, name: x.name, def: code([x]), also: [`${r} level`, r] }]; });
    const also = ({ rect: ["zone", "box", "area"], hline: ["level", "line"], hray: ["level", "line"], trend: ["trendline", "line"], avwap: ["anchored vwap"], shoulders: ["neckline"] } as Partial<Record<ToolId, string[]>>)[s.tool];
    return e ? [{ label: s.label, name: e[0], def: code(l.filter((x) => e.includes(x.name))), edges: e, also }] : [{ label: s.label, name: l[0].name, def: code([l[0]]), also }];
  });
}

export function useStudio(on: boolean, o: { pc: RefObject<PriceChart | null>; host: RefObject<HTMLDivElement | null>; bars: BarSeries; plots: PlotData[]; stamp: number; drawing: boolean }) {
  const w = useWorkspace(), layer = useRef<ShapeLayer | null>(null), past = useRef<{ shapes: Shape[]; script: string }[]>([]), [canUndo, setCanUndo] = useState(false), [sel, setSel] = useState<string | null>(null), [tool, setTool] = useState<ToolId | null>(null), [draft, setDraft] = useState(0), [magnet, setMagnet] = useState(true);
  const { bars, plots, stamp } = o, m = w.market, mine = useMemo(() => w.shapes.filter((s) => here(s, m)), [w.shapes, m]), names = useCallback((s: Shape) => shapeLines(s, bars).map((l) => l.name), [bars]);
  const used = useMemo(() => new Set(mine.filter((s) => isUsed(w.script, names(s))).map((s) => s.id)), [mine, w.script, names]), bands = useMemo(() => (on ? bandsOf(plots) : []), [on, plots]);
  const change = useCallback((x: { shapes?: Shape[]; script?: string }) => { const s = useWorkspace.getState(); past.current = [...past.current.slice(-49), { shapes: s.shapes, script: s.script }]; setCanUndo(true); s.edit(x); }, []);
  const undo = useCallback(() => { const p = past.current.pop(); setCanUndo(past.current.length > 0); if (p) useWorkspace.getState().edit(p); setSel(null); }, []);
  const add = useCallback((t: ToolId, pts: Pt[]) => {
    const s = useWorkspace.getState(), mk = s.market, x: Shape = { id: crypto.randomUUID(), tool: t, pts, ...nameShape(t, s.shapes), source: mk.source, symbol: mk.symbol, tf: mk.tf, ...(t === "icon" && { text: "⭐" }) };
    change({ shapes: [...s.shapes, x].slice(-200) }); setTool(null); setSel(x.id);
  }, [change]);
  const move = useCallback((id: string, pts: Pt[]) => { const s = useWorkspace.getState(), shapes = s.shapes.map((x) => (x.id === id ? { ...x, pts } : x)), x = shapes.find((y) => y.id === id)!, script = redefine(s.script, shapeLines(x, s.bars)); change({ shapes, ...(script !== s.script && { script }) }); }, [change]);
  const patch = useCallback((id: string, p: Partial<Shape>) => useWorkspace.getState().edit({ shapes: useWorkspace.getState().shapes.map((x) => (x.id === id ? { ...x, ...p } : x)) }), []);
  const remove = useCallback((id: string) => {
    const s = useWorkspace.getState(), x = s.shapes.find((y) => y.id === id); if (!x) return; const n = shapeLines(x, s.bars).map((l) => l.name), was = isUsed(s.script, n), ruled = inRules(s.script, n);
    change({ shapes: s.shapes.filter((y) => y.id !== id), ...(was && { script: forget(s.script, n) }) }); setSel(null); if (ruled) toast(`${x.label} was part of your system`, { description: "The rules that used it are gone too.", action: { label: "Undo", onClick: undo } });
  }, [change, undo]);
  const act = useRef({ add, move }); act.current = { add, move };
  // The chart is rebuilt when the time zone changes, so the layer follows it.
  useEffect(() => { if (!on || !o.pc.current || !o.host.current) return; const l = new ShapeLayer(o.pc.current, o.host.current, { select: setSel, add: (t, p) => act.current.add(t, p), move: (i, p) => act.current.move(i, p), draft: setDraft }); layer.current = l; (window as unknown as { __shapes: unknown }).__shapes = (id: string) => l.spots(id); return () => { l.destroy(); layer.current = null; }; }, [on, o.pc, o.host, o.pc.current]); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => { layer.current?.set(bars, tfToMs(bars.tf), mine, sel, used, bands); }, [bars, mine, sel, used, bands, stamp]);
  useEffect(() => { const l = layer.current; if (!l) return; l.editable = o.drawing; l.magnet = magnet; l.use(o.drawing ? tool : null); }, [tool, o.drawing, magnet, stamp]);
  useEffect(() => { if (!o.drawing) { setSel(null); setTool(null); } }, [o.drawing]);
  useEffect(() => {
    if (!on || !o.drawing) return;
    const k = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest("input, textarea, [role=dialog]")) return; if (e.key === "Escape" && (tool || sel)) { e.stopImmediatePropagation(); setTool(null); setSel(null); } if (e.key === "Enter") layer.current?.finish(); if ((e.key === "Delete" || e.key === "Backspace") && sel) remove(sel); if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "z") { e.preventDefault(); undo(); } };
    window.addEventListener("keydown", k, true); return () => window.removeEventListener("keydown", k, true);
  }, [on, o.drawing, tool, sel, remove, undo]);
  return { mine, used, sel: mine.find((s) => s.id === sel) ?? null, setSel, tool, setTool, draft, finish: () => layer.current?.finish(), magnet, setMagnet, undo, canUndo, change, patch, remove };
}
export type StudioState = ReturnType<typeof useStudio>;

export function StudioBar({ s, bars, onDone }: { s: StudioState; bars: BarSeries; onDone: () => void }) {
  const [all, setAll] = useState(false), [use, setUse] = useState<Usable | null>(null), { sel, tool } = s, T = tool && TOOLS[tool], lines = useMemo(() => (sel ? shapeLines(sel, bars) : []), [sel, bars]);
  const pick = (t: ToolId | null) => { s.setSel(null); s.setTool(t); setAll(false); }, need = T ? T.pts : 0;
  const chip = (t: ToolId) => <Button key={t} variant="ghost" aria-pressed={tool === t} onClick={() => pick(tool === t ? null : t)} className={cn(tool === t && "bg-raised text-sel")}>{({ trend: "Trend line", hline: "Level", channel: "Channel", fib: "Fib", rect: "Zone", longpos: "Position", brush: "Brush", text: "Text" } as Partial<Record<ToolId, string>>)[t]}</Button>;
  return (
    <div className="shrink-0 border-t bg-panel" data-testid="studio-bar">
      {T && <p role="status" className="flex items-center justify-between gap-3 border-b px-3 py-1.5 text-sm"><span><b className="font-medium">{T.name}.</b> <span className="text-ink2">{need === 0 ? "Draw with your finger or mouse" : need === -1 ? "Tap each point, then Done" : s.draft === 0 && T.hint ? T.hint : `Tap point ${s.draft + 1} of ${need}. Drag to look around`}</span></span>{need === -1 && s.draft > 1 && <Button size="sm" variant="primary" onClick={s.finish}><Check className="size-3.5" />Done</Button>}</p>}
      {sel && !tool && <div className="space-y-2 border-b px-3 py-2">
        <div className="flex flex-wrap items-center gap-x-2 gap-y-1">
          <Input aria-label="Name of this drawing" key={sel.id} defaultValue={sel.label} maxLength={40} onBlur={(e) => { const v = e.target.value.trim(); if (v && v !== sel.label) s.patch(sel.id, { label: v }); else e.target.value = sel.label; }} className="min-w-40 flex-1" />
          <span className="flex max-sm:order-last max-sm:w-full" role="group" aria-label="Colour">{SHAPE_COLORS.map((c, i) => <button key={c} type="button" aria-label={`Colour ${i + 1}`} aria-pressed={(sel.color ?? 0) === i} onClick={() => s.patch(sel.id, { color: i })} className="grid size-7 place-items-center pointer-coarse:size-9"><i className={cn("size-4 rounded-full", (sel.color ?? 0) === i && "ring-2 ring-ink ring-offset-2 ring-offset-panel")} style={{ background: c }} /></button>)}</span>
          <Tip text="Delete"><Button variant="ghost" size="icon" className="ml-auto" aria-label={`Delete ${sel.label}`} onClick={() => s.remove(sel.id)}><Trash2 className="size-4" /></Button></Tip>
        </div>
        {WITH_TEXT.has(sel.tool) && <Input aria-label="Text" key={`${sel.id}t`} defaultValue={sel.text ?? ""} placeholder="Write something" maxLength={300} autoFocus={!sel.text} onChange={(e) => s.patch(sel.id, { text: e.target.value })} />}
        {sel.tool === "icon" && <div className="flex flex-wrap" role="group" aria-label="Icon">{ICONS.map((x) => <button key={x} type="button" aria-label={x} onClick={() => s.patch(sel.id, { text: x })} className={cn("size-9 rounded-sm text-lg hover:bg-raised", sel.text === x && "bg-raised")}>{x}</button>)}</div>}
        {lines.length ? <Button variant="primary" className="w-full" onClick={() => setUse({ title: `Use ${sel.label} in my system`, note: "A drawing counts from its last point on, because before that nobody could have drawn it.", lines, edges: shapeEdges(sel, lines) })}>{s.used.has(sel.id) ? "Use it for another rule" : "Use in my system"}</Button> : <p className="text-xs text-ink2">This one is for looking at. It has no price of its own to trade on.</p>}
      </div>}
      <div className="no-bar flex items-center gap-0.5 overflow-x-auto px-1.5 py-1">
        <Tip text="Select and move"><Button variant="ghost" size="icon" aria-label="Select and move" aria-pressed={!tool} onClick={() => pick(null)} className={cn(!tool && "bg-raised text-sel")}><MousePointer2 className="size-4" /></Button></Tip>
        {QUICK.map(chip)}{tool && !QUICK.includes(tool) && <Button variant="ghost" aria-pressed className="bg-raised text-sel" onClick={() => pick(null)}>{T!.name}</Button>}
        <Button variant="ghost" onClick={() => setAll(true)}><Wrench className="size-4" />All {Object.keys(TOOLS).length} tools</Button>
        <span className="sticky right-0 ml-auto flex bg-panel pl-1"><Tip text="Undo"><Button variant="ghost" size="icon" aria-label="Undo" disabled={!s.canUndo} onClick={s.undo}><Undo2 className="size-4" /></Button></Tip><Tip text="Snap to candles"><Button variant="ghost" size="icon" aria-label="Snap to candles" aria-pressed={s.magnet} onClick={() => s.setMagnet(!s.magnet)} className={cn(s.magnet && "text-sel")}><Magnet className="size-4" /></Button></Tip><Button variant="primary" onClick={onDone}><X className="size-4 sm:hidden" /><span className="max-sm:sr-only">Done</span></Button></span>
      </div>
      {all && <Dialog open onOpenChange={setAll} title="Drawing tools" wide><div className="space-y-4">{GROUPS.map((g) => <section key={g}><h3 className="mb-1.5 text-sm font-medium">{g}</h3><div className="grid grid-cols-2 gap-1.5 sm:grid-cols-3">{(Object.keys(TOOLS) as ToolId[]).filter((t) => TOOLS[t].group === g).map((t) => <button key={t} type="button" onClick={() => pick(t)} className="min-h-10 rounded-sm border bg-raised px-3 py-2 text-left text-sm hover:bg-hover">{TOOLS[t].name}</button>)}</div></section>)}</div></Dialog>}
      {use && sel && <UseDialog u={use} onClose={() => setUse(null)} onDone={(script, said) => { s.change({ script }); setUse(null); toast.success(`${sel.label} is part of your system`, { description: said || explain(parse(script).ast)[0]?.text }); }} />}
    </div>
  );
}
export function Indicators({ s, onClose }: { s: StudioState; onClose: () => void }) { return <IndicatorsDialog onClose={onClose} change={(script, said) => { s.change({ script }); if (said) toast(said); }} />; }

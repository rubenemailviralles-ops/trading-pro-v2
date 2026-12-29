"use client";
import { barAt, caught, drawnOutcome, learnFromDrawings, type BarSeries, type DrawnTrade, type Learned, type Side } from "@tp/core";
import { ArrowDown, ArrowLeft, ArrowUp, List, Trash2 } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn, fmtPct, fmtPrice, fmtR, fmtTime, tone } from "@/lib/format";
import { usePrefs, useWorkspace } from "@/lib/store";
import { RunState } from "./build";
import { DrawLayer } from "./chart/draw-layer";
import { PriceChart } from "./chart/price-chart";
import { Button, Dialog, Input, Loading, Notice, Tip } from "./ui";

/** Average true range around a bar, only to size a new box sensibly. */
const typical = (b: BarSeries, i: number) => { let s = 0, n = 0; for (let k = Math.max(1, i - 13); k <= i; k++, n++) s += Math.max(b.h[k], b.c[k - 1]) - Math.min(b.l[k], b.c[k - 1]); return n ? s / n : b.c[i] * 0.002; };

export function DrawTrades({ onDone }: { onDone: () => void }) {
  const { bars, loadingBars, barsError } = useWorkspace();
  if (barsError) return <RunState />;
  if (!bars || loadingBars) return <Loading>Loading price history</Loading>;
  return <Canvas bars={bars} onDone={onDone} />;
}

function Canvas({ bars, onDone }: { bars: BarSeries; onDone: () => void }) {
  const w = useWorkspace(), tz = usePrefs((s) => s.tz), { drawings, market: m } = w;
  const here = useMemo(() => drawings.filter((d) => d.source === m.source && d.symbol === m.symbol && d.tf === m.tf && barAt(bars, d.t) >= 0).sort((a, b) => a.t - b.t), [drawings, m, bars]), elsewhere = drawings.length - here.length;
  const host = useRef<HTMLDivElement>(null), pc = useRef<PriceChart | null>(null), layer = useRef<DrawLayer | null>(null);
  const [tool, setTool] = useState<Side | null>(null), [selected, setSelected] = useState<string | null>(null), [learned, setLearned] = useState<Learned | null>(null), [list, setList] = useState(false);
  const save = useCallback((f: (d: DrawnTrade[]) => DrawnTrade[]) => useWorkspace.getState().edit({ drawings: f(useWorkspace.getState().drawings) }), []);

  useEffect(() => {
    const c = new PriceChart(host.current!, tz), l = new DrawLayer(c, host.current!, { select: setSelected, change: (d) => save((all) => all.map((x) => (x.id === d.id ? d : x))) });
    pc.current = c; layer.current = l; (window as unknown as { __draw: unknown }).__draw = () => l.stopHandle();
    return () => { l.destroy(); c.destroy(); pc.current = null; };
  }, [tz, save]);
  useEffect(() => { pc.current?.load(bars, [], []); }, [bars, tz]);
  useEffect(() => { layer.current?.set(bars, here, selected); }, [bars, here, selected, tz]);

  useEffect(() => { if (layer.current) layer.current.placing = !!tool; }, [tool, tz]);
  // Placing: the next click on a bar drops a box there, sized from recent volatility.
  useEffect(() => {
    if (!tool || !pc.current) return;
    const el = host.current!; let sx = 0, sy = 0;
    const down = (e: PointerEvent) => { sx = e.clientX; sy = e.clientY; };
    const up = (e: PointerEvent) => {
      // A drag pans the chart to look around; only a still tap places a trade.
      if (Math.hypot(e.clientX - sx, e.clientY - sy) > 6) return;
      const x = pc.current?.barAtX(e.clientX - el.getBoundingClientRect().left);
      if (x === undefined || x < 0) return;
      // The empty space after the last bar means "now".
      const i = Math.min(x, bars.length - 1);
      const dir = tool === "long" ? 1 : -1, risk = 1.5 * typical(bars, i), entry = bars.c[i], id = crypto.randomUUID();
      save((all) => [...all, { id, side: tool, t: bars.t[i], entry, stop: entry - dir * risk, target: entry + dir * risk * 2, note: "", source: m.source, symbol: m.symbol, tf: m.tf }].slice(-200)); setSelected(id); setTool(null);
    };
    el.addEventListener("pointerdown", down, true); el.addEventListener("pointerup", up, true);
    return () => { el.removeEventListener("pointerdown", down, true); el.removeEventListener("pointerup", up, true); };
  }, [tool, bars, m, save]);
  const remove = useCallback((id: string) => { save((all) => all.filter((d) => d.id !== id)); setSelected(null); }, [save]);
  useEffect(() => {
    const k = (e: KeyboardEvent) => { if ((e.target as HTMLElement).closest("input, [role=dialog]")) return; if (e.key === "Escape") { setTool(null); setSelected(null); } if ((e.key === "Delete" || e.key === "Backspace") && selected) remove(selected); if (e.key.toLowerCase() === "l") setTool("long"); if (e.key.toLowerCase() === "s") setTool("short"); };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [selected, remove]);

  const open = (d: DrawnTrade) => { setSelected(d.id); setList(false); const i = barAt(bars, d.t); pc.current?.setCursor(bars.length - 1); pc.current?.frame(i, Math.min(bars.length - 1, i + 25)); };
  const learn = () => { try { setLearned(learnFromDrawings(bars, here, w.name)); } catch (e) { toast.error((e as Error).message); } };
  const apply = async () => {
    // Keep what was there before, so trying this can never lose work.
    try { if (w.id) await api.saveVersion(w.id, "Before learning from drawings", w.script); } catch { /* the rules still apply */ }
    w.edit({ script: learned!.script }); toast("Rules written from your drawings", { description: "The previous rules are saved under Versions." }); onDone();
  };
  const trades = w.stale || w.errors.length ? null : w.result?.trades ?? null, sel = here.find((d) => d.id === selected);
  const rows = <ul className="divide-y">{here.map((d) => { const o = drawnOutcome(bars, d), got = trades && caught(bars, d, trades); return (
    <li key={d.id} className={cn("flex items-center gap-1 pr-1", d.id === selected && "bg-raised")}><button type="button" onClick={() => open(d)} className="min-w-0 flex-1 px-3 py-2 text-left hover:bg-raised pointer-coarse:py-3"><span className="flex justify-between text-sm"><span><b className="font-medium">{d.side === "long" ? "Long" : "Short"}</b> <span className="num text-ink2">{fmtTime(d.t, tz, "short")}</span></span><b className={cn("num", o.r !== null && tone(o.r))}>{o.r === null ? "open" : fmtR(o.r, 1)}</b></span>{trades && <span className="text-xs text-ink3">{got ? "Taken by the current rules" : "Not taken by the current rules"}</span>}</button>
      <Tip text="Delete"><Button variant="ghost" size="icon" aria-label={`Delete ${d.side} drawing`} onClick={() => remove(d.id)}><Trash2 className="size-3.5" /></Button></Tip></li>); })}</ul>;
  return (
    <div className="flex h-full min-h-[420px] flex-col short:min-h-0">
      <div className="flex shrink-0 flex-wrap items-center gap-2 border-b bg-panel px-3 py-2">
        <Button variant="ghost" size="icon" aria-label="Back to Build" onClick={onDone}><ArrowLeft className="size-4" /></Button>
        <Button aria-pressed={tool === "long"} onClick={() => setTool(tool === "long" ? null : "long")} className={cn("text-up", tool === "long" && "border-up bg-up/15")}><ArrowUp className="size-4 max-md:hidden" />Long</Button>
        <Button aria-pressed={tool === "short"} onClick={() => setTool(tool === "short" ? null : "short")} className={cn("text-down", tool === "short" && "border-down bg-down/15")}><ArrowDown className="size-4 max-md:hidden" />Short</Button>
        <p className="order-last w-full min-w-0 text-sm text-ink2 md:order-none md:w-auto md:flex-1" role="status">{tool ? `Tap the bar where you would go ${tool}. Drag to look around first.` : sel ? "Drag the dots to move entry, stop and target." : here.length ? "Mark every setup you would take, including ones that lost." : "Choose Long or Short, then mark trades you would have taken."}</p>
        <Button className="ml-auto md:hidden" aria-label={`${here.length} drawn, show the list`} disabled={!here.length} onClick={() => setList(true)}><List className="size-4" />{here.length}</Button>
        <Button variant="primary" disabled={!here.length} aria-label="Learn the rules" onClick={learn}><span>Learn<span className="max-md:hidden"> the rules</span></span></Button>
      </div>
      <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,1fr)_250px]">
        <div className="flex min-h-0 flex-col"><div className="relative min-h-0 flex-1"><div ref={host} data-testid="draw-chart" className={cn("absolute inset-0", tool && "cursor-crosshair")} /></div>
          {sel && <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-1 border-t bg-panel px-3 py-2 text-sm"><span className="num text-ink2">Entry <b className="text-ink">{fmtPrice(sel.entry)}</b></span><span className="num text-ink2">Stop <b className="text-ink">{fmtPrice(sel.stop, sel.entry)}</b></span><button type="button" className="text-sel hover:underline pointer-coarse:py-2" onClick={() => save((all) => all.map((x) => (x.id === sel.id ? { ...x, target: x.target === null ? x.entry + (x.entry - x.stop) * 2 : null } : x)))}>{sel.target === null ? "Add a target" : "No target"}</button><Input aria-label="Note" placeholder="Why this one?" value={sel.note} maxLength={200} onChange={(e) => save((all) => all.map((x) => (x.id === sel.id ? { ...x, note: e.target.value } : x)))} className="h-8 w-40 flex-1 md:max-w-80" /><Button size="sm" variant="ghost" onClick={() => remove(sel.id)}>Delete</Button></div>}
        </div>
        <aside className="hidden min-h-0 flex-col overflow-y-auto border-l md:flex" aria-label="Drawings"><h2 className="border-b px-3 py-2.5 text-sm">{here.length} drawn{trades && here.length > 0 && <span className="font-normal text-ink2">, {here.filter((d) => caught(bars, d, trades)).length} taken by the rules</span>}</h2>{rows}{elsewhere > 0 && <p className="px-3 py-3 text-xs text-ink3">{elsewhere} more on other markets, timeframes or dates.</p>}</aside>
      </div>
      <Dialog open={list} onOpenChange={setList} title="Your drawings"><div className="-mx-5">{rows}</div></Dialog>
      <Dialog open={!!learned} onOpenChange={(o) => !o && setLearned(null)} title="What your drawings have in common" wide>
        {learned && <div className="space-y-4">
          <ul className="divide-y border-y">{learned.found.map((f) => <li key={f.say} className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-0.5 py-2.5"><span className="font-medium">{f.say}{f.role === "trigger" && <span className="ml-2 text-xs font-normal text-ink3">entry</span>}</span><span className="num text-sm text-ink2">{f.hits} of {f.of} drawings, usually {fmtPct(f.usual * 100, f.usual < 0.1 ? 1 : 0)} of the time</span></li>)}
            <li className="flex justify-between py-2.5"><span className="font-medium">Your typical stop and target</span><span className="num text-sm text-ink2">{learned.stopAtr} x ATR, {learned.targetR === null ? "no target" : `${learned.targetR}R`}</span></li></ul>
          {learned.warnings.map((x) => <Notice key={x} kind="warn">{x}</Notice>)}
          <pre className="max-h-56 overflow-auto rounded-sm border bg-bg p-3 font-mono text-xs leading-relaxed">{learned.script}</pre>
          <p className="text-sm text-ink2">This finds what the spots you chose share. Whether it makes money is a separate question, and the backtest answers it over every trade the rules take, not only the ones you drew.</p>
          <div className="flex justify-end gap-2"><Button onClick={() => setLearned(null)}>Keep drawing</Button><Button variant="primary" onClick={() => void apply()}>Use these rules</Button></div></div>}
      </Dialog>
    </div>
  );
}

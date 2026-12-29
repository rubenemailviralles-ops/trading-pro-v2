"use client";
import { TIMEFRAMES, type BarSeries, type Timeframe, type Trade } from "@tp/core";
import { ChevronLeft, ChevronRight, Maximize2, Minimize2, Minus, Plus, RotateCcw } from "lucide-react";
import { useEffect, useRef, useState } from "react";
import type { PlotData } from "@/lib/backtest.worker";
import { cn, fmtNum, fmtPrice, fmtTime } from "@/lib/format";
import { usePrefs } from "@/lib/store";
import { PriceChart } from "./chart/price-chart";
import { Button } from "./ui";

/** A chart that behaves like TradingView's: drag to scroll, pinch or wheel to zoom, drag an axis to stretch it, and one trade picked out. */
export function StrategyChart({ bars, plots, trades, focus, onFocus, tf, onTf, className }: { bars: BarSeries; plots: PlotData[]; trades: Trade[]; focus: number; onFocus?: (i: number) => void; tf?: Timeframe; onTf?: (tf: Timeframe) => void; className?: string }) {
  const host = useRef<HTMLDivElement>(null), pc = useRef<PriceChart | null>(null), tz = usePrefs((s) => s.tz), [full, setFull] = useState(false), [hover, setHover] = useState<number | null>(null), [ready, setReady] = useState(0), t = trades[focus];
  useEffect(() => { const c = new PriceChart(host.current!, tz, { pageScroll: true, classic: true }); pc.current = c; c.onHover = setHover; return () => { c.destroy(); pc.current = null; }; }, [tz]);
  // Extra panes would squeeze the price on a small chart, so they wait for the large one.
  useEffect(() => { pc.current?.load(bars, full ? plots : plots.filter((p) => !p.pane), trades); setReady((n) => n + 1); }, [bars, plots, trades, tz, full]);
  useEffect(() => { const c = pc.current; if (!c || !ready) return; c.mark(t ?? null); c.select(t?.id ?? null); if (t) { c.setCursor(bars.length - 1); if (t.entryIdx < c.overlay.base) c.setCursor(Math.min(bars.length - 1, t.exitIdx + 60)); c.frame(t.entryIdx, t.exitIdx); } }, [t, ready, bars]);
  useEffect(() => { pc.current?.pageScroll(!full); if (!full) return; const k = (e: KeyboardEvent) => e.key === "Escape" && setFull(false); window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k); }, [full, ready]);
  const i = Math.max(0, Math.min(bars.length - 1, hover ?? t?.entryIdx ?? bars.length - 1)), p = (x: number) => fmtPrice(x, bars.c[i]), up = bars.c[i] >= bars.o[i], ch = i ? (bars.c[i] / bars.c[i - 1] - 1) * 100 : 0;
  return (
    <div className={cn("flex flex-col border bg-bg", full ? "fixed inset-0 z-50 pt-[env(safe-area-inset-top)] pb-[env(safe-area-inset-bottom)]" : cn("rounded-md", className))} data-testid="strategy-chart">
      <div className="flex shrink-0 items-center gap-1 border-b bg-panel px-1.5 py-1">
        {onTf && <div role="group" aria-label="Chart timeframe" className="no-bar flex min-w-0 flex-1 overflow-x-auto">{TIMEFRAMES.map((x) => <button key={x} type="button" aria-pressed={tf === x} onClick={() => onTf(x)} className={cn("h-8 min-w-9 shrink-0 rounded-sm px-2 text-sm text-ink2 hover:bg-raised pointer-coarse:h-10 pointer-coarse:min-w-10", tf === x && "bg-raised font-medium text-sel")}>{x}</button>)}</div>}
        <span className="ml-auto flex shrink-0"><Button variant="ghost" size="icon" className="max-sm:hidden" aria-label="Zoom out" onClick={() => pc.current?.zoom(1.5)}><Minus className="size-4" /></Button><Button variant="ghost" size="icon" className="max-sm:hidden" aria-label="Zoom in" onClick={() => pc.current?.zoom(1 / 1.5)}><Plus className="size-4" /></Button>
          <Button variant="ghost" size="icon" aria-label="Go to the newest bar" onClick={() => { pc.current?.setCursor(bars.length - 1); pc.current?.reset(); }}><RotateCcw className="size-4" /></Button><Button variant="ghost" size="icon" aria-label={full ? "Leave full screen" : "Full screen"} onClick={() => setFull(!full)}>{full ? <Minimize2 className="size-4" /> : <Maximize2 className="size-4" />}</Button></span>
      </div>
      <div className="relative min-h-0 flex-1">
        <div ref={host} className="absolute inset-0" />
        <div className="num pointer-events-none absolute top-1.5 left-1.5 z-10 max-w-[80%] rounded-sm bg-bg/75 px-1.5 py-1 text-xs">
          <div className="flex flex-wrap gap-x-2"><b>{bars.symbol}</b><span className="text-ink2">{fmtTime(bars.t[i], tz, "short")}</span>{(["o", "h", "l", "c"] as const).map((k) => <span key={k} className="text-ink3">{k.toUpperCase()}<span className={up ? "text-[#26a69a]" : "text-[#ef5350]"}>{p(bars[k][i])}</span></span>)}<span className={up ? "text-[#26a69a]" : "text-[#ef5350]"}>{ch >= 0 ? "+" : ""}{fmtNum(ch)}%</span></div>
          {!!pc.current?.legend.length && <div className="mt-0.5 flex flex-wrap gap-x-3">{pc.current.legend.map((l) => <span key={l.label} className="inline-flex items-center gap-1 text-ink2"><i className={cn("w-3 border-t-2", l.dashed && "border-dashed")} style={{ borderColor: l.color }} />{l.label} <span className="text-ink">{Number.isFinite(l.values[i]) ? (l.pane ? fmtNum(l.values[i]) : p(l.values[i])) : "–"}</span></span>)}</div>}
        </div>
      </div>
      {onFocus && trades.length > 0 && <div className="flex shrink-0 items-center justify-between gap-2 border-t bg-panel px-1.5 py-1 text-sm"><Button variant="ghost" size="icon" aria-label="Earlier example" disabled={focus <= 0} onClick={() => onFocus(focus - 1)}><ChevronLeft className="size-4" /></Button><span className="num text-ink2">Example {focus + 1} of {trades.length}</span><Button variant="ghost" size="icon" aria-label="Later example" disabled={focus >= trades.length - 1} onClick={() => onFocus(focus + 1)}><ChevronRight className="size-4" /></Button></div>}
    </div>
  );
}

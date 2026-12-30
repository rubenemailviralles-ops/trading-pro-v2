"use client";
import { useQuery } from "@tanstack/react-query";
import { FUNCTIONS, NEWS_FROM, computeMetrics, learnFromDrawings, translate, type Translation } from "@tp/core";
import { ChartCandlestick, PencilRuler, Telescope } from "lucide-react";
import dynamic from "next/dynamic";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn, fmtInt, fmtNum, fmtPct, fmtR, fmtSpan, fmtTime, tone } from "@/lib/format";
import { useStandalone } from "@/lib/link";
import { START_EQUITY, usePrefs, useWorkspace } from "@/lib/store";
import { EquityChart } from "./analytics/equity";
import { Photos, usePhotos } from "./photos";
import { ExportButton } from "./pine";
import { Versions } from "./versions";
import { RRuler } from "./r-ruler";
import { Button, Input, Loading, Notice, SimulatedNote } from "./ui";

const ScriptEditor = dynamic(() => import("./editor").then((m) => m.ScriptEditor), { ssr: false, loading: () => <Loading>Loading editor</Loading> });

export function Build({ onOpenTrade, onDraw, onFind, onChart }: { onOpenTrade: (id: number) => void; onChart: () => void; onDraw: () => void; onFind: () => void }) {
  const w = useWorkspace(), alone = useStandalone(), { data: status } = useQuery({ queryKey: ["status"], queryFn: api.status });
  const [photos, setPhotos] = usePhotos(w.id), canRead = !!status?.ai;
  const [busy, setBusy] = useState(false), [note, setNote] = useState<Translation | null>(null), [before, setBefore] = useState<string | null>(null);
  const write = async () => {
    setBusy(true);
    try {
      let t: Translation;
      // The built-in reader also runs here, so writing rules works even while the engine is down.
      try {
        const { source, symbol, tf } = w.market, mine = w.drawings.filter((d) => d.source === source && d.symbol === symbol && d.tf === tf);
        let seen: string[] = [];
        if (canRead && w.bars && mine.length >= 3) try { const l = learnFromDrawings(w.bars, mine); seen = [...l.found.map((f) => `${f.say} (${f.hits} of ${f.of} drawn trades)`), `Typical stop ${l.stopAtr} x ATR(14)`, l.targetR ? `Typical target ${l.targetR}R` : "No fixed target"]; } catch { /* nothing usable drawn here */ }
        t = await api.translate(w.description, canRead ? photos.map((p) => p.data) : [], seen);
        if (photos.length && t.by === "rules") t = { ...t, unread: [...t.unread, `${photos.length} ${photos.length === 1 ? "photo" : "photos"}`] };
      } catch (e) { if (canRead && photos.length) throw e; t = translate(w.description); }
      setBefore(w.script); setNote(t);
      const name = /^\s*strategy\s+"([^"]+)"/m.exec(t.script)?.[1];
      w.edit({ script: t.script, ...(name && /^(New|Untitled) strategy$/.test(w.name) ? { name } : {}) }); if (t.tf && t.tf !== w.market.tf && w.market.source !== "csv") { w.setMarket({ tf: t.tf }); toast(`Switched to the ${t.tf} chart, which these steps need`); }
    } catch (e) { toast.error((e as Error).message); } finally { setBusy(false); }
  };
  return (
    <div className="grid min-h-full grid-cols-[minmax(0,1fr)] md:h-full md:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)]">
      <section className="flex min-h-0 flex-col md:overflow-y-auto md:border-r" aria-label="Rules">
        <div className="space-y-2.5 border-b p-4">
          <label htmlFor="describe" className="block font-medium">Describe the strategy</label>
          <textarea id="describe" rows={4} value={w.description} onChange={(e) => w.edit({ description: e.target.value })} onKeyDown={(e) => { if (e.key === "Enter" && (e.metaKey || e.ctrlKey) && w.description.trim()) void write(); }}
            placeholder="Buy when the 9 EMA crosses above the 21 EMA and price is above the 200 EMA on 4h. Short the opposite. Stop 1.5 ATR, target 3R, only London and New York, risk 1%."
            className="block w-full resize-y rounded-sm border border-line2 bg-bg px-3 py-2 leading-relaxed placeholder:text-ink3 hover:border-ink3" />
          <div className="flex flex-wrap items-start gap-2"><Button onClick={onChart}><ChartCandlestick className="size-4" />Chart{w.shapes.length > 0 && <span className="num text-ink2">{w.shapes.length}</span>}</Button><Button onClick={onDraw}><PencilRuler className="size-4" />Draw trades{w.drawings.length > 0 && <span className="num text-ink2">{w.drawings.length}</span>}</Button><Button onClick={onFind}><Telescope className="size-4" />Find for me</Button><Photos photos={photos} onChange={setPhotos} /></div>
          {photos.length > 0 && !canRead && status && <p className="text-xs text-ink2">{alone ? "Photos are kept here for reference. To have Claude read them, link your server and set ANTHROPIC_API_KEY on it." : "Photos are kept here for reference. Set ANTHROPIC_API_KEY on the server to have Claude read them."} Drawing trades works without it.</p>}
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span className="text-xs text-ink3 max-sm:order-2">{status?.ai ? "Read by Claude, then checked by the compiler" : alone ? "Read by the built-in phrase reader" : "Read by the built-in phrase reader. Add ANTHROPIC_API_KEY for free-form descriptions"}</span>
            <Button variant="primary" className="max-sm:w-full" busy={busy} disabled={w.description.trim().length < 3 && !(canRead && photos.length)} onClick={() => void write()}>Write the rules</Button>
          </div>
          {note && (note.unread.length > 0 || note.assumptions.length > 0) && (
            <Notice kind={note.unread.length ? "warn" : "info"} action={<span className="flex shrink-0 gap-3 text-sm">{before !== null && before !== w.script && <button type="button" className="text-sel hover:underline" onClick={() => { w.edit({ script: before }); setNote(null); }}>Undo</button>}<button type="button" className="text-sel hover:underline" onClick={() => setNote(null)}>Dismiss</button></span>}>
              {note.unread.length > 0 && <div className="mb-1.5"><p className="font-medium">Not turned into rules</p><ul className="text-ink2">{note.unread.map((x) => <li key={x}>“{x}”</li>)}</ul></div>}
              {note.assumptions.length > 0 && <div><p className="font-medium">Assumed</p><ul className="text-ink2">{note.assumptions.map((x) => <li key={x}>{x}</li>)}</ul></div>}
            </Notice>
          )}
        </div>
        <div className="flex h-10 shrink-0 items-center justify-between border-b px-4 pointer-coarse:h-12"><h2 className="text-sm">Rules</h2><span className="-mr-2 flex"><Versions /><ExportButton script={w.script} disabled={w.errors.length > 0} /></span></div>
        <div className="min-h-72 flex-1 overflow-hidden px-1"><ScriptEditor value={w.script} onChange={(script) => w.edit({ script })} /></div>
        <div className={cn("shrink-0 border-t px-4 py-2 text-sm", w.errors.length ? "text-down" : "text-ink3")} role="status">
          {w.errors.length ? <ul>{w.errors.slice(0, 3).map((e, i) => <li key={i}><span className="num mr-2">Line {e.line}</span><span className="text-ink">{e.message}</span></li>)}</ul> : "Rules are valid. Results update as you type."}
        </div>
      </section>
      <section id="result" className="min-h-0 max-md:border-t md:overflow-y-auto" aria-label="Result"><Preview onOpenTrade={onOpenTrade} /><Reference /></section>
    </div>
  );
}

export function RunState() {
  const w = useWorkspace();
  if (w.barsError) return <div className="p-4"><Notice kind="error" action={<Button size="sm" onClick={() => void w.loadBars()}>Try again</Button>}>{w.barsError}</Notice></div>;
  if (w.runError) return <div className="p-4"><Notice kind="error">{w.runError}</Notice></div>;
  return null;
}

function Preview({ onOpenTrade }: { onOpenTrade: (id: number) => void }) {
  const { result, loadingBars, errors, stale, barsError, runError, market, bars, script } = useWorkspace(), tz = usePrefs((s) => s.tz);
  const m = useMemo(() => result && computeMetrics(result.trades, result.riskPct, START_EQUITY), [result]);
  if (barsError || runError) return <RunState />;
  if (!result || !m) return <div className="h-80 p-4 text-ink2" role="status">{errors.length ? "Fix the marked line to see a result." : loadingBars ? <>Loading price history{Number(market.period) > 730 && <span className="mt-1 block text-sm text-ink3">Many years of prices can take a few minutes the first time. Finished months are kept, so next time is quick.</span>}</> : "Running the backtest"}</div>;
  if (!m.trades) return <div className="border-b p-4"><p className="font-medium">No trades in this period</p><p className="mt-1 text-ink2">{result.skipped.length ? `Signals fired but were skipped. ${result.skipped[0].why} (${fmtInt(result.skipped[0].count)} times).` : "The entry conditions were never all true at once. Loosen one, or test a longer period."}</p></div>;
  return (
    <div className={cn("transition-opacity", stale && "opacity-55")} aria-busy={stale}>
      {market.source === "demo" && <SimulatedNote className="mx-4 mt-4" />}
      <div className="flex flex-wrap items-end gap-x-7 gap-y-2 px-4 pt-4">
        <div><div className={cn("num text-3xl leading-none font-semibold", tone(m.totalR))}>{fmtR(m.totalR, 1)}</div><div className="mt-1 text-sm text-ink2">over {fmtInt(m.trades)} trades</div></div>
        {([["Average", fmtR(m.avgR)], ["Win rate", fmtPct(m.winRate * 100)], ["Profit factor", fmtNum(m.profitFactor)], ["Max drawdown", fmtR(-m.maxDrawdownR, 1)]] as const).map(([k, v]) => <div key={k}><div className="num text-lg leading-tight">{v}</div><div className="text-sm text-ink3">{k}</div></div>)}
      </div>
      <div className="px-4 pt-2"><EquityChart trades={result.trades} riskPct={result.riskPct} height={150} compact /></div>
      <p className="px-4 text-xs text-ink3 num">{fmtInt(result.bars)} bars, {fmtSpan(result.to - result.from)}, tested in {result.ms < 10 ? result.ms.toFixed(1) : Math.round(result.ms)} ms</p>
      {bars && market.source !== "csv" && bars.t[0] > Date.now() - (Number(market.period) - 15) * 86_400_000 && <p className="px-4 pt-1 text-xs text-ink2">{bars.symbol} has no prices from this source before {fmtTime(bars.t[0], tz, "date")}, so the test starts there.</p>}
      {result.from < NEWS_FROM && /^\s*avoid news/m.test(script) && <p className="px-4 pt-1 text-xs text-ink2">The news calendar starts in 2015. Earlier trades were not filtered.</p>}
      <h2 className="mt-3 border-t px-4 pt-3 text-sm">Latest trades</h2>
      <ul className="pb-3">
        {result.trades.slice(-7).reverse().map((t) => (
          <li key={t.id}><button type="button" onClick={() => onOpenTrade(t.id)} className="grid w-full grid-cols-[auto_1fr_auto] items-center gap-3 px-4 py-1 text-left text-sm hover:bg-panel sm:gap-4 pointer-coarse:py-2.5">
            <span className="num w-24 text-ink2 sm:w-32">{fmtTime(t.entryTime, tz, "short")}</span><RRuler r={t.r} mfe={t.mfeR} mae={t.maeR} target={t.target === null ? null : Math.abs(t.target - t.entry) / t.risk} /><span className={cn("num w-16 text-right font-semibold", tone(t.r))}>{fmtR(t.r)}</span>
          </button></li>
        ))}
      </ul>
    </div>
  );
}

const SYNTAX: [string, string][] = [
  ["fast = ema(close, 20)", "Name a value once, use it anywhere below"], ["ema(close, 50) on 4h", "Read it from a higher timeframe, closed bars only"], ["high[1]", "The previous bar's value"],
  ["long when a crosses above b", "Entry. Fills at the next bar's open"], ["exit long when close < fast", "Close on a condition"],
  ["stop 2 * atr(14)", "Also: stop 1.5%, or stop at lowest(low, 10)"], ["target 3R", "Also: target 2%, or a price. Leave out to let trades run"], ["trail 2 * atr(14) after 1R", "Stop follows the best price"], ["breakeven at 1R", "Move the stop to entry"], ["take 50% at 1R", "Bank part of the trade there. Up to four lines"], ["add 50% at 1R", "Add to the trade there. The first entry shrinks, so all of it together still risks 1R. Use -0.5R to add on a dip"], ["avoid news 30 minutes", "No entries near Fed decisions, US jobs or inflation, and ECB, Bank of England or Bank of Japan decisions on euro, pound and yen markets"], ["close before news", "Also be out before them"],
  ["swept = sweep_low(swing_low(3, 3) on 4h)", "Name a step, then let the next one follow it"], ["followed(swept, bos_up(), 60)", "The second step, within 60 bars after the first"], ["first_since(swept, entry)", "One trade per setup"],
  ["session london, newyork", "Only enter in these sessions"], ["between 09:30 and 16:00 newyork", "Or set a clock window"], ["close at session end", "Never hold past it"], ["exit after 20 bars", "Time stop"], ["max 3 trades per day", "Counted from 00:00 UTC"], ["risk 1%", "Share of the account lost at the stop"],
];
function Reference() {
  const [q, setQ] = useState(""), k = q.toLowerCase();
  const rows: [string, string][] = [...SYNTAX, ...Object.entries(FUNCTIONS).map(([n, d]): [string, string] => [`${n}(${d.args.map((a) => (a === "src" ? "close" : a === "len" ? "20" : a === "num" ? "2" : a === "clock" ? "09:30" : a === "cond" ? "condition" : a === "time" ? '"2026-01-31 14:30"' : a === "val" ? "60000" : a === "back" ? "0" : "newyork")).join(", ")})`, d.doc])];
  const hit = rows.filter(([a, b]) => `${a} ${b}`.toLowerCase().includes(k));
  return (
    <div className="border-t">
      <div className="flex items-center justify-between gap-4 px-4 py-2.5"><h2 className="text-sm">What you can write</h2><Input value={q} onChange={(e) => setQ(e.target.value)} placeholder="Search, e.g. range" aria-label="Search the rule language" className="h-7 max-w-52" /></div>
      <dl className="pb-6 text-sm">{hit.map(([a, b]) => <div key={a} className="grid grid-cols-[minmax(0,1fr)_minmax(0,1.1fr)] gap-4 px-4 py-1"><dt className="font-mono text-xs leading-5 break-words text-[#8fbcff]">{a}</dt><dd className="text-ink2">{b}</dd></div>)}{!hit.length && <p className="px-4 text-ink2">Nothing matches “{q}”.</p>}</dl>
    </div>
  );
}

/** Phones show results below the rules, so a strip above the stage bar keeps the headline in view while typing. */
export function ResultStrip() {
  const { result, errors, stale } = useWorkspace(), m = useMemo(() => result && computeMetrics(result.trades, result.riskPct, START_EQUITY), [result]);
  return <button type="button" onClick={() => document.getElementById("result")?.scrollIntoView({ behavior: "smooth" })} className="flex h-10 w-full shrink-0 items-center gap-4 border-t bg-raised px-4 text-left text-sm md:hidden" aria-label="Show the result">
    {errors.length ? <span className="truncate text-down">Line {errors[0].line}: <span className="text-ink">{errors[0].message}</span></span> : !m ? <span className="text-ink2">Running the backtest</span> : <span className={cn("num flex w-full items-center gap-4 transition-opacity", stale && "opacity-50")}><b className={cn("text-base", tone(m.totalR))}>{fmtR(m.totalR, 1)}</b><span className="text-ink2">{fmtPct(m.winRate * 100, 0)} won</span><span className="text-ink2">PF {fmtNum(m.profitFactor)}</span><span className="ml-auto text-ink2">{fmtInt(m.trades)} trades</span></span>}
  </button>;
}

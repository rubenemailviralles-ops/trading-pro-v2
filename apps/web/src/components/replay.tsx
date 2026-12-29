"use client";
import { EXIT_LABEL, equityCurve, type BacktestResult, type BarSeries, type Trade } from "@tp/core";
import { ChevronFirst, ChevronLast, Keyboard, List, Pause, Play, SkipBack, SkipForward, StepBack, StepForward } from "lucide-react";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { cn, fmtInt, fmtNum, fmtPct, fmtPrice, fmtR, fmtTime, tone } from "@/lib/format";
import { usePrefs, useWorkspace } from "@/lib/store";
import { PriceChart } from "./chart/price-chart";
import { openResult } from "./chart/trade-overlay";
import { RRuler } from "./r-ruler";
import { RunState } from "./build";
import { Button, Dialog, EnvBadge, Loading, Popover, Slider, Tip } from "./ui";

/** Slider position 0..100 maps to bars per second on a log scale; the last notch is as fast as the screen can draw. */
const speedOf = (x: number) => (x >= 100 ? Infinity : 0.5 * Math.pow(8000, x / 99));
const speedLabel = (s: number) => (s === Infinity ? "Maximum" : `${s < 10 ? s.toFixed(1) : fmtInt(s)} bars/s`);
/** Index of the last trade entered at or before a bar, or -1. */
function lastEntered(trades: Trade[], bar: number): number { let lo = 0, hi = trades.length; while (lo < hi) { const m = (lo + hi) >> 1; if (trades[m].entryIdx <= bar) lo = m + 1; else hi = m; } return lo - 1; }

export function Replay({ focus, onFocused }: { focus: number | null; onFocused: () => void }) {
  const { bars, result, plots, loadingBars, errors, barsError, runError } = useWorkspace();
  if (barsError || runError) return <RunState />;
  if (!bars || !result) return errors.length ? <p className="p-6 text-ink2">The rules have an error. Fix it under Build, then come back.</p> : <Loading>{loadingBars ? "Loading price history" : "Running the backtest"}</Loading>;
  return <Player bars={bars} result={result} plots={plots} focus={focus} onFocused={onFocused} />;
}

function Player({ bars, result, plots, focus, onFocused }: { bars: BarSeries; result: BacktestResult; plots: ReturnType<typeof useWorkspace.getState>["plots"]; focus: number | null; onFocused: () => void }) {
  const tz = usePrefs((s) => s.tz), { trades } = result, last = bars.length - 1;
  const host = useRef<HTMLDivElement>(null), chart = useRef<PriceChart | null>(null);
  const cur = useRef(last), acc = useRef(0), prevBars = useRef<BarSeries | null>(null);
  const [cursor, setCursor] = useState(last), [playing, setPlaying] = useState(false), [speed, setSpeed] = useState(42), [selected, setSelected] = useState<number | null>(null), [hover, setHover] = useState<number | null>(null), [pauseOn, setPauseOn] = useState<"none" | "trade">("none"), [sheet, setSheet] = useState(false);
  const curve = useMemo(() => equityCurve(trades, result.riskPct, result.startEquity), [trades, result]);

  useEffect(() => { const c = new PriceChart(host.current!, tz); chart.current = c; c.onHover = setHover; return () => { c.destroy(); chart.current = null; prevBars.current = null; }; /* zone changes are applied below */ }, []); // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => chart.current?.setTimezone(tz), [tz]);

  const go = useCallback((i: number, follow = false) => {
    const x = Math.max(0, Math.min(last, Math.round(i)));
    cur.current = x; chart.current?.setCursor(x, follow); setCursor(x);
  }, [last]);
  useEffect(() => {
    // New rules on the same bars keep your place; new bars start at the end.
    const same = prevBars.current === bars;
    prevBars.current = bars;
    const at = same ? cur.current : last;
    cur.current = at; setCursor(at); setSelected(null);
    // Too little height for extra panes: give it all to price.
    const tall = (host.current?.clientHeight ?? 999) > 300;
    chart.current?.load(bars, tall ? plots : plots.filter((p) => !p.pane), trades, at, same);
  }, [bars, plots, trades, last]);

  const openTrade = useCallback((t: Trade, play = false) => {
    setPlaying(false); setSelected(t.id); chart.current?.select(t.id);
    const at = play ? Math.max(0, t.entryIdx - 25) : Math.min(last, t.exitIdx + 2);
    go(at); chart.current?.frame(play ? t.entryIdx - 25 : t.entryIdx, play ? t.entryIdx + 5 : t.exitIdx);
    if (play) { acc.current = 0; setPlaying(true); }
  }, [go, last]);
  useEffect(() => { if (focus === null) return; const t = trades.find((x) => x.id === focus); if (t) openTrade(t); onFocused(); }, [focus, trades, openTrade, onFocused]);

  const step = useCallback((n: number) => { setPlaying(false); go(cur.current + n, true); }, [go]);
  const jump = useCallback((dir: 1 | -1) => {
    const i = selected !== null ? trades.findIndex((t) => t.id === selected) + dir : dir > 0 ? lastEntered(trades, cur.current) + 1 : lastEntered(trades, cur.current);
    const t = trades[Math.max(0, Math.min(trades.length - 1, i))];
    if (t) openTrade(t);
  }, [selected, trades, openTrade]);
  const toggle = useCallback(() => { setPlaying((p) => { if (!p && cur.current >= last) { const t = trades[0]; go(t ? Math.max(0, t.entryIdx - 30) : 0, true); } return !p; }); setSelected(null); chart.current?.select(null); acc.current = 0; }, [go, last, trades]);

  // Playback clock: whole bars are taken from accumulated time, so any speed is exact at any frame rate.
  useEffect(() => {
    if (!playing) return;
    let raf = 0, t0 = performance.now(), painted = 0;
    const rate = speedOf(speed);
    const frame = (now: number) => {
      const dt = Math.min(250, now - t0); t0 = now;
      acc.current += rate === Infinity ? Math.max(300, last / 90) : (rate * dt) / 1000;
      const n = Math.floor(acc.current);
      if (n > 0) {
        acc.current -= n;
        let to = Math.min(last, cur.current + n), stop = to >= last;
        if (pauseOn === "trade") {
          // Never skip over an entry or exit, however fast it is running.
          const k = lastEntered(trades, cur.current);
          const events = [trades[k]?.exitIdx, trades[k + 1]?.entryIdx, trades[k + 1]?.exitIdx].filter((e): e is number => e !== undefined && e > cur.current && e <= to);
          if (events.length) { to = Math.min(...events); stop = true; }
        }
        cur.current = to; chart.current?.setCursor(to, true, n > 12);
        // The chart moves every frame; the numbers around it at most 12 times a second.
        if (now - painted > 80 || stop) { painted = now; setCursor(to); }
        if (stop) { setPlaying(false); return; }
      }
      raf = requestAnimationFrame(frame);
    };
    raf = requestAnimationFrame(frame);
    return () => { cancelAnimationFrame(raf); chart.current?.settle(); setCursor(cur.current); };
  }, [playing, speed, pauseOn, last, trades]);

  useEffect(() => {
    const k = (e: KeyboardEvent) => {
      if ((e.target as HTMLElement).closest("input, textarea, [contenteditable=true], [role=slider], [role=dialog], [role=listbox]") || e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === " ") { if ((e.target as HTMLElement).closest("button, a")) return; toggle(); }
      else if (e.key === "ArrowRight") step(e.shiftKey ? 10 : 1); else if (e.key === "ArrowLeft") step(e.shiftKey ? -10 : -1);
      else if (e.key === "]") jump(1); else if (e.key === "[") jump(-1);
      else if (e.key === "ArrowUp") setSpeed((s) => Math.min(100, s + 5)); else if (e.key === "ArrowDown") setSpeed((s) => Math.max(0, s - 5)); else return;
      e.preventDefault();
    };
    window.addEventListener("keydown", k); return () => window.removeEventListener("keydown", k);
  }, [toggle, step, jump]);

  const at = hover ?? cursor, k = lastEntered(trades, cursor), now = trades[k], open = now && now.exitIdx > cursor ? now : null, finished = open ? k : k + 1;
  const soFar = finished > 0 ? curve[finished - 1] : null, wins = useMemo(() => { let w = 0; return trades.map((t) => (w += t.r > 0 ? 1 : 0)); }, [trades]);
  const openR = open ? openResult(open, bars.c[cursor], cursor) : 0;

  return (
    <div className="flex h-full min-h-[420px] flex-col md:min-h-[560px] short:min-h-0!">
      <div className="flex h-11 shrink-0 items-center gap-3 border-b px-3 text-sm md:hidden"><b className={cn("num text-lg", tone(soFar?.r ?? 0))}>{fmtR(soFar?.r ?? 0, 1)}</b><span className="min-w-0 flex-1 truncate text-ink2">{open ? <>{open.side === "long" ? "Long" : "Short"} <b className={cn("num", tone(openR))}>{fmtR(openR)}</b></> : "No open trade"}</span><Button size="sm" onClick={() => setSheet(true)}><List className="size-4" /><span className="num">{fmtInt(finished)} / {fmtInt(trades.length)}</span></Button></div>
      <div className="grid min-h-0 flex-1 md:grid-cols-[minmax(0,1fr)_232px] xl:grid-cols-[minmax(0,1fr)_300px]">
        <div className="relative min-h-0">
          <div ref={host} className="absolute inset-0" />
          <Legend chart={chart.current} bars={bars} i={at} tz={tz} />
        </div>
        <aside className="hidden min-h-0 flex-col border-l md:flex" aria-label="Trades">
          <div className="border-b px-3 py-2.5">
            <div className="flex items-center justify-between"><EnvBadge env="backtest" /><span className="num text-xs text-ink3">{fmtInt(finished)} of {fmtInt(trades.length)} trades</span></div>
            <div className="mt-2 flex flex-wrap items-baseline justify-between gap-x-2 gap-y-1"><span className={cn("num text-2xl leading-none font-semibold", tone(soFar?.r ?? 0))}>{fmtR(soFar?.r ?? 0, 1)}</span><span className="num text-sm text-ink2">{finished ? fmtPct((wins[finished - 1] / finished) * 100, 0) : "–"} won, drawdown {fmtR(soFar?.ddR ?? 0, 1)}</span></div>
            <div className="mt-2 h-5 text-sm">{open ? <span className="flex justify-between"><span>{open.side === "long" ? "Long" : "Short"} from {fmtPrice(open.entry)}</span><b className={cn("num", tone(openR))}>{fmtR(openR)}</b></span> : <span className="text-ink3">No open trade</span>}</div>
          </div>
          <TradeList trades={trades} upTo={finished} selected={selected} onPick={openTrade} tz={tz} />
        </aside>
      </div>
      <div className="shrink-0 border-t bg-panel">
        <Timeline curve={curve} trades={trades} length={bars.length} cursor={cursor} onSeek={(i) => { setPlaying(false); setSelected(null); chart.current?.select(null); go(i, true); }} label={fmtTime(bars.t[cursor], tz)} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-1 px-3 py-2 short:flex-nowrap short:py-1">
          <div className="flex items-center gap-0.5 max-md:w-full max-md:justify-between">
            <T tip="First bar"><Button variant="ghost" size="icon" aria-label="Go to first bar" onClick={() => { setPlaying(false); go(0, true); }}><ChevronFirst className="size-4" /></Button></T>
            <T tip="Previous trade  ["><Button variant="ghost" size="icon" aria-label="Previous trade" disabled={!trades.length} onClick={() => jump(-1)}><SkipBack className="size-4" /></Button></T>
            <T tip="Back one bar  ←"><Button variant="ghost" size="icon" aria-label="Back one bar" onClick={() => step(-1)}><StepBack className="size-4" /></Button></T>
            <T tip={playing ? "Pause  Space" : "Play  Space"}><Button variant="primary" size="icon" className="mx-1 w-11 pointer-coarse:h-12 pointer-coarse:w-16" aria-label={playing ? "Pause" : "Play"} onClick={toggle}>{playing ? <Pause className="size-4" /> : <Play className="size-4" />}</Button></T>
            <T tip="Forward one bar  →"><Button variant="ghost" size="icon" aria-label="Forward one bar" onClick={() => step(1)}><StepForward className="size-4" /></Button></T>
            <T tip="Next trade  ]"><Button variant="ghost" size="icon" aria-label="Next trade" disabled={!trades.length} onClick={() => jump(1)}><SkipForward className="size-4" /></Button></T>
            <T tip="Last bar"><Button variant="ghost" size="icon" aria-label="Go to last bar" onClick={() => { setPlaying(false); go(last, true); }}><ChevronLast className="size-4" /></Button></T>
          </div>
          <div className="flex min-w-52 flex-1 items-center gap-3 md:max-w-md"><span className="text-sm text-ink2 max-md:hidden">Speed</span><Slider label="Replay speed" min={0} max={100} step={1} value={[speed]} onValueChange={([v]) => setSpeed(v)} valueText={speedLabel(speedOf(speed))} /><output className="num w-20 shrink-0 text-sm max-md:text-right">{speedLabel(speedOf(speed))}</output></div>
          <button type="button" role="switch" aria-checked={pauseOn === "trade"} onClick={() => setPauseOn(pauseOn === "trade" ? "none" : "trade")} className={cn("h-8.5 shrink-0 rounded-sm border border-line2 px-3 text-sm text-ink2 pointer-coarse:h-10", pauseOn === "trade" && "border-ink bg-hover text-ink")}><span className="max-md:hidden">Stop at each trade</span><span className="md:hidden">Stop at trades</span></button>
          <Popover align="end" className="w-60 max-md:hidden" trigger={<Button variant="ghost" size="icon" className="pointer-coarse:hidden" aria-label="Keyboard shortcuts"><Keyboard className="size-4" /></Button>}><dl className="space-y-1.5 text-sm">{[["Space", "Play or pause"], ["← →", "One bar"], ["Shift ← →", "Ten bars"], ["[ ]", "Previous or next trade"], ["↑ ↓", "Speed"]].map(([k, v]) => <div key={k} className="flex justify-between"><dt className="text-ink2">{v}</dt><dd className="font-medium">{k}</dd></div>)}</dl></Popover>
          {selected !== null && <TradeDetail t={trades.find((t) => t.id === selected)} onPlay={(t) => openTrade(t, true)} />}
        </div>
      </div>
      <Dialog open={sheet} onOpenChange={setSheet} title={`Trades, ${fmtR(soFar?.r ?? 0, 1)} so far`}><div className="-mx-5 flex h-[60dvh] flex-col"><TradeList trades={trades} upTo={finished} selected={selected} onPick={(t) => { setSheet(false); openTrade(t); }} tz={tz} /></div></Dialog>
    </div>
  );
}
const T = ({ tip, children }: { tip: string; children: React.ReactElement }) => <Tip text={tip}>{children}</Tip>;

const partsOf = (t: Trade) => (["take", "add"] as const).flatMap((k) => { const f = t.fills!.filter((x) => x.kind === k), n = Math.round(f.reduce((a, x) => a + x.part, 0) * 100); return f.length ? [k === "take" ? `${n}% taken off early` : `${n}% added`] : []; }).join(", ");
function TradeDetail({ t, onPlay }: { t?: Trade; onPlay: (t: Trade) => void }) {
  if (!t) return null;
  return <div className="flex items-center gap-3 text-sm max-md:w-full max-md:justify-between short:hidden"><span className="text-ink2">{EXIT_LABEL[t.reason]} after {t.bars} {t.bars === 1 ? "bar" : "bars"}, peak {fmtR(t.mfeR)}{!!t.fills?.length && <>, {partsOf(t)}</>}{t.ambiguous && <Tip text="Stop and target were both inside the exit bar. The stop is assumed to have been hit first."><button type="button" className="ml-2 border-b border-dotted border-ink3">stop assumed</button></Tip>}</span><Button size="sm" onClick={() => onPlay(t)}><Play className="size-3.5" />Play this trade</Button></div>;
}

function Legend({ chart, bars, i, tz }: { chart: PriceChart | null; bars: BarSeries; i: number; tz: string }) {
  const up = bars.c[i] >= bars.o[i], p = (x: number) => fmtPrice(x, bars.c[i]);
  return (
    <div className="pointer-events-none absolute top-1.5 left-1.5 z-10 max-w-[82%] rounded-sm bg-bg/80 px-1.5 py-1 text-xs">
      <div className="num flex flex-wrap gap-x-3"><b>{bars.symbol} {bars.tf}</b><span className="text-ink2">{fmtTime(bars.t[i], tz)}</span><span className="text-ink2 max-md:hidden">O <span className="text-ink">{p(bars.o[i])}</span> H <span className="text-ink">{p(bars.h[i])}</span> L <span className="text-ink">{p(bars.l[i])}</span> C <span className={up ? "text-ink" : "text-ink2"}>{p(bars.c[i])}</span></span></div>
      <div className="num mt-0.5 flex flex-wrap gap-x-3 short:hidden">{chart?.legend.map((l) => <span key={`${l.pane}-${l.label}`} className="inline-flex items-center gap-1 text-ink2"><i className={cn("w-3 border-t-2", l.dashed && "border-dashed")} style={{ borderColor: l.color }} />{l.label} <span className="text-ink">{Number.isFinite(l.values[i]) ? (l.pane ? fmtNum(l.values[i]) : p(l.values[i])) : "–"}</span></span>)}</div>
    </div>
  );
}

const ROW = 48;
/** Only the rows on screen are rendered; a year of 5-minute scalping can be thousands of trades. */
function TradeList({ trades, upTo, selected, onPick, tz }: { trades: Trade[]; upTo: number; selected: number | null; onPick: (t: Trade) => void; tz: string }) {
  const box = useRef<HTMLDivElement>(null), [top, setTop] = useState(0), [h, setH] = useState(500);
  useEffect(() => { const el = box.current!, o = new ResizeObserver(() => setH(el.clientHeight)); o.observe(el); return () => o.disconnect(); }, []);
  useEffect(() => { const i = trades.findIndex((t) => t.id === selected), el = box.current; if (i < 0 || !el) return; const y = (trades.length - 1 - i) * ROW; if (y < el.scrollTop || y > el.scrollTop + el.clientHeight - ROW) el.scrollTop = y - el.clientHeight / 2; }, [selected, trades]);
  const from = Math.max(0, Math.floor(top / ROW) - 4), to = Math.min(trades.length, from + Math.ceil(h / ROW) + 8);
  if (!trades.length) return <p className="p-4 text-sm text-ink2">No trades in this period.</p>;
  return (
    <div ref={box} onScroll={(e) => setTop(e.currentTarget.scrollTop)} className="min-h-0 flex-1 overflow-y-auto">
      <div className="relative" style={{ height: trades.length * ROW }}>
        {Array.from({ length: to - from }, (_, k) => {
          const pos = from + k, i = trades.length - 1 - pos, t = trades[i], future = i >= upTo;
          return (
            <button key={t.id} type="button" onClick={() => onPick(t)} aria-pressed={selected === t.id} style={{ top: pos * ROW, height: ROW }} className={cn("absolute inset-x-0 border-b px-3 text-left hover:bg-raised", selected === t.id && "bg-raised", future && "opacity-40")}>
              <span className="flex justify-between text-sm"><span className="num text-ink2"><span className="mr-1.5 text-ink">{t.side === "long" ? "Long" : "Short"}</span>{fmtTime(t.entryTime, tz, "short")}</span>{future ? <span className="text-ink3">ahead</span> : <b className={cn("num", tone(t.r))}>{fmtR(t.r)}</b>}</span>
              {!future && <RRuler r={t.r} mfe={t.mfeR} mae={t.maeR} height={9} target={t.target === null ? null : Math.abs(t.target - t.entry) / t.risk} />}
            </button>
          );
        })}
      </div>
    </div>
  );
}

function Timeline({ curve, trades, length, cursor, onSeek, label }: { curve: ReturnType<typeof equityCurve>; trades: Trade[]; length: number; cursor: number; onSeek: (i: number) => void; label: string }) {
  const cv = useRef<HTMLCanvasElement>(null), [w, setW] = useState(800), H = 40;
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(e.contentRect.width)); o.observe(cv.current!.parentElement!); return () => o.disconnect(); }, []);
  useEffect(() => {
    const c = cv.current!, d = devicePixelRatio || 1; c.width = w * d; c.height = H * d;
    const g = c.getContext("2d")!; g.scale(d, d); g.clearRect(0, 0, w, H);
    const x = (i: number) => (i / Math.max(1, length - 1)) * w;
    // The curve ahead of the cursor stays hidden, for the same reason the chart hides it.
    const shown = trades.filter((t) => t.exitIdx <= cursor).length, lo = Math.min(0, ...curve.map((p) => p.r)), hi = Math.max(1, ...curve.map((p) => p.r)), y = (r: number) => 27 - ((r - lo) / (hi - lo)) * 23;
    g.strokeStyle = "#29313d"; g.beginPath(); g.moveTo(0, y(0)); g.lineTo(w, y(0)); g.stroke();
    g.strokeStyle = "#a9b3c1"; g.lineWidth = 1.5; g.beginPath(); g.moveTo(0, y(0));
    for (let i = 0; i < shown; i++) g.lineTo(x(trades[i].exitIdx), y(curve[i].r));
    if (shown) g.lineTo(x(cursor), y(curve[shown - 1].r));
    g.stroke();
    for (let i = 0; i < trades.length; i++) { const t = trades[i], past = i < shown; g.fillStyle = past ? (t.r > 0 ? "#2fbf94" : "#f1686b") : "#3a4453"; g.fillRect(x(t.entryIdx), past ? (t.r > 0 ? 30 : 33) : 32, Math.max(1, x(t.exitIdx) - x(t.entryIdx)), past ? 4 : 2); }
    g.fillStyle = "#e8ecf1"; g.fillRect(Math.min(w - 2, Math.max(0, x(cursor) - 1)), 0, 2, H);
  }, [curve, trades, length, cursor, w]);
  const seek = (e: React.PointerEvent<HTMLCanvasElement>) => { const r = e.currentTarget.getBoundingClientRect(); onSeek(((e.clientX - r.left) / r.width) * (length - 1)); };
  return (
    <div className="w-full border-b">
      <canvas ref={cv} style={{ width: w, height: H }} className="block cursor-ew-resize touch-none" role="slider" tabIndex={0} aria-label="Position in history" aria-valuemin={0} aria-valuemax={length - 1} aria-valuenow={cursor} aria-valuetext={label}
        onPointerDown={(e) => { e.currentTarget.setPointerCapture(e.pointerId); seek(e); }} onPointerMove={(e) => { if (e.buttons & 1) seek(e); }}
        onKeyDown={(e) => { const n = Math.round(length / 100), d: Record<string, number> = { ArrowRight: 1, ArrowLeft: -1, PageUp: n, PageDown: -n }; if (e.key in d) { e.preventDefault(); onSeek(cursor + d[e.key]); } else if (e.key === "Home") onSeek(0); else if (e.key === "End") onSeek(length - 1); }} />
    </div>
  );
}

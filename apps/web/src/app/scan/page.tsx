"use client";
import { useQueries, useQuery } from "@tanstack/react-query";
import { SETUPS, TIMEFRAMES, compile, defaultCosts, firedSetups, marketState, setupScript, strategyNow, tfToMs, toR, type BarSeries, type CompiledStrategy, type MarketState, type Side, type Timeframe } from "@tp/core";
import { useRouter } from "next/navigation";
import { useEffect, useMemo, useState } from "react";
import { toast } from "sonner";
import { Button, Field, Loading, Notice, Select, SimulatedNote } from "@/components/ui";
import { api } from "@/lib/api";
import { cn, fmtNum, fmtPct, fmtPrice, fmtR, tone } from "@/lib/format";
import { strategyHref } from "@/lib/links";

interface Hit { side: Side; fresh: boolean; text: string; r?: number; script: string; name: string }
interface Line { symbol: string; state: MarketState | null; hits: Hit[]; error?: string; loading: boolean }
const KEY = "tp-scan", ago = (n: number, tf: string) => (n === 0 ? "on the last bar" : `${n} ${n === 1 ? "bar" : "bars"} ago (${tf})`);
/** Closes just after each bar does, and at least every minute on slow charts so prices stay current. */
const everyMs = (tf: Timeframe) => Math.min(60_000, tfToMs(tf));

export default function Scan() {
  const router = useRouter(), { data: sources, error } = useQuery({ queryKey: ["sources"], queryFn: api.sources }), { data: mine } = useQuery({ queryKey: ["strategies"], queryFn: api.strategies });
  const [src, setSrc] = useState("binance"), [tf, setTf] = useState<Timeframe>("1h"), [look, setLook] = useState("any"), [ready, setReady] = useState(false), [making, setMaking] = useState("");
  useEffect(() => { try { const s = JSON.parse(localStorage.getItem(KEY) ?? "{}") as Partial<{ src: string; tf: Timeframe; look: string }>; if (s.src) setSrc(s.src); if (s.tf && TIMEFRAMES.includes(s.tf)) setTf(s.tf); if (s.look) setLook(s.look); } catch { /* first visit */ } setReady(true); }, []);
  useEffect(() => { if (ready) try { localStorage.setItem(KEY, JSON.stringify({ src, tf, look })); } catch { /* not kept */ } }, [src, tf, look, ready]);
  const source = sources?.find((s) => s.id === src) ?? sources?.[0], symbols = useMemo(() => (source?.connected ? source.symbols.map((s) => s.id) : []), [source]);
  const strategy = mine?.find((s) => `s:${s.id}` === look), st = useMemo(() => { const c = strategy && compile(strategy.script); return c && c.ok ? c.strategy : null; }, [strategy]);
  const keep = Math.max(600, st ? st.warmup(tf) + 300 : 0);
  const got = useQueries({ queries: symbols.map((symbol) => ({ queryKey: ["scan", source!.id, symbol, tf, keep], enabled: ready, staleTime: everyMs(tf) / 2, refetchInterval: everyMs(tf), retry: 1, queryFn: ({ signal }: { signal: AbortSignal }) => { const to = Date.now(); return api.bars(source!.id, symbol, tf, to - keep * tfToMs(tf) * (source!.id === "binance" || source!.id === "bitstamp" ? 1 : 1.6) - 4 * 86_400_000, to, signal); } })) });
  const stamp = got.map((g) => g.dataUpdatedAt).join();
  const lines = useMemo(() => symbols.map((symbol, i): Line => {
    const { data: s, error: e, isPending } = got[i];
    if (!s || s.length < 60) return { symbol, state: null, hits: [], loading: isPending, error: e ? (e as Error).message : isPending ? undefined : "Not enough prices" };
    try { return { symbol, state: marketState(s), hits: hitsOf(s, look, st, strategy, source!.id), loading: false }; } catch (x) { return { symbol, state: null, hits: [], loading: false, error: (x as Error).message }; }
  }).sort((a, b) => rank(b) - rank(a)), [stamp, symbols, look, st]); // eslint-disable-line react-hooks/exhaustive-deps
  const make = async (l: Line, h: Hit) => {
    setMaking(l.symbol + h.name);
    try { const id = crypto.randomUUID(); await api.saveStrategy({ id, name: `${h.name} on ${l.symbol}`.slice(0, 80), description: "", script: h.script, source: source!.id, symbol: l.symbol, tf, costs: defaultCosts(source!.id, l.symbol), summary: null }); router.push(strategyHref(id)); } catch (e) { toast.error((e as Error).message); setMaking(""); }
  };
  if (error) return <div className="p-6"><Notice kind="error">{error.message}</Notice></div>;
  if (!sources || !source || !ready) return <Loading />;
  const live = lines.filter((l) => l.hits.some((h) => h.fresh)).length, done = lines.filter((l) => !l.loading).length;
  return (
    <div className="mx-auto max-w-6xl p-4 sm:p-6">
      <h1 className="mb-4 text-xl">Scanner</h1>
      <div className="mb-5 grid gap-3 sm:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)_110px]">
        <Field label="Look for"><Select label="Look for" className="w-full" value={strategy || SETUPS.some((s) => `t:${s.id}` === look) ? look : "any"} onChange={setLook} options={[{ value: "any", label: "Any common setup" }, ...(mine ?? []).map((s) => ({ value: `s:${s.id}`, label: `My strategy: ${s.name}` })), ...SETUPS.map((s) => ({ value: `t:${s.id}`, label: s.say }))]} /></Field>
        <Field label="In"><Select label="In" className="w-full" value={source.id} onChange={setSrc} options={sources.map((s) => ({ value: s.id, label: s.connected ? s.label : `${s.label} (not connected)` }))} /></Field>
        <Field label="Timeframe"><Select label="Timeframe" className="w-full" value={tf} onChange={(v: Timeframe) => setTf(v)} options={TIMEFRAMES.map((t) => ({ value: t, label: t }))} /></Field>
      </div>
      {source.id === "demo" && <SimulatedNote className="mb-4" />}
      {!source.connected ? <Notice kind="warn">Connect {source.label} under Connections to scan its markets.</Notice> : strategy && !st ? <Notice kind="error">{strategy.name} has an error in its rules. Fix it first.</Notice> : <>
        <p className="mb-2 text-sm text-ink2" role="status">{done < lines.length ? `Checking ${done} of ${lines.length} markets` : live ? `${live} of ${lines.length} markets just gave a signal` : `Nothing fired on the last bar in ${lines.length} markets`}. Updates by itself. Only finished bars count.</p>
        <ul className="divide-y border-y">{lines.map((l) => <li key={l.symbol} className="grid gap-x-6 gap-y-2 py-3 md:grid-cols-[230px_minmax(0,1fr)]">
          <div className="flex items-baseline justify-between gap-3 md:block"><span className="font-medium">{l.symbol}</span>{l.state ? <span className="num text-sm md:mt-0.5 md:block">{fmtPrice(l.state.price)}{l.state.dayChange !== null && <span className={cn("ml-2", tone(l.state.dayChange))}>{l.state.dayChange >= 0 ? "+" : "\u2212"}{fmtPct(Math.abs(l.state.dayChange), 1)}</span>}</span> : <span className="text-sm text-ink3">{l.loading ? "Loading" : l.error}</span>}</div>
          <div className="min-w-0">
            {l.hits.length ? <ul className="space-y-1.5">{l.hits.slice(0, 4).map((h) => <li key={h.name + h.text} className="flex items-center justify-between gap-3 text-sm"><span className="min-w-0"><b className={cn("mr-2 font-semibold", !h.fresh ? "text-ink2" : h.side === "long" ? "text-up" : "text-down")}>{h.side === "long" ? "Long" : "Short"}</b>{h.text}{h.r !== undefined && <b className={cn("num ml-2", tone(h.r))}>{fmtR(h.r)}</b>}</span><Button size="sm" variant="ghost" className="shrink-0" busy={making === l.symbol + h.name} aria-label={`Test ${h.name} on ${l.symbol}`} onClick={() => void make(l, h)}>Test it</Button></li>)}</ul> : l.state && <p className="text-sm text-ink3">Nothing recent</p>}
            {l.state && <p className="num mt-1.5 text-xs text-ink3">{l.state.trend === "up" ? "Uptrend" : l.state.trend === "down" ? "Downtrend" : "No clear trend"}, RSI {Math.round(l.state.rsi)}{Number.isFinite(l.state.heat) && `, moving ${fmtNum(l.state.heat, 1)}x its usual range`}</p>}
          </div>
        </li>)}</ul>
        <p className="mt-3 max-w-prose text-xs text-ink3">A signal says the setup happened, not that it will work. &ldquo;Test it&rdquo; opens it as a new strategy on that market, with its full backtest. To be alerted or to trade signals by themselves, deploy a strategy on several markets.</p>
      </>}
    </div>
  );
}
const rank = (l: Line) => (l.hits.some((h) => h.fresh) ? 4 : l.hits.length ? 2 : l.state ? 1 : 0);
function hitsOf(s: BarSeries, look: string, st: CompiledStrategy | null, strategy: { name: string; script: string } | undefined, source: string): Hit[] {
  if (st && strategy) {
    const n = strategyNow(st, s, defaultCosts(source, s.symbol)), base = { script: strategy.script, name: strategy.name };
    if (n.signal) return [{ ...base, side: n.signal, fresh: true, text: "signal on the last bar" }];
    if (n.open) return [{ ...base, side: n.open.side, fresh: false, text: `already in since ${n.open.bars} ${n.open.bars === 1 ? "bar" : "bars"}`, r: n.open.fills?.length ? n.open.r : toR(n.open, s.c[s.length - 1]) }];
    return [];
  }
  return firedSetups(s, 3, look.startsWith("t:") ? Number(look.slice(2)) : undefined).map((f) => ({ side: f.side, fresh: f.ago === 0, text: `${f.say}, ${ago(f.ago, s.tf)}`, script: setupScript(f.setup), name: f.say.replace(/ \(.*\)/, "").slice(0, 50) }));
}

"use client";
import { useQuery } from "@tanstack/react-query";
import { tfToMs } from "@tp/core";
import { ChartNoAxesColumn, ChevronLeft, CirclePlay, FlaskConical, PencilLine, Rocket } from "lucide-react";
import dynamic from "next/dynamic";
import Link from "next/link";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { Build, ResultStrip, RunState } from "@/components/build";
import { MarketPicker } from "@/components/market-picker";
import { Button, Loading, Notice } from "@/components/ui";
import { api } from "@/lib/api";
import { cn } from "@/lib/format";
import { strategyHref } from "@/lib/links";
import { useMode, useWorkspace } from "@/lib/store";

const STAGES = [["build", "Build", PencilLine], ["replay", "Replay", CirclePlay], ["analyze", "Analyze", ChartNoAxesColumn], ["stress", "Stress test", FlaskConical], ["deploy", "Deploy", Rocket]] as const;
// Each stage loads on its own, so opening a strategy doesn't wait for charts it isn't showing yet.
const load = { replay: () => import("@/components/replay"), analyze: () => import("@/components/analytics/dashboard"), stress: () => import("@/components/stress"), deploy: () => import("@/components/deploy") };
const Replay = dynamic(() => load.replay().then((m) => m.Replay), { ssr: false, loading: () => <Loading /> }), Dashboard = dynamic(() => load.analyze().then((m) => m.Dashboard), { ssr: false, loading: () => <Loading /> });
const Stress = dynamic(() => load.stress().then((m) => m.Stress), { ssr: false, loading: () => <Loading /> }), Deploy = dynamic(() => load.deploy().then((m) => m.Deploy), { ssr: false, loading: () => <Loading /> });
const DrawTrades = dynamic(() => import("@/components/draw").then((m) => m.DrawTrades), { ssr: false, loading: () => <Loading /> });
const Simple = dynamic(() => import("@/components/simple").then((m) => m.Simple), { ssr: false, loading: () => <Loading /> });
const ChartPage = dynamic(() => import("@/components/chart-page").then((m) => m.ChartPage), { ssr: false, loading: () => <Loading /> });
const FindStrategy = dynamic(() => import("@/components/find").then((m) => m.FindStrategy), { ssr: false, loading: () => <Loading /> });
type Stage = (typeof STAGES)[number][0];

export default function Page() { return <Suspense fallback={<Loading />}><ById /></Suspense>; }
function ById() { const id = useSearchParams().get("id") ?? ""; return <Workspace key={id} id={id} />; }

function Workspace({ id }: { id: string }) {
  const router = useRouter(), q = useSearchParams().get("view"), drawing = q === "draw", finding = q === "find", charting = q === "chart", stage: Stage = STAGES.some(([s]) => s === q) ? (q as Stage) : "build";
  const { data, error, refetch } = useQuery({ queryKey: ["strategy", id], queryFn: () => api.strategy(id), staleTime: 0, gcTime: 0 });
  const w = useWorkspace(), [focus, setFocus] = useState<number | null>(null), ready = w.id === id, { mode, setMode } = useMode(), simple = mode === "simple" && !q;
  useEffect(() => { if (data && useWorkspace.getState().id !== id) useWorkspace.getState().open(data); }, [data, id]);
  // Fetch the other stages while idle, so switching to them is instant.
  useEffect(() => { const t = setTimeout(() => Object.values(load).forEach((f) => void f()), 1200); return () => clearTimeout(t); }, []);
  // Leaving clears the workspace, so coming back always starts from what was saved.
  useEffect(() => () => { useWorkspace.setState({ id: null }); }, [id]);
  useEffect(() => { if (ready) document.title = `${w.name} | Trading Pro`; }, [ready, w.name]);
  const show = useCallback((s: Stage) => router.replace(strategyHref(id, s), { scroll: false }), [router, id]);
  const openTrade = useCallback((t: number) => { setFocus(t); show("replay"); }, [show]), focused = useCallback(() => setFocus(null), []);
  if (error) return <div className="p-6"><Notice kind="error" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}. <Link href="/" className="text-sel hover:underline">All strategies</Link></Notice></div>;
  if (!ready) return <Loading>Opening strategy</Loading>;
  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center gap-x-2 border-b bg-panel pr-3 pl-1 max-md:h-13 md:flex-wrap md:gap-x-5 md:gap-y-1.5 md:px-4 md:pt-1.5 short:flex-nowrap! short:pt-0!">
        <Link href="/" aria-label="All strategies" className="grid size-10 shrink-0 place-items-center text-ink2 md:hidden short:grid!"><ChevronLeft className="size-5" /></Link>
        <div className="flex min-w-0 flex-1 items-center gap-2 md:flex-none md:pb-1.5 short:pb-0!"><input value={w.name} maxLength={80} onChange={(e) => w.edit({ name: e.target.value })} aria-label="Strategy name" className="h-8 w-full min-w-0 truncate rounded-sm md:w-52 border border-transparent bg-transparent px-1.5 font-medium hover:border-line2 focus:bg-bg" /><span className={cn("w-16 text-xs", w.save !== "error" && "max-md:hidden", w.save === "error" ? "text-down" : "text-ink3")} role="status">{w.save === "saving" ? "Saving" : w.save === "error" ? "Not saved" : "Saved"}</span></div>
        <div className="shrink-0 md:pb-1.5 short:pb-0!"><MarketPicker /></div>
        {simple ? <Button size="sm" variant="ghost" className="shrink-0 md:ml-auto max-sm:hidden" onClick={() => setMode("full")}>All tools</Button> : <><Button size="sm" variant="ghost" className="shrink-0 short:hidden" onClick={() => { setMode("simple"); router.replace(strategyHref(id), { scroll: false }); }}>Simple<span className="max-lg:hidden"> view</span></Button>
        <nav className="ml-auto hidden self-stretch md:flex" aria-label="Strategy stages">{STAGES.map(([s, label]) => <button key={s} type="button" aria-current={stage === s ? "step" : undefined} onClick={() => show(s)} className={cn("border-b-2 border-transparent px-3 py-2 text-sm whitespace-nowrap text-ink2 short:px-2 hover:text-ink", stage === s && "border-ink text-ink")}>{label}</button>)}</nav></>}
      </div>
      <div className="min-h-0 flex-1 overflow-auto overscroll-contain">
        {simple ? <Simple /> : drawing ? <DrawTrades onDone={() => show("build")} /> : charting ? <ChartPage onDone={() => show("build")} /> : finding ? <FindStrategy onDone={() => show("build")} /> : stage === "build" ? <Build onChart={() => router.replace(strategyHref(id, "chart"), { scroll: false })} onFind={() => router.replace(strategyHref(id, "find"), { scroll: false })} onOpenTrade={openTrade} onDraw={() => router.replace(strategyHref(id, "draw"), { scroll: false })} /> : stage === "replay" ? <Replay focus={focus} onFocused={focused} /> : stage === "deploy" ? <Deploy /> : stage === "stress" ? <Stress onApplied={() => show("build")} />
          : w.barsError || w.runError ? <RunState /> : w.result ? <div className={cn("transition-opacity", w.stale && "opacity-60")}><Dashboard simulated={w.market.source === "demo"} trades={w.result.trades} riskPct={w.result.riskPct} tfMs={tfToMs(w.market.tf)} onOpenTrade={openTrade} /></div> : <Loading>{w.errors.length ? "Fix the rules under Build to see results" : w.loadingBars ? "Loading price history" : "Running the backtest"}</Loading>}
      </div>
      {!simple && stage === "build" && !drawing && !finding && !charting && <ResultStrip />}
      {!simple && <nav aria-label="Strategy stages" className="grid shrink-0 grid-cols-5 border-t bg-panel pb-[env(safe-area-inset-bottom)] md:hidden">
        {STAGES.map(([s, label, Icon]) => <button key={s} type="button" aria-current={stage === s ? "step" : undefined} onClick={() => show(s)} className={cn("flex h-14 flex-col items-center justify-center gap-0.5 text-xs text-ink3 active:bg-raised", stage === s && "font-medium text-ink")}><Icon className="size-5" strokeWidth={stage === s ? 2.2 : 1.7} />{label === "Stress test" ? "Stress" : label}</button>)}
      </nav>}
    </div>
  );
}

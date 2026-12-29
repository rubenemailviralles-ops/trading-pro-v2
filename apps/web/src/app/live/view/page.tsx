"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { compile, computeMetrics, seriesFromBars, tfToMs } from "@tp/core";
import { useRouter, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { Dashboard } from "@/components/analytics/dashboard";
import { PriceChart } from "@/components/chart/price-chart";
import type { OverlayTrade } from "@/components/chart/trade-overlay";
import { Journal, Tracking } from "@/components/journal";
import { copy } from "@/components/pine";
import { Calc } from "@/components/calc";
import { PositionStrip } from "@/components/position";
import { EventList } from "@/components/shell";
import { ScriptEditor } from "@/components/editor";
import { Button, Dialog, EnvBadge, Loading, Notice, Segmented } from "@/components/ui";
import { api, type Deployment, type LiveItem, type LiveTrade, type Snapshot } from "@/lib/api";
import { cn, fmtMoney, fmtPrice, fmtR, fmtTime, tone } from "@/lib/format";
import { usePrefs } from "@/lib/store";

export default function Page() { return <Suspense fallback={<Loading />}><ById /></Suspense>; }
function ById() { const id = useSearchParams().get("id") ?? ""; return <Detail key={id} id={id} />; }

function Detail({ id }: { id: string }) {
  const qc = useQueryClient(), router = useRouter(), tz = usePrefs((s) => s.tz);
  const { data, error } = useQuery({ queryKey: ["deployment", id], queryFn: () => api.deployment(id) }), { data: list } = useQuery({ queryKey: ["deployments"], queryFn: api.deployments }), { data: status } = useQuery({ queryKey: ["status"], queryFn: api.status });
  const [view, setView] = useState<"chart" | "journal" | "results" | "rules">("chart"), [ask, setAsk] = useState<"close" | "stop" | "delete" | null>(null), [busy, setBusy] = useState(false);
  if (error) return <div className="p-6"><Notice kind="error">{error.message}</Notice></div>;
  if (!data) return <Loading />;
  const d = list?.find((x: LiveItem) => x.deployment.id === id)?.deployment ?? data.deployment, live = list?.find((x) => x.deployment.id === id)?.live ?? data.live, p = live?.position ?? null, m = computeMetrics(data.trades, d.riskPct, d.startEquity), running = d.status !== "stopped";
  const act = async (f: () => Promise<unknown>, done: string) => { setBusy(true); try { await f(); toast(done); setAsk(null); } catch (e) { toast.error((e as Error).message); } setBusy(false); await Promise.all([qc.invalidateQueries({ queryKey: ["deployments"] }), qc.invalidateQueries({ queryKey: ["deployment", id] })]); };
  return (
    <div className="flex min-h-full flex-col lg:h-full">
      {d.env === "live" && running && <div className="shrink-0 bg-live px-4 py-1 text-sm font-semibold text-bg">Real money. Orders go to your broker account.</div>}
      <div className="flex shrink-0 flex-wrap items-center gap-x-4 gap-y-2 border-b bg-panel px-4 py-2.5">
        <h1 className="text-lg">{d.name}</h1><span className="text-ink2">{d.symbol} {d.tf}</span><EnvBadge env={d.env} /><span className={cn("text-sm", live?.health === "retrying" ? "text-down" : "text-ink2")} role="status">{running ? live?.message : "Stopped"}</span>
        <div className="ml-auto flex gap-2 max-sm:w-full max-sm:[&>button]:flex-1 max-sm:[&>button]:px-2">{running ? <>{p && <Button onClick={() => setAsk("close")}>Close trade</Button>}<Button disabled={busy} onClick={() => void act(() => api.act(id, d.status === "paused" ? "resume" : "pause"), d.status === "paused" ? "Resumed" : "Paused. Open trades are still managed")}>{d.status === "paused" ? "Resume" : <><span className="max-sm:hidden">Pause new trades</span><span className="sm:hidden">Pause</span></>}</Button><Button variant="danger" onClick={() => setAsk("stop")}>Stop</Button></> : <Button variant="danger" onClick={() => setAsk("delete")}>Delete</Button>}</div>
      </div>
      {running && <div className="shrink-0 border-b px-4 py-4">{p ? <><PositionStrip p={p} price={live!.price} big />{p.calc && <details className="mt-3 max-w-2xl"><summary className="text-sm text-ink2 pointer-coarse:py-2">How this trade was sized: <span className="num text-ink">{p.calc.pct.toFixed(2)}%</span> at risk, costs included</summary><div className="mt-2"><Calc z={p.calc} unit="" done planned={p.legs?.some((l) => l.kind === "add")} /></div></details>}</> : <div className="flex flex-wrap items-center gap-x-8 gap-y-1"><span className="text-xl font-semibold">No open trade</span><Countdown at={live?.nextBarAt} show={d.mode === "script"} />{live?.price != null && <span className="num text-ink2">{d.symbol} at <span className="text-ink">{fmtPrice(live.price)}</span>, {fmtTime(live.priceAt, tz, "time")}</span>}</div>}</div>}
      {d.mode === "webhook" && running && <Hook d={d} base={status?.publicUrl ?? ""} />}
      <div className="flex shrink-0 flex-wrap items-center gap-x-6 gap-y-2 border-b px-4 py-2 text-sm"><div className="no-bar -mx-4 max-w-[100vw] overflow-x-auto px-4"><Segmented label="View" value={view} onChange={setView} options={[...(running ? [{ value: "chart" as const, label: "Chart" }] : []), { value: "journal", label: "Journal" }, { value: "results", label: "Results" }, ...(d.mode === "script" ? [{ value: "rules" as const, label: "Rules" }] : [])]} /></div>
        {([["Closed trades", String(m.trades), ""], ["Total", fmtR(m.totalR), tone(m.totalR)], ["Today", fmtR(live?.todayR ?? 0), tone(live?.todayR ?? 0)], ["Balance", fmtMoney(live?.equity ?? d.state.equity), ""]] as const).map(([k, v, c]) => <span key={k} className="text-ink2">{k} <b className={cn("num text-ink", c)}>{v}</b></span>)}</div>
      <div className="grid min-h-0 flex-1 lg:grid-cols-[minmax(0,1fr)_320px]">
        <div className="min-h-[52dvh] min-w-0 overflow-auto lg:min-h-0">{view === "chart" && running ? <LiveChart d={d} live={live} trades={data.trades} tz={tz} /> : view === "rules" && d.mode === "script" ? <ScriptEditor value={d.script} readOnly /> : view === "journal" ? <><Tracking trades={data.trades} expected={d.expected} /><Journal id={id} trades={data.trades} /></> : <Dashboard simulated={d.source === "demo"} trades={data.trades} riskPct={d.riskPct} tfMs={tfToMs(d.tf)} />}</div>
        <aside className="min-h-0 overflow-y-auto border-t lg:border-t-0 lg:border-l" aria-label="Activity"><EventList events={data.events} /></aside>
      </div>
      <Dialog open={!!ask} onOpenChange={(o) => !o && setAsk(null)} title={ask === "close" ? "Close this trade now?" : ask === "stop" ? `Stop ${d.name}?` : `Delete ${d.name}?`} description={ask === "close" ? `It closes at market price, currently ${fmtR(p?.r ?? 0)}. The strategy keeps running and may open another.` : ask === "stop" ? (p ? `The open trade is closed at market price, currently ${fmtR(p.r)}. Then the strategy stops.` : "It takes no more trades. Its results stay here.") : "Its trades and activity are removed for good."}>
        <div className="flex justify-end gap-2"><Button onClick={() => setAsk(null)}>Cancel</Button><Button variant="danger" busy={busy} onClick={() => void act(async () => { if (ask === "close") await api.act(id, "close"); else if (ask === "stop") { if (p) await api.act(id, "close"); await api.act(id, "stop"); setView("results"); } else { await api.deleteDeployment(id); router.push("/live"); } }, ask === "close" ? "Trade closed" : ask === "stop" ? "Stopped" : "Deleted")}>{ask === "close" ? "Close trade" : ask === "stop" ? (p ? "Close trade and stop" : "Stop") : "Delete"}</Button></div>
      </Dialog>
    </div>
  );
}
function Countdown({ at, show }: { at?: number; show: boolean }) {
  const [now, setNow] = useState(0); useEffect(() => { const f = () => setNow(Date.now()); f(); const t = setInterval(f, 1000); return () => clearInterval(t); }, []);
  if (!at || !now || !show) return null;
  const s = Math.max(0, Math.round((at - now) / 1000)); return <span className="num text-ink2">Rules are checked again in {s >= 3600 ? `${Math.floor(s / 3600)}h ` : ""}{Math.floor((s % 3600) / 60)}m {String(s % 60).padStart(2, "0")}s</span>;
}
function Hook({ d, base }: { d: Deployment; base: string }) {
  const url = `${base || "https://YOUR-PUBLIC-ADDRESS"}/hooks/tradingview/${d.hookToken}`, msg = '{"action": "buy", "stop": {{plot("Stop")}}, "target": {{plot("Target")}}}';
  return <div className="shrink-0 space-y-2 border-b px-4 py-3 text-sm">{!base && <p className="text-ink2">TradingView has to reach this machine from the internet. Set PUBLIC_WEBHOOK_URL to your tunnel address; the README shows how.</p>}
    {([["Webhook URL", url], ["Alert message", msg]] as const).map(([k, v]) => <div key={k} className="flex items-center gap-3"><span className="w-28 shrink-0 text-ink2">{k}</span><code className="min-w-0 flex-1 truncate rounded-sm border bg-bg px-2 py-1 font-mono text-xs">{v}</code><Button size="sm" onClick={() => void copy(v, k)}>Copy</Button></div>)}
    <p className="text-xs text-ink3">Actions: buy, sell, close, or stop to tighten the stop. A stop price is required to open. Treat the URL like a password.</p></div>;
}

function LiveChart({ d, live, trades, tz }: { d: Deployment; live: Snapshot | null; trades: LiveTrade[]; tz: string }) {
  const host = useRef<HTMLDivElement>(null), chart = useRef<PriceChart | null>(null), loaded = useRef(false);
  const { data, error } = useQuery({ queryKey: ["live-bars", d.id], queryFn: () => api.deploymentBars(d.id), refetchInterval: d.source === "demo" ? 1000 : 3000 });
  const st = useMemo(() => { const c = d.mode === "script" ? compile(d.script) : null; return c?.ok ? c.strategy : null; }, [d.script, d.mode]);
  useEffect(() => { chart.current = new PriceChart(host.current!, tz, { pageScroll: true }); loaded.current = false; return () => { chart.current?.destroy(); chart.current = null; }; }, [tz]);
  useEffect(() => {
    if (!data?.closed.length || !chart.current) return;
    const s = seriesFromBars(d.symbol, d.tf, data.forming ? [...data.closed, data.forming] : data.closed), ms = tfToMs(d.tf);
    // Live trades are stored by time; find where each one falls among the bars on screen.
    const at = (t: number) => { let lo = 0, hi = s.length - 1; while (lo < hi) { const m = (lo + hi + 1) >> 1; if (s.t[m] <= t) lo = m; else hi = m - 1; } return lo; };
    const over: OverlayTrade[] = trades.filter((t) => t.exitTime >= s.t[0]).map((t) => ({ ...t, entryIdx: at(t.entryTime), exitIdx: at(t.exitTime), mfeIdx: at(t.mfeIdx * ms), ...(t.fills && { fills: t.fills.map((f) => ({ ...f, idx: at(f.time) })) }), stopPath: t.stopPath.map((x) => ({ idx: at(x.idx * ms), stop: x.stop })) }));
    const p = live?.position;
    if (p) over.push({ id: -1, side: p.side, entryIdx: at(p.entryTime), exitIdx: Infinity, entry: p.entry, exit: p.entry, initialStop: p.initialStop, target: p.target, risk: p.risk, r: p.r, live: true, mfePrice: p.entry, mfeIdx: 0, stopPath: [{ idx: at(p.entryTime), stop: p.initialStop }, ...(p.stop !== p.initialStop ? [{ idx: s.length - 1, stop: p.stop }] : [])] });
    chart.current.load(s, st ? st.plot(s).map(({ def: { e: _e, ...def }, values }) => ({ ...def, values })) : [], over, s.length - 1, loaded.current);
    loaded.current = true;
  }, [data, trades, live?.position, st, d.symbol, d.tf]);
  return <div className="relative h-full min-h-[420px]"><div ref={host} className="absolute inset-0" />{error && <div className="absolute inset-x-4 top-4 z-10"><Notice kind="error">{error.message}</Notice></div>}{!data?.closed.length && !error && <Loading>Loading prices</Loading>}</div>;
}

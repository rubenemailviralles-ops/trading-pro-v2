"use client";
import { useQuery } from "@tanstack/react-query";
import { correlation, defaultCosts, gridStats, weekly, type BarSeries, type GridStats, type TogetherResult } from "@tp/core";
import { useState } from "react";
import { api } from "@/lib/api";
import { cn, fmtInt, fmtNum, fmtPct, fmtR, tone } from "@/lib/format";
import { runShared } from "@/lib/pool";
import { START_EQUITY, useWorkspace } from "@/lib/store";
import { EquityChart } from "./analytics/equity";
import { Panel } from "./analytics/charts";
import { Progress, useSweep } from "./sweep";
import { Button, Field, Loading, Notice, Select } from "./ui";

interface Row { symbol: string; s: GridStats | null; error?: string }
const stats = (x: { trades: { exitTime: number; r: number }[] }) => gridStats({ values: [], t: Float64Array.from(x.trades, (t) => t.exitTime), r: Float64Array.from(x.trades, (t) => t.r) });

/** The same rules on several markets: first one by one, then as one account that trades them all. */
export function SeveralMarkets() {
  const w = useWorkspace(), { market: m } = w, { data } = useQuery({ queryKey: ["sources"], queryFn: api.sources }), { progress, go, cancel } = useSweep();
  const listed = data?.find((s) => s.id === m.source)?.symbols.map((s) => s.id) ?? [], all = [...new Set([m.symbol, ...(w.basket?.symbols ?? []), ...listed])];
  const [picked, setPicked] = useState<string[] | null>(null), pick = picked ?? w.basket?.symbols ?? all.slice(0, 6);
  const [rows, setRows] = useState<Row[] | null>(null), [loading, setLoading] = useState(0), [series, setSeries] = useState<BarSeries[]>([]), [ran, setRan] = useState("");
  const [cap, setCap] = useState(String(w.basket?.maxOpen ?? 3)), [use, setUse] = useState<string[]>([]), [joint, setJoint] = useState<{ r: TogetherResult; key: string } | null>(null), [busy, setBusy] = useState(false), [failed, setFailed] = useState("");
  if (m.source === "csv") return <p className="p-5 text-ink2">Your own file holds one market. Pick a live data source at the top to test several.</p>;
  if (!data) return <Loading />;
  const costsOf = (symbol: string) => (symbol === m.symbol ? w.costs : defaultCosts(m.source, symbol)), key = `${w.script}|${m.source}|${m.tf}|${m.period}`;
  const run = async () => {
    setRows(null); setJoint(null); setFailed("");
    const to = Date.now(), from = to - Number(m.period) * 86_400_000, got: { symbol: string; series?: BarSeries; error?: string }[] = [];
    // One at a time keeps long histories inside the source's request limits.
    for (const symbol of pick) { setLoading(got.length + 1); try { got.push({ symbol, series: symbol === m.symbol && w.bars ? w.bars : await api.bars(m.source, symbol, m.tf, from, to) }); } catch (e) { got.push({ symbol, error: (e as Error).message }); } }
    setLoading(0);
    const ok = got.filter((g): g is { symbol: string; series: BarSeries } => !!g.series && g.series.length > 50);
    try {
      const r = await go(ok.map((g) => ({ source: w.script, key: `m|${m.source}|${g.symbol}|${m.tf}|${m.period}|${to}`, series: g.series, options: { costs: costsOf(g.symbol), startEquity: START_EQUITY } })));
      setRows(got.map((g) => { const i = ok.findIndex((o) => o.symbol === g.symbol); return i < 0 ? { symbol: g.symbol, s: null, error: g.error ?? "Too few bars" } : { symbol: g.symbol, s: gridStats({ values: [], ...r[i] }) }; }));
      setSeries(ok.map((g) => g.series)); setUse(ok.map((g) => g.symbol)); setRan(key);
    } catch { /* cancelled */ }
  };
  const together = async () => {
    setBusy(true); setFailed("");
    try { setJoint({ r: await runShared(w.script, series.filter((s) => use.includes(s.symbol)).map((s) => ({ s, costs: costsOf(s.symbol) })), Number(cap), START_EQUITY), key: `${key}|${use.join()}|${cap}` }); } catch (e) { setFailed((e as Error).message); }
    setBusy(false);
  };
  const max = rows ? Math.max(0.01, ...rows.map((r) => Math.abs(r.s?.avgR ?? 0))) : 1, tested = rows?.filter((r) => r.s?.trades) ?? [], up = tested.filter((r) => r.s!.avgR > 0).length;
  const js = joint && stats(joint.r), saved = w.basket && joint && w.basket.symbols.join() === joint.r.perMarket.map((x) => x.symbol).join() && w.basket.maxOpen === Number(cap);
  return (
    <div className="grid gap-px bg-line">
      <Panel title="Does it work anywhere else?" note={`The same rules on each market from this source, ${m.tf}, same period, each with its own typical costs.`}>
        <fieldset className="mb-4 flex flex-wrap gap-1.5"><legend className="mb-1.5 text-sm text-ink2">Markets to test</legend>{all.map((s) => <button key={s} type="button" aria-pressed={pick.includes(s)} onClick={() => setPicked(pick.includes(s) ? pick.filter((x) => x !== s) : [...pick, s])} className={cn("rounded-sm border px-2.5 py-1 text-sm text-ink2 hover:border-ink3 pointer-coarse:py-2", pick.includes(s) && "border-ink bg-hover text-ink")}>{s}</button>)}</fieldset>
        {loading ? <p role="status" className="text-ink2">Loading prices, {loading} of {pick.length}</p> : progress ? <Progress p={progress} onCancel={cancel} /> : <Button variant="primary" className="max-sm:w-full" disabled={!pick.length || w.errors.length > 0} onClick={() => void run()}>Test {pick.length} {pick.length === 1 ? "market" : "markets"}</Button>}
        {rows && <><p className="mt-5 mb-2 font-medium">Profitable on {up} of {tested.length} markets</p><div className="overflow-x-auto"><table className="num w-full min-w-[460px] text-sm"><thead><tr className="text-left text-ink3 [&>th]:pb-1.5 [&>th]:font-normal"><th>Market</th><th className="w-[26%]"><span className="sr-only">Average as a bar</span></th><th className="text-right">Average</th><th className="text-right">Total</th><th className="text-right">Profit factor</th><th className="text-right">Trades</th></tr></thead><tbody>{rows.map(({ symbol, s, error }) => <tr key={symbol} className="border-t [&>td]:py-2"><td className={cn(symbol === m.symbol && "font-semibold")}>{symbol}</td>{s ? <><td><div className="relative h-3"><i className="absolute inset-y-0 left-1/2 w-px bg-line2" /><i className={cn("absolute inset-y-0", s.avgR >= 0 ? "left-1/2 bg-up" : "right-1/2 bg-down")} style={{ width: `${(Math.abs(s.avgR) / max) * 50}%` }} /></div></td><td className={cn("text-right font-semibold", tone(s.avgR))}>{s.trades ? fmtR(s.avgR) : "–"}</td><td className="text-right">{s.trades ? fmtR(s.totalR, 1) : "–"}</td><td className="text-right">{s.trades ? fmtNum(s.profitFactor) : "–"}</td><td className="text-right">{fmtInt(s.trades)}</td></> : <td colSpan={5} className="text-ink2">{error}</td>}</tr>)}</tbody></table></div></>}
      </Panel>
      {series.length > 1 && rows && <Panel title="Trade them together" note="One account, one balance. When the most trades allowed are already open, a new signal is skipped, in the backtest and live alike.">
        {ran !== key && <Notice kind="warn">The rules or market changed since this test. Test the markets again first.</Notice>}
        <fieldset className="mb-4 flex flex-wrap gap-1.5"><legend className="mb-1.5 text-sm text-ink2">Trade on</legend>{series.map(({ symbol: s }) => <button key={s} type="button" aria-pressed={use.includes(s)} onClick={() => setUse(use.includes(s) ? use.filter((x) => x !== s) : series.map((x) => x.symbol).filter((x) => x === s || use.includes(x)))} className={cn("rounded-sm border px-2.5 py-1 text-sm text-ink2 hover:border-ink3 pointer-coarse:py-2", use.includes(s) && "border-ink bg-hover text-ink")}>{s}</button>)}</fieldset>
        <div className="flex flex-wrap items-end gap-3"><Field label="Most trades open at once"><Select label="Most trades open at once" className="w-28" value={cap} onChange={setCap} options={Array.from({ length: Math.max(use.length, Number(cap)) }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} /></Field><Button variant="primary" busy={busy} disabled={use.length < 2 || ran !== key} onClick={() => void together()}>Test them together</Button></div>
        {failed && <Notice kind="error">{failed}</Notice>}
        {joint && js && <div className={cn("mt-5", joint.key !== `${key}|${use.join()}|${cap}` && "opacity-50")}>
          <div className="mb-3 flex flex-wrap items-end gap-x-7 gap-y-2"><div><div className={cn("num text-3xl leading-none font-semibold", tone(js.totalR))}>{fmtR(js.totalR, 1)}</div><div className="mt-1 text-sm text-ink2">over {fmtInt(js.trades)} trades</div></div>{([["Average", fmtR(js.avgR)], ["Profit factor", fmtNum(js.profitFactor)], ["Max drawdown", fmtR(-js.maxDrawdownR, 1)], ["Most open at once", String(joint.r.peak)]] as const).map(([k, v]) => <div key={k}><div className="num text-lg leading-tight">{v}</div><div className="text-sm text-ink3">{k}</div></div>)}</div>
          {js.trades > 0 && <EquityChart trades={joint.r.trades} riskPct={joint.r.riskPct} height={180} compact />}
          <table className="num mt-4 w-full text-sm"><thead><tr className="text-left text-ink3 [&>th]:pb-1.5 [&>th]:font-normal"><th>Market</th><th className="text-right">Added</th><th className="text-right">Trades</th><th className="text-right">Skipped</th></tr></thead><tbody>{joint.r.perMarket.map((x) => <tr key={x.symbol} className="border-t [&>td]:py-1.5"><td>{x.symbol}</td><td className={cn("text-right font-semibold", tone(x.totalR))}>{fmtR(x.totalR, 1)}</td><td className="text-right">{fmtInt(x.trades)}</td><td className="text-right text-ink2">{fmtInt(x.missed)}</td></tr>)}</tbody></table>
          <Overlap r={joint.r} />
          <div className="mt-4 flex flex-wrap items-center gap-3"><Button variant="primary" disabled={!!saved} onClick={() => w.edit({ basket: { symbols: joint.r.perMarket.map((x) => x.symbol), maxOpen: Number(cap) } })}>{saved ? "Ready to deploy together" : "Use this group"}</Button>{w.basket && <Button variant="ghost" onClick={() => w.edit({ basket: null })}>Back to one market</Button>}<span className="text-sm text-ink2">{saved ? "Deploy now offers to trade them together." : "Saves the group with this strategy, for Deploy."}</span></div>
        </div>}
      </Panel>}
    </div>
  );
}

/** Do the markets win and lose in the same weeks? If so, trading more of them spreads less risk than it seems. */
function Overlap({ r }: { r: TogetherResult }) {
  const ws = r.perMarket.map(({ symbol }) => { const t = r.trades.filter((x) => x.symbol === symbol); return { symbol, w: weekly({ t: Float64Array.from(t, (x) => x.exitTime), r: Float64Array.from(t, (x) => x.r) }, r.from, r.to + 1) }; });
  let sum = 0, n = 0, top = { v: -2, a: "", b: "" };
  ws.forEach((a, i) => ws.slice(i + 1).forEach((b) => { const v = correlation(a.w, b.w); sum += v; n++; if (v > top.v) top = { v, a: a.symbol, b: b.symbol }; }));
  if (!n || r.to - r.from < 90 * 86_400_000) return null;
  const avg = sum / n;
  return <p className="mt-3 text-sm text-ink2">{avg > 0.5 ? "These markets mostly win and lose in the same weeks, so together they act like one bigger bet." : avg > 0.2 ? "Results overlap somewhat from week to week." : "Results are mostly independent from week to week, which is what spreads risk."} Average link {fmtPct(avg * 100, 0)}{n > 1 && <>, strongest {fmtPct(top.v * 100, 0)} between {top.a} and {top.b}</>}.</p>;
}

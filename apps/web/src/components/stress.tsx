"use client";
import { useQuery } from "@tanstack/react-query";
import { CHALLENGES, defaultCosts, gridStats, monteCarlo, simulateChallenge, suggestRange, tunables, walkForward, withValues, type ChallengeRules, type GridRun, type GridStats, type Tunable } from "@tp/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn, fmtInt, fmtNum, fmtPct, fmtR, fmtTime, tone } from "@/lib/format";
import { runMany } from "@/lib/pool";
import { START_EQUITY, usePrefs, useWorkspace } from "@/lib/store";
import { niceTicks, useWidth } from "./analytics/equity";
import { Panel } from "./analytics/charts";
import { Button, Field, Input, Notice, Segmented, Select, SimulatedNote } from "./ui";

const TABS = [["settings", "Settings"], ["markets", "Other markets"], ["luck", "Luck"], ["prop", "Prop challenge"]] as const;
type Tab = (typeof TABS)[number][0];

/** Four ways to try to break a strategy before real money does. */
export function Stress({ onApplied }: { onApplied: () => void }) {
  const [tab, setTab] = useState<Tab>("settings"), demo = useWorkspace((s) => s.market.source === "demo"), trades = useWorkspace((s) => s.result?.trades);
  if (!trades) return <p className="p-6 text-ink2">Fix the rules under Build first.</p>;
  return (
    <div className="mx-auto max-w-6xl">
      <div className="no-bar sticky top-0 z-20 overflow-x-auto border-b bg-bg px-4 py-2.5"><Segmented label="Test" value={tab} onChange={setTab} options={TABS.map(([value, label]) => ({ value, label }))} /></div>
      {demo && <SimulatedNote className="mx-4 mt-4 sm:mx-5" />}
      {tab === "settings" ? <Settings onApplied={onApplied} /> : tab === "markets" ? <Markets /> : tab === "luck" ? <Luck /> : <Prop />}
    </div>
  );
}

function useSweep() {
  const [progress, setProgress] = useState<[number, number] | null>(null), ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  const go = async (jobs: Parameters<typeof runMany>[0]) => {
    ctl.current?.abort(); const c = (ctl.current = new AbortController());
    setProgress([0, jobs.length]); let last = 0;
    try { return await runMany(jobs, (d) => { const n = performance.now(); if (n - last > 60 || d === jobs.length) { last = n; setProgress([d, jobs.length]); } }, c.signal); }
    finally { if (ctl.current === c) setProgress(null); }
  };
  return { progress, go, cancel: () => ctl.current?.abort() };
}
const Progress = ({ p, onCancel }: { p: [number, number]; onCancel: () => void }) => <div className="flex items-center gap-3" role="status"><div className="h-1.5 w-40 rounded-full bg-line2"><i className="block h-full rounded-full bg-ink" style={{ width: `${(p[0] / p[1]) * 100}%` }} /></div><span className="num text-sm text-ink2">{p[0]} of {p[1]} backtests</span><Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div>;

/** The script line with the number in question picked out. */
const Where = ({ p }: { p: Tunable }) => <code className="font-mono text-xs"><span className="text-ink2">{p.text.slice(0, p.start).trimStart()}</span><b className="text-ink">{p.text.slice(p.start, p.end)}</b><span className="text-ink2">{p.text.slice(p.end)}</span></code>;
type Metric = "totalR" | "avgR" | "profitFactor" | "score";
const METRIC: Record<Metric, string> = { score: "Quality (SQN)", totalR: "Total R", avgR: "Average R", profitFactor: "Profit factor" };
const show = (m: Metric, s: GridStats) => (!s.trades ? "–" : m === "totalR" ? fmtR(s.totalR, 0) : m === "avgR" ? fmtR(s.avgR) : fmtNum(s[m], 2));

function Settings({ onApplied }: { onApplied: () => void }) {
  const w = useWorkspace(), tz = usePrefs((s) => s.tz), list = useMemo(() => tunables(w.script), [w.script]), { progress, go, cancel } = useSweep();
  const [a, setA] = useState(""), [b, setB] = useState("none"), [metric, setMetric] = useState<Metric>("score"), [part, setPart] = useState<"all" | "fit" | "unseen">("all"), [done, setDone] = useState<{ runs: GridRun[]; xs: number[]; ys: number[]; pa: Tunable; pb: Tunable | null; script: string } | null>(null), [pick, setPick] = useState<number | null>(null);
  const pa = list.find((p) => p.id === a) ?? list[0], pb = list.find((p) => p.id === b && p.id !== pa?.id) ?? null;
  if (!pa || !w.bars || !w.result) return <p className="p-5 text-ink2">There are no numbers in the rules to vary.</p>;
  const { from, to } = w.result, split = from + (to - from) * 0.7;
  const run = async () => {
    const xs = suggestRange(pa), ys = pb ? suggestRange(pb) : [0], combos = ys.flatMap((y) => xs.map((x) => [x, y]));
    try {
      const r = await go(combos.map(([x, y]) => ({ source: withValues(w.script, pb ? [pa, pb] : [pa], [x, y]), key: `${w.barsKey}|${w.bars!.t[w.bars!.length - 1]}`, series: w.bars!, options: { costs: w.costs, startEquity: START_EQUITY } })));
      setDone({ runs: r.map((g, i) => ({ values: combos[i], ...g })), xs, ys, pa, pb, script: w.script }); setPick(null);
    } catch (e) { if ((e as Error).name !== "AbortError") toast.error((e as Error).message); }
  };
  const opts = list.map((p) => ({ value: p.id, label: <Where p={p} /> }));
  const stats = done?.runs.map((r) => gridStats(r, part === "unseen" ? split : from, part === "fit" ? split : to + 1)), wf = done && walkForward(done.runs, from, to + 1);
  const cur = done && done.runs.findIndex((r) => r.values[0] === done.pa.value && (!done.pb || r.values[1] === done.pb.value)), good = stats ? stats.filter((s) => s.totalR > 0).length / stats.length : 0, sel = pick ?? cur ?? 0;
  const mid = metric === "profitFactor" ? 1 : 0, spread = stats ? Math.max(1e-9, ...stats.filter((s) => s.trades).map((s) => Math.min(Math.abs(s[metric] - mid), metric === "profitFactor" ? 1.5 : Infinity))) : 1;
  const color = (s: GridStats) => { const v = s[metric] - mid, k = Math.min(1, Math.abs(v) / spread); return !s.trades ? "var(--color-panel)" : `color-mix(in oklab, var(--color-${v > 0 ? "up" : "down"}) ${Math.round(10 + k * 60)}%, var(--color-raised))`; };
  return (
    <div className="grid gap-px bg-line">
      <Panel title="Does it survive different settings?" note="Runs the strategy with values around yours. A real edge degrades gently; a lucky one works at a single value.">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Vary" className="min-w-0 max-sm:w-full"><Select label="First setting" className="w-full sm:w-72" value={pa.id} onChange={setA} options={opts} /></Field>
          <Field label="Against" className="min-w-0 max-sm:w-full"><Select label="Second setting" className="w-full sm:w-72" value={pb?.id ?? "none"} onChange={setB} options={[{ value: "none", label: "Nothing else" }, ...opts.filter((o) => o.value !== pa.id)]} /></Field>
          {progress ? <Progress p={progress} onCancel={cancel} /> : <Button variant="primary" className="max-sm:w-full" onClick={() => void run()}>Run the sweep</Button>}
        </div>
      </Panel>
      {done && stats && wf && <>
        {done.script !== w.script && <div className="bg-bg p-4"><Notice kind="warn">The rules changed since this sweep. Run it again for current numbers.</Notice></div>}
        <Panel title={good >= 0.75 ? "Most nearby settings also make money" : good >= 0.4 ? "Results depend on the exact settings" : "Nearby settings mostly lose"} note={`${fmtPct(good * 100, 0)} of ${stats.length} combinations ended above zero`}
          action={<Select label="Measure" value={metric} onChange={(v: Metric) => setMetric(v)} options={(Object.keys(METRIC) as Metric[]).map((m) => ({ value: m, label: METRIC[m] }))} />}>
          <div className="no-bar mb-3 overflow-x-auto"><Segmented label="Part of history" value={part} onChange={setPart} options={[{ value: "all", label: "All history" }, { value: "fit", label: "First 70%" }, { value: "unseen", label: "Last 30%" }]} /></div>
          <div className="overflow-x-auto"><table className="num w-full border-separate border-spacing-[2px] text-center text-sm" aria-label="Results by setting">
            <thead><tr>{done.pb && <th />}{done.xs.map((x) => <th key={x} className="pb-1 text-xs font-normal text-ink3">{x}</th>)}</tr></thead>
            <tbody>{done.ys.map((y, yi) => <tr key={y}>{done.pb && <th className="pr-1.5 text-right text-xs font-normal text-ink3">{y}</th>}{done.xs.map((x, xi) => { const i = yi * done.xs.length + xi, s = stats[i]; return <td key={x} className="p-0"><button type="button" onClick={() => setPick(i)} aria-pressed={sel === i} aria-label={`${x}${done.pb ? `, ${y}` : ""}: ${show(metric, s)}, ${s.trades} trades`} className={cn("h-10 w-full min-w-13 rounded-xs", sel === i && "outline-2 outline-ink", i === cur && "font-bold underline decoration-2 underline-offset-4")} style={{ background: color(s) }}>{show(metric, s)}</button></td>; })}</tr>)}</tbody>
          </table></div>
          <div className="mt-2 flex flex-wrap justify-between gap-2 text-xs text-ink3"><span>Across: <Where p={done.pa} /></span>{done.pb && <span>Down: <Where p={done.pb} /></span>}<span>Underlined: your current values</span></div>
          {stats[sel] && <div className="mt-4 flex flex-wrap items-center gap-x-6 gap-y-2 border-t pt-3 text-sm"><b className="num">{done.runs[sel].values.slice(0, done.pb ? 2 : 1).join(" / ")}</b>{([["Total", fmtR(stats[sel].totalR, 1)], ["Average", fmtR(stats[sel].avgR)], ["Profit factor", fmtNum(stats[sel].profitFactor)], ["Max drawdown", fmtR(-stats[sel].maxDrawdownR, 1)], ["Trades", fmtInt(stats[sel].trades)]] as const).map(([k, v]) => <span key={k} className="text-ink2">{k} <b className="num text-ink">{v}</b></span>)}
            {sel !== cur && done.script === w.script && <Button size="sm" onClick={() => { w.edit({ script: withValues(w.script, done.pb ? [done.pa, done.pb] : [done.pa], done.runs[sel].values) }); toast("Settings applied to the rules"); onApplied(); }}>Use these settings</Button>}</div>}
        </Panel>
        <Panel title="Walk-forward" note="Picks the best settings on past data only, trades the next stretch with them, then moves on. This is the honest version of the sweep.">
          {wf.r.length ? <div className="mb-4 flex flex-wrap gap-x-8 gap-y-2">{([["On unseen data", fmtR(wf.testAvgR), "average per trade", wf.testAvgR], ["On fitted data", fmtR(wf.trainAvgR), "average per trade", 0], ["Edge kept", wf.efficiency === null ? "–" : fmtPct(wf.efficiency * 100, 0), wf.efficiency === null ? "" : wf.efficiency >= 0.5 ? "above 50% is healthy" : "under 50% suggests over-fitting", 0], ["Total unseen", fmtR(wf.r.reduce((x, y) => x + y, 0), 1), `${wf.r.length} trades`, wf.testAvgR]] as const).map(([k, v, h, t]) => <div key={k}><div className={cn("num text-xl leading-tight", t !== 0 && tone(t))}>{v}</div><div className="text-sm text-ink2">{k}</div><div className="text-xs text-ink3">{h}</div></div>)}</div> : <p className="mb-3 text-ink2">No settings were profitable enough on past data to be worth trading.</p>}
          <div className="overflow-x-auto"><table className="num w-full min-w-[480px] text-sm"><thead><tr className="text-left text-ink3 [&>th]:pb-1.5 [&>th]:font-normal"><th>Traded</th><th>Settings chosen</th><th className="text-right">Past average</th><th className="text-right">Unseen average</th><th className="text-right">Unseen total</th></tr></thead><tbody>{wf.folds.map((f) => <tr key={f.testFrom} className="border-t [&>td]:py-1.5"><td>{fmtTime(f.testFrom, tz, "date")}</td><td>{f.values ? f.values.slice(0, done.pb ? 2 : 1).join(" / ") : "Stood aside"}</td><td className="text-right">{f.train && f.values ? fmtR(f.train.avgR) : "–"}</td><td className="text-right">{f.test?.trades ? fmtR(f.test.avgR) : "–"}</td><td className={cn("text-right font-semibold", f.test?.trades && tone(f.test.totalR))}>{f.test?.trades ? fmtR(f.test.totalR, 1) : "–"}</td></tr>)}</tbody></table></div>
        </Panel>
      </>}
    </div>
  );
}

function Markets() {
  const w = useWorkspace(), { data } = useQuery({ queryKey: ["sources"], queryFn: api.sources }), { progress, go, cancel } = useSweep(), [rows, setRows] = useState<{ symbol: string; s: GridStats | null; error?: string }[] | null>(null), [loading, setLoading] = useState(false);
  const { market: m } = w, others = data?.find((s) => s.id === m.source)?.symbols.map((s) => s.id) ?? [];
  if (m.source === "csv") return <p className="p-5 text-ink2">Your own file holds one market. Pick a live data source at the top to compare several.</p>;
  const run = async () => {
    setLoading(true); setRows(null);
    const to = Date.now(), from = to - Number(m.period) * 86_400_000, symbols = [...new Set([m.symbol, ...others])];
    const got = await Promise.all(symbols.map(async (symbol) => { try { return { symbol, series: await api.bars(m.source, symbol, m.tf, from, to) }; } catch (e) { return { symbol, error: (e as Error).message }; } }));
    setLoading(false);
    const ok = got.filter((g): g is { symbol: string; series: Awaited<ReturnType<typeof api.bars>> } => "series" in g && !!g.series && g.series.length > 50);
    try { const r = await go(ok.map((g) => ({ source: w.script, key: `m|${m.source}|${g.symbol}|${m.tf}|${m.period}|${to}`, series: g.series, options: { costs: g.symbol === m.symbol ? w.costs : defaultCosts(m.source, g.symbol), startEquity: START_EQUITY } }))); setRows(got.map((g) => { const i = ok.findIndex((o) => o.symbol === g.symbol); return i < 0 ? { symbol: g.symbol, s: null, error: "error" in g ? g.error : "Too few bars" } : { symbol: g.symbol, s: gridStats({ values: [], ...r[i] }) }; })); } catch { /* cancelled */ }
  };
  const max = rows ? Math.max(0.01, ...rows.map((r) => Math.abs(r.s?.avgR ?? 0))) : 1, tested = rows?.filter((r) => r.s?.trades) ?? [], up = tested.filter((r) => r.s!.avgR > 0).length;
  return (
    <Panel title="Does it work anywhere else?" note={`The same rules on every listed market from this source, ${m.tf}, same period, each with its own typical costs.`}>
      {loading ? <p role="status" className="text-ink2">Loading price history</p> : progress ? <Progress p={progress} onCancel={cancel} /> : <Button variant="primary" className="max-sm:w-full" disabled={!others.length || w.errors.length > 0} onClick={() => void run()}>Test {new Set([m.symbol, ...others]).size} markets</Button>}
      {rows && <><p className="mt-5 mb-2 font-medium">Profitable on {up} of {tested.length} markets</p><div className="overflow-x-auto"><table className="num w-full min-w-[460px] text-sm"><thead><tr className="text-left text-ink3 [&>th]:pb-1.5 [&>th]:font-normal"><th>Market</th><th className="w-[26%]"><span className="sr-only">Average as a bar</span></th><th className="text-right">Average</th><th className="text-right">Total</th><th className="text-right">Profit factor</th><th className="text-right">Trades</th></tr></thead><tbody>{rows.map(({ symbol, s, error }) => <tr key={symbol} className="border-t [&>td]:py-2"><td className={cn(symbol === m.symbol && "font-semibold")}>{symbol}</td>{s ? <><td><div className="relative h-3"><i className="absolute inset-y-0 left-1/2 w-px bg-line2" /><i className={cn("absolute inset-y-0", s.avgR >= 0 ? "left-1/2 bg-up" : "right-1/2 bg-down")} style={{ width: `${(Math.abs(s.avgR) / max) * 50}%` }} /></div></td><td className={cn("text-right font-semibold", tone(s.avgR))}>{s.trades ? fmtR(s.avgR) : "–"}</td><td className="text-right">{s.trades ? fmtR(s.totalR, 1) : "–"}</td><td className="text-right">{s.trades ? fmtNum(s.profitFactor) : "–"}</td><td className="text-right">{fmtInt(s.trades)}</td></> : <td colSpan={5} className="text-ink2">{error}</td>}</tr>)}</tbody></table></div></>}
    </Panel>
  );
}

function Luck() {
  const { result } = useWorkspace(), mc = useMemo(() => result && monteCarlo(result.trades, 2000), [result]), [ref, w] = useWidth<HTMLDivElement>(), H = 300, R = 46;
  return (
    <div className="grid gap-px bg-line"><Panel title="Same edge, different luck" note="Draws your trades at random 2,000 times. Nine in ten runs stay inside the wide band, half inside the narrow one.">
      <div ref={ref}>{!mc ? <p className="text-ink2">Needs at least 20 trades.</p> : (() => {
        const f = mc.fan, lo = Math.min(0, ...f.p5), hi = Math.max(1, ...f.p95), n = f.at[f.at.length - 1], x = (v: number) => (v / n) * (w - R), y = (v: number) => 8 + (1 - (v - lo) / (hi - lo)) * (H - 36);
        const band = (a: number[], b: number[]) => `M0,${y(0)}${a.map((v, i) => `L${x(f.at[i])},${y(v)}`).join("")}${[...b].reverse().map((v, i) => `L${x(f.at[b.length - 1 - i])},${y(v)}`).join("")}Z`, line = (a: number[]) => `M0,${y(0)}${a.map((v, i) => `L${x(f.at[i])},${y(v)}`).join("")}`;
        let r = 0; const real = result!.trades.map((t) => (r += t.r)), every = Math.max(1, Math.floor(real.length / 600));
        return <svg width={w} height={H} role="img" aria-label={`Range of outcomes after ${n} trades: ${fmtR(mc.totalR.p5, 0)} to ${fmtR(mc.totalR.p95, 0)}`} className="block">{niceTicks(lo, hi, 5).map((v) => <g key={v}><line x1="0" x2={w - R} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--color-line2)" : "var(--color-line)"} /><text x={w - R + 6} y={y(v) + 4} className="num fill-ink3 text-xs">{fmtR(v, 0)}</text></g>)}<path d={band(f.p5, f.p95)} fill="var(--color-sel)" opacity=".14" /><path d={band(f.p25, f.p75)} fill="var(--color-sel)" opacity=".22" /><path d={line(f.p50)} fill="none" stroke="var(--color-sel)" strokeWidth="2" /><path d={`M0,${y(0)}${real.filter((_, i) => i % every === 0 || i === real.length - 1).map((v, i, a) => `L${x(i === a.length - 1 ? n : i * every + 1)},${y(v)}`).join("")}`} fill="none" stroke="var(--color-ink)" strokeWidth="1.5" /><text x="0" y={H - 4} className="fill-ink3 text-xs">First trade</text><text x={w - R} y={H - 4} textAnchor="end" className="num fill-ink3 text-xs">{fmtInt(n)} trades</text></svg>;
      })()}</div>
      {mc && <><div className="mt-2 flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink2"><span className="inline-flex items-center gap-2"><i className="h-0.5 w-4 bg-ink" />Your backtest</span><span className="inline-flex items-center gap-2"><i className="h-0.5 w-4 bg-sel" />Middle run</span><span className="inline-flex items-center gap-2"><i className="h-3 w-4 bg-sel/35" />Half of runs</span><span className="inline-flex items-center gap-2"><i className="h-3 w-4 bg-sel/15" />9 in 10 runs</span></div>
        <dl className="mt-5 grid gap-x-10 text-sm sm:grid-cols-2">{([["Typical worst drawdown", fmtR(-mc.drawdownR.p50, 1)], ["1 run in 20 is worse than", fmtR(-mc.drawdownR.p95, 1)], ["1 run in 100 is worse than", fmtR(-mc.drawdownR.p99, 1)], ["Runs that ended in a loss", fmtPct(mc.lossChance * 100)]] as const).map(([k, v]) => <div key={k} className="flex justify-between border-t py-2"><dt className="text-ink2">{k}</dt><dd className="num font-medium">{v}</dd></div>)}</dl></>}
    </Panel></div>
  );
}

const RISKS = [0.25, 0.5, 0.75, 1, 1.5, 2];
function Prop() {
  const { result } = useWorkspace(), [kind, setKind] = useState("twoStep"), [rules, setRules] = useState<ChallengeRules>(CHALLENGES.twoStep.rules), [risk, setRisk] = useState(result?.riskPct ?? 1);
  const all = useMemo(() => [...new Set([...RISKS, result?.riskPct ?? 1])].sort((a, b) => a - b).map((x) => ({ x, r: simulateChallenge(result?.trades ?? [], rules, x) })), [result, rules]), now = all.find((a) => a.x === risk)?.r ?? all[0].r;
  const num = (k: "dailyLossPct" | "maxLossPct" | "minDays", v: string) => { const n = Number(v); if (v.trim() && n >= 0 && n <= 100) { setRules({ ...rules, [k]: n }); setKind("custom"); } };
  const best = [...all].filter((a) => a.r.passRate !== null).sort((a, b) => b.r.passRate! - a.r.passRate!)[0];
  return (
    <div className="grid gap-px bg-line">
      <Panel title="Would it pass a prop firm challenge?" note="Starts the challenge from many points in your backtest and counts how each attempt ends. Open losses count against the limits.">
        <div className="flex flex-wrap items-end gap-3">
          <Field label="Rules" className="max-sm:w-full"><Select label="Challenge" className="w-full sm:w-44" value={kind} onChange={(v) => { setKind(v); if (CHALLENGES[v]) setRules(CHALLENGES[v].rules); }} options={[...Object.entries(CHALLENGES).map(([value, c]) => ({ value, label: c.label })), { value: "custom", label: "Custom" }]} /></Field>
          <Field label="Targets, %" className="w-24"><Input key={`t${kind}`} defaultValue={rules.targets.join(", ")} onBlur={(e) => { const t = e.target.value.split(/[,\s]+/).map(Number).filter((x) => x > 0 && x <= 100); if (t.length && t.length <= 4 && t.join() !== rules.targets.join()) { setRules({ ...rules, targets: t }); setKind("custom"); } }} /></Field>
          <Field label="Daily loss, %" className="w-24"><Input key={`d${kind}`} inputMode="decimal" defaultValue={rules.dailyLossPct} onChange={(e) => num("dailyLossPct", e.target.value)} /></Field>
          <Field label="Max loss, %" className="w-24"><Input key={`m${kind}`} inputMode="decimal" defaultValue={rules.maxLossPct} onChange={(e) => num("maxLossPct", e.target.value)} /></Field>
          <Field label="Min. days" className="w-24"><Input key={`n${kind}`} inputMode="numeric" defaultValue={rules.minDays} onChange={(e) => num("minDays", e.target.value)} /></Field>
          <Segmented label="Max loss is measured from" value={rules.drawdown} onChange={(drawdown) => { setRules({ ...rules, drawdown }); setKind("custom"); }} options={[{ value: "static", label: "From start" }, { value: "trailing", label: "Trails the high" }]} />
        </div>
        <p className="mt-3 text-xs text-ink3">Presets follow the rules published in late 2026. Firms change them, so check yours before paying a fee.</p>
      </Panel>
      <Panel title="Pass rate by risk per trade" note="Tap a bar for details">
        <div className="flex h-52 items-end gap-2 sm:max-w-2xl sm:gap-4">{all.map(({ x, r }) => <button key={x} type="button" aria-pressed={x === risk} onClick={() => setRisk(x)} aria-label={`${x}% risk: ${r.passRate === null ? "not enough finished attempts" : `${Math.round(r.passRate * 100)}% passed`}`} className="flex h-full flex-1 flex-col justify-end text-center"><span className="num text-sm font-semibold">{r.passRate === null ? "–" : `${Math.round(r.passRate * 100)}%`}</span><i className={cn("mt-1 block rounded-t-sm", x === risk ? "bg-ink" : "bg-line2")} style={{ height: `${Math.max(1, (r.passRate ?? 0) * 78)}%` }} /><span className={cn("num border-t border-line2 pt-1 text-xs", x === risk ? "text-ink" : "text-ink3")}>{x}%</span></button>)}</div>
        <div className="mt-5 flex flex-wrap gap-x-8 gap-y-3">{([["Passed", now.passed], ["Hit the daily limit", now.daily], ["Hit the max loss", now.max], ["Still going at the end", now.unfinished]] as const).map(([k, v]) => <div key={k}><div className="num text-xl leading-tight">{fmtInt(v)}</div><div className="text-sm text-ink2">{k}</div></div>)}<div><div className="num text-xl leading-tight">{now.medianDays === null ? "–" : `${Math.round(now.medianDays)} days`}</div><div className="text-sm text-ink2">Typical time to pass</div></div></div>
        <p className="mt-4 max-w-prose text-sm text-ink2">{best && best.r.passRate! > 0 ? `${best.x}% risk per trade passed most often here. ` : "No tested risk level passed. "}Attempts overlap, since they reuse the same history, so treat the rate as a rough guide.</p>
      </Panel>
    </div>
  );
}

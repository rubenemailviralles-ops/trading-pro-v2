"use client";
import { EXIT_LABEL, SESSION_BUCKETS, SESSION_LABEL, computeMetrics, filterTrades, localClock, insights, monteCarlo, type Metrics, type SessionBucket, type Side, type Trade, type TradeFilter } from "@tp/core";
import { Download, SlidersHorizontal, X } from "lucide-react";
import { useDeferredValue, useMemo, useState } from "react";
import { cn, fmtInt, fmtNum, fmtPct, fmtPrice, fmtR, fmtSpan, fmtTime, localTz, tone, TZ_OPTIONS } from "@/lib/format";
import { START_EQUITY, usePrefs } from "@/lib/store";
import { RRuler } from "../r-ruler";
import { Button, Dialog, Info, Input, Popover, Segmented, Select, SimulatedNote } from "../ui";
import { Calendar, DOW, Distribution, Excursion, Months, Panel, Sessions, TimeHeat, Weekdays } from "./charts";
import { EquityChart, useWidth } from "./equity";

const iso = (t: number, tz: string) => localClock(tz)(t).day;
const addDays = (day: string, n: number) => new Date(Date.parse(day) + n * 86_400_000).toISOString().slice(0, 10);

/** The whole page is a function of (trades, filter), so every chart and figure changes together. */
export function Dashboard({ trades, riskPct, tfMs, simulated, onOpenTrade }: { trades: Trade[]; riskPct: number; tfMs: number; simulated?: boolean; onOpenTrade?: (id: number) => void }) {
  const { tz, setTz } = usePrefs(), [filter, setFilter] = useState<TradeFilter>({}), [sheet, setSheet] = useState(false), [box, width] = useWidth<HTMLDivElement>(), f = useDeferredValue(filter);
  const shown = useMemo(() => filterTrades(trades, f, tz), [trades, f, tz]);
  const m = useMemo(() => computeMetrics(shown, riskPct, START_EQUITY), [shown, riskPct]), all = useMemo(() => computeMetrics(trades, riskPct, START_EQUITY), [trades, riskPct]), mc = useMemo(() => monteCarlo(shown), [shown]);
  const forSessions = useAllButSessions(trades, f, tz), forCalendar = useAllButDates(trades, f, tz);
  const filtered = shown.length !== trades.length, set = (x: Partial<TradeFilter>) => setFilter((o) => ({ ...o, ...x })), end = trades.length ? iso(trades[trades.length - 1].entryTime, tz) : "", start = trades.length ? iso(trades[0].entryTime, tz) : "";
  const toggle = (s: SessionBucket) => set({ sessions: filter.sessions?.includes(s) ? filter.sessions.filter((x) => x !== s) : [...(filter.sessions ?? []), s] });
  const range = (from: string, to: string) => set(filter.from === from && filter.to === to ? { from: undefined, to: undefined } : { from, to });
  const pick = (id: number) => onOpenTrade?.(id), dirty = !!(filter.from || filter.to || filter.side || filter.sessions?.length || filter.dows?.length);
  const zones = [[localTz(), `My time (${localTz().split("/").pop()!.replace("_", " ")})`], ...TZ_OPTIONS.filter(([z]) => z !== localTz())] as [string, string][];
  if (!trades.length) return <div ref={box}><p className="p-6 text-ink2">There are no closed trades to analyse yet.</p></div>;
  const months = [...new Set(trades.map((t) => iso(t.entryTime, tz).slice(0, 7)))].reverse(), preset = !filter.from && !filter.to ? "all" : ([7, 30, 90, 180].find((d) => filter.to === end && filter.from === addDays(end, -d + 1))?.toString() ?? months.find((k) => filter.from === `${k}-01` && filter.to?.startsWith(k)) ?? "custom");
  const active = (filter.sessions?.length ? 1 : 0) + (filter.dows?.length ? 1 : 0) + (filter.side ? 1 : 0) + (preset === "custom" ? 1 : 0);
  const controls = <>
        <div className="flex items-center gap-1.5"><Input type="date" aria-label="From" className="w-36" min={start} max={filter.to ?? end} value={filter.from ?? start} onChange={(e) => set({ from: e.target.value || undefined })} /><span className="text-ink3">to</span><Input type="date" aria-label="To" className="w-36" min={filter.from ?? start} max={end} value={filter.to ?? end} onChange={(e) => set({ to: e.target.value || undefined })} /></div>
        <Popover align="start" className="w-60 p-1" trigger={<Button>{filter.sessions?.length ? (filter.sessions.length === 1 ? SESSION_LABEL[filter.sessions[0]] : `${filter.sessions.length} sessions`) : "All sessions"}</Button>}>{SESSION_BUCKETS.map((s) => <Check key={s} on={!!filter.sessions?.includes(s)} onClick={() => toggle(s)}>{SESSION_LABEL[s]}</Check>)}</Popover>
        <Popover align="start" className="w-44 p-1" trigger={<Button>{filter.dows?.length ? filter.dows.map((d) => DOW[d]).join(", ") : "All days"}</Button>}>{[1, 2, 3, 4, 5, 6, 0].map((d) => <Check key={d} on={!!filter.dows?.includes(d)} onClick={() => set({ dows: filter.dows?.includes(d) ? filter.dows.filter((x) => x !== d) : [...(filter.dows ?? []), d] })}>{DOW[d]}</Check>)}</Popover>
        <Segmented<Side | "both"> label="Direction" value={filter.side ?? "both"} onChange={(v) => set({ side: v === "both" ? undefined : v })} options={[{ value: "both", label: "Both" }, { value: "long", label: "Long" }, { value: "short", label: "Short" }]} />
  </>;
  const zone = <Select label="Time zone" className="w-52 max-lg:w-full" value={tz} onChange={setTz} options={zones.map(([value, label]) => ({ value, label }))} />;
  return (
    <div ref={box} className="pb-10">
      <div className="sticky top-0 z-30 flex flex-wrap items-center gap-2 border-b bg-panel px-3 py-2 sm:px-4" role="group" aria-label="Filters">
        <Select label="Period" className="w-40 max-sm:min-w-0 max-sm:flex-1" value={preset} onChange={(v) => { if (v === "all") set({ from: undefined, to: undefined }); else if (/^\d+$/.test(v)) set({ from: addDays(end, -Number(v) + 1), to: end }); else if (/-/.test(v)) { const [y, mo] = v.split("-").map(Number); set({ from: `${v}-01`, to: `${v}-${new Date(Date.UTC(y, mo, 0)).getUTCDate()}` }); } else set({ from: filter.from ?? start, to: filter.to ?? end }); }}
          options={[{ value: "all", label: "Whole test" }, { value: "7", label: "Last 7 days" }, { value: "30", label: "Last 30 days" }, { value: "90", label: "Last 90 days" }, { value: "180", label: "Last 180 days" }, ...months.map((k) => ({ value: k, label: new Date(`${k}-01`).toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" }) })), { value: "custom", label: "Custom range" }]} />
        <div className="contents max-lg:hidden">{controls}</div>
        <Button className="lg:hidden" onClick={() => setSheet(true)}><SlidersHorizontal className="size-4" />Filters{active > 0 && <span className="num rounded-full bg-sel px-1.5 text-xs leading-4 font-bold text-bg">{active}</span>}</Button>
        {dirty && <Button variant="ghost" size="sm" onClick={() => setFilter({})}><X className="size-3.5" />Clear</Button>}
        <span className="num ml-auto text-sm text-ink2 max-sm:hidden">{filtered ? `${fmtInt(shown.length)} of ${fmtInt(trades.length)}` : fmtInt(trades.length)} trades</span>
        <div className="max-lg:hidden">{zone}</div>
      </div>
      <Dialog open={sheet} onOpenChange={setSheet} title="Filters"><div className="flex flex-wrap items-center gap-3">{controls}<div className="w-full">{zone}</div><Button variant="primary" className="w-full" onClick={() => setSheet(false)}>Show {fmtInt(shown.length)} trades</Button></div></Dialog>
      {!shown.length ? <div className="p-6"><p className="font-medium">No trades match these filters</p><Button className="mt-3" onClick={() => setFilter({})}>Clear filters</Button></div> : (
        <div className={cn("grid gap-px bg-line transition-opacity", f !== filter && "opacity-70")}>
          <div className="grid gap-px xl:grid-cols-[minmax(0,1fr)_400px]">
            <section className="min-w-0 bg-bg p-4 sm:p-5" aria-label="Equity">
              {simulated && <SimulatedNote className="mb-4" />}
              <div className="mb-3 flex flex-wrap items-end gap-x-8 gap-y-2">
                <div><div className={cn("num text-3xl leading-none font-semibold", tone(m.totalR))}>{fmtR(m.totalR, 1)}</div><div className="mt-1 text-sm text-ink2">Total, after costs</div></div>
                <div><div className="num text-xl leading-none">{fmtPct(m.returnPct)}</div><div className="mt-1 text-sm text-ink2">Account at {riskPct}% risk, compounded</div></div>
                {filtered && <div><div className="num text-xl leading-none text-ink2">{fmtR(all.totalR, 1)}</div><div className="mt-1 text-sm text-ink3">Whole test</div></div>}
              </div>
              <EquityChart trades={shown} riskPct={riskPct} height={width < 640 ? 260 : width < 1280 ? 340 : 530} />
            </section>
            <Stats m={m} all={filtered ? all : null} tfMs={tfMs} />
          </div>
          <Findings trades={shown} />
          <div className="grid gap-px lg:grid-cols-2">
            <Panel title="Sessions" note="By entry time. Each trade counts once, so the rows add up to the total. Click one to filter."><Sessions trades={forSessions} active={filter.sessions ?? []} onToggle={toggle} /></Panel>
            <Panel title="Calendar" note="Click a day, a week total or the month name to filter to it."><Calendar trades={forCalendar} selected={filter.from && filter.from === filter.to ? filter.from : undefined} onPick={range} /></Panel>
          </div>
          <Panel title="Hour and weekday" note={`By entry time, on the ${tz === "UTC" ? "UTC" : tz.split("/").pop()!.replace("_", " ")} clock`}><TimeHeat trades={shown} /></Panel>
          <div className="grid gap-px lg:grid-cols-3">
            <Panel title="Weekdays"><Weekdays trades={shown} /></Panel>
            <Panel title="Results per trade" note="How many trades ended in each half-R step"><Distribution trades={shown} /></Panel>
            <Panel title="Profit reached and profit kept" note="On the dashed line, a trade kept everything it reached"><Excursion trades={shown} onPick={pick} /></Panel>
          </div>
          <div className="grid gap-px xl:grid-cols-[minmax(0,1fr)_400px]">
            <Panel title="Months" note="Total R. Click a month to filter."><Months trades={shown} onPick={range} /></Panel>
            <Panel title="How bad could it get?" note="The same trades drawn at random 1,000 times">
              {mc ? <dl className="space-y-1.5 text-sm">{([["Typical worst drawdown", fmtR(-mc.drawdownR.p50, 1)], ["1 run in 20 is worse than", fmtR(-mc.drawdownR.p95, 1)], ["1 run in 100 is worse than", fmtR(-mc.drawdownR.p99, 1)], ["Total R, middle 90% of runs", `${fmtR(mc.totalR.p5, 0)} to ${fmtR(mc.totalR.p95, 0)}`], ["Runs that ended in a loss", fmtPct(mc.lossChance * 100)]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4 border-b pb-1.5 last:border-0"><dt className="text-ink2">{k}</dt><dd className="num font-medium">{v}</dd></div>)}</dl> : <p className="text-sm text-ink2">Needs at least 20 trades.</p>}
            </Panel>
          </div>
          <TradeTable trades={shown} tz={tz} onOpen={onOpenTrade} />
        </div>
      )}
    </div>
  );
}
// Session and calendar views ignore their own filter, otherwise picking a row would erase the rest of the comparison.
const useAllButSessions = (t: Trade[], f: TradeFilter, tz: string) => useMemo(() => filterTrades(t, { ...f, sessions: undefined }, tz), [t, f, tz]);
const useAllButDates = (t: Trade[], f: TradeFilter, tz: string) => useMemo(() => filterTrades(t, { ...f, from: undefined, to: undefined }, tz), [t, f, tz]);
const Check = ({ on, onClick, children }: { on: boolean; onClick: () => void; children: React.ReactNode }) => <button type="button" role="checkbox" aria-checked={on} onClick={onClick} className="flex w-full items-center gap-2.5 rounded-sm px-2 py-1.5 text-left text-sm hover:bg-hover"><i className={cn("grid size-3.5 place-items-center rounded-xs border border-ink3 text-[10px] leading-none not-italic", on && "border-sel bg-sel text-bg")}>{on && "✓"}</i>{children}</button>;

function Stats({ m, all, tfMs }: { m: Metrics; all: Metrics | null; tfMs: number }) {
  const hold = (bars: number) => fmtSpan(bars * tfMs);
  const groups: [string, [string, (x: Metrics) => string, string][]][] = [
    ["Edge", [
      ["Average", (x) => fmtR(x.avgR), "Mean result per trade. This is the expectancy: what one more trade is worth on average."],
      ["Median", (x) => fmtR(x.medianR), "The middle trade. Far below the average means a few big winners carry the system."],
      ["Win rate", (x) => fmtPct(x.winRate * 100), "Share of trades that ended above zero after costs."],
      ["Profit factor", (x) => fmtNum(x.profitFactor), "R won divided by R lost. Below 1 loses money."],
      ["Average win / loss", (x) => `${fmtR(x.avgWin)} / ${fmtR(x.avgLoss)}`, "Size of a typical winner next to a typical loser."],
      ["Expectancy per week", (x) => fmtR(x.avgR * x.tradesPerWeek), "Average R multiplied by trades per week."],
    ]],
    ["Risk", [
      ["Max drawdown", (x) => `${fmtR(-x.maxDrawdownR, 1)}, ${fmtPct(x.maxDrawdownPct)}`, "Deepest fall from a peak, in R and as a share of the compounded account."],
      ["Longest drawdown", (x) => fmtSpan(x.longestDrawdownMs), "Longest wait between two equity highs."],
      ["Recovery factor", (x) => fmtNum(x.recoveryFactor), "Total R divided by the deepest drawdown."],
      ["Longest losing run", (x) => `${x.maxLossStreak} trades`, "Losses in a row."],
      ["Best / worst trade", (x) => `${fmtR(x.bestR, 1)} / ${fmtR(x.worstR, 1)}`, "Worse than −1R means a gap or slippage went through the stop."],
    ]],
    ["Quality", [
      ["SQN", (x) => fmtNum(x.sqn), "System Quality Number: average over deviation, scaled by up to 100 trades. Above 2 is decent, above 3 is strong."],
      ["Sortino ratio", (x) => fmtNum(x.sortino), "Like Sharpe, but only losing days count as risk."],
      ["Calmar ratio", (x) => fmtNum(x.calmar), "Yearly return divided by the deepest drawdown."],
      ["Sharpe ratio", (x) => fmtNum(x.sharpe), "Daily R, annualised over 252 days, counting weekdays without trades as zero."],
      ["Profit kept by winners", (x) => fmtPct(x.mfeCapture * 100, 0), "How much of their best open profit winners held on to."],
      ["Losers first went up", (x) => fmtR(x.avgMfeLosers), "Average best open profit of trades that then lost. High values suggest an earlier target or break-even."],
    ]],
    ["Activity", [
      ["Trades per week", (x) => fmtNum(x.tradesPerWeek, 1), "Average over the period."],
      ["Holding time, win / loss", (x) => `${hold(x.avgBarsWin)} / ${hold(x.avgBarsLoss)}`, "Average time in winners and losers."],
      ["Commission paid", (x) => fmtR(-x.feesR, 1), "R given up to commission. Slippage is already inside the fill prices."],
      ["Stop assumed", (x) => `${x.ambiguous} trades`, "Bars that touched both stop and target. The stop is always assumed. If this is a large share, test on a lower timeframe."],
    ]],
  ];
  return <section className="min-w-0 bg-bg p-4 text-sm sm:p-5" aria-label="Statistics">{all && <div className="mb-1 flex justify-end gap-4 text-xs text-ink3"><span className="w-24 text-right">Filtered</span><span className="w-24 text-right">Whole test</span></div>}
    <div className="md:max-xl:columns-2 md:max-xl:gap-10">{groups.map(([g, rows]) => <div key={g} className="mb-3 break-inside-avoid last:mb-0"><h2 className="mb-0.5 text-sm">{g}</h2><dl>{rows.map(([k, v, tip]) => <div key={k} className="flex items-baseline justify-between gap-3 border-t py-[3.5px] pointer-coarse:py-2"><dt className="text-ink2"><Info text={tip}><button type="button" className="cursor-help text-left decoration-ink3 decoration-dotted underline-offset-3 hover:underline">{k}</button></Info></dt><dd className="num flex gap-4 text-right font-medium"><span className={all ? "w-24" : ""}>{v(m)}</span>{all && <span className="w-24 font-normal text-ink3">{v(all)}</span>}</dd></div>)}</dl></div>)}</div>
  </section>;
}

/** Findings that clear a statistical bar, in plain words. */
function Findings({ trades }: { trades: Trade[] }) {
  const list = useMemo(() => insights(trades), [trades]);
  if (!list.length) return null;
  return <Panel title="What stands out"><ul className="grid gap-x-8 gap-y-4 md:grid-cols-2 xl:grid-cols-3">{list.map((x) => <li key={x.title} className={cn("border-l-2 pl-3", x.tone === "good" ? "border-up" : x.tone === "bad" ? "border-down" : "border-ink3")}><p className="font-medium">{x.title}</p><p className="mt-0.5 text-sm text-ink2">{x.body}</p></li>)}</ul></Panel>;
}

function TradeTable({ trades, tz, onOpen }: { trades: Trade[]; tz: string; onOpen?: (id: number) => void }) {
  const [n, setN] = useState(25), [sort, setSort] = useState<"new" | "best" | "worst">("new");
  const rows = useMemo(() => [...trades].sort((a, b) => (sort === "new" ? b.entryTime - a.entryTime : sort === "best" ? b.r - a.r : a.r - b.r)), [trades, sort]);
  const save = () => {
    const head = "id,side,entry_time_utc,exit_time_utc,entry,exit,initial_stop,target,r,mfe_r,mae_r,bars,exit_reason,session";
    const body = [...trades].map((t) => [t.id, t.side, new Date(t.entryTime).toISOString(), new Date(t.exitTime).toISOString(), t.entry, t.exit, t.initialStop, t.target ?? "", t.r.toFixed(4), t.mfeR.toFixed(4), t.maeR.toFixed(4), t.bars, t.reason, t.session].join(","));
    const a = document.createElement("a"); a.href = URL.createObjectURL(new Blob([[head, ...body].join("\n")], { type: "text/csv" })); a.download = "trades.csv"; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 1000);
  };
  return (
    <Panel title="Trades" note={onOpen && "Click a trade to watch it on the chart"} action={<div className="flex flex-wrap justify-end gap-2"><Segmented label="Sort trades" value={sort} onChange={(v) => { setSort(v); setN(25); }} options={[{ value: "new", label: "Newest" }, { value: "best", label: "Best" }, { value: "worst", label: "Worst" }]} /><Button onClick={save}><Download className="size-3.5" />CSV</Button></div>}>
      <ul className="-mx-4 divide-y border-y md:hidden">{rows.slice(0, n).map((t) => <li key={t.id}><button type="button" disabled={!onOpen} onClick={() => onOpen?.(t.id)} className="block w-full px-4 py-2.5 text-left active:bg-panel"><span className="flex items-baseline justify-between"><span className="text-sm"><b className="font-medium">{t.side === "long" ? "Long" : "Short"}</b> <span className="num text-ink2">{fmtTime(t.entryTime, tz, "short")}, {EXIT_LABEL[t.reason].toLowerCase()}</span></span><b className={cn("num", tone(t.r))}>{fmtR(t.r)}</b></span><RRuler className="mt-1.5" r={t.r} mfe={t.mfeR} mae={t.maeR} height={10} /></button></li>)}</ul>
      <div className="overflow-x-auto max-md:hidden"><table className="num w-full min-w-[820px] text-sm"><thead><tr className="text-left text-ink3 [&>th]:pb-1.5 [&>th]:font-normal"><th>Entered</th><th>Side</th><th className="text-right">Entry</th><th className="text-right">Exit</th><th className="pl-6">Closed by</th><th>Session</th><th className="text-right">Held</th><th className="text-right">Peak</th><th className="text-right">Worst</th><th className="text-right">Result</th></tr></thead>
        <tbody>{rows.slice(0, n).map((t) => <tr key={t.id} className={cn("relative border-t [&>td]:py-1", onOpen && "hover:bg-panel")}><td>{onOpen ? <button type="button" className="after:absolute after:inset-0" onClick={() => onOpen(t.id)}>{fmtTime(t.entryTime, tz)}</button> : fmtTime(t.entryTime, tz)}</td><td>{t.side === "long" ? "Long" : "Short"}</td><td className="text-right">{fmtPrice(t.entry)}</td><td className="text-right">{fmtPrice(t.exit)}</td><td className="pl-6 text-ink2">{EXIT_LABEL[t.reason]}</td><td className="text-ink2">{SESSION_LABEL[t.session]}</td><td className="text-right text-ink2">{t.bars}</td><td className="text-right">{fmtR(t.mfeR)}</td><td className="text-right">{fmtR(t.maeR)}</td><td className={cn("text-right font-semibold", tone(t.r))}>{fmtR(t.r)}</td></tr>)}</tbody></table></div>
      {rows.length > n && <Button className="mt-3" onClick={() => setN(n + 100)}>Show {fmtInt(Math.min(100, rows.length - n))} more</Button>}
    </Panel>
  );
}

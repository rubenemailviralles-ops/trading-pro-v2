"use client";
import { SESSION_LABEL, byDay, byHour, byMonth, bySession, byWeekday, heatmap, histogram, type Bucket, type SessionBucket, type Trade } from "@tp/core";
import { ChevronLeft, ChevronRight } from "lucide-react";
import { useMemo, useState } from "react";
import { cn, fmtNum, fmtPct, fmtR, fmtTime, tone } from "@/lib/format";
import { usePrefs } from "@/lib/store";
import { Button, Info, Segmented, Tip } from "../ui";
import { niceTicks, useWidth } from "./equity";

export const DOW = ["Sun", "Mon", "Tue", "Wed", "Thu", "Fri", "Sat"];
const plural = (n: number) => `${n} ${n === 1 ? "trade" : "trades"}`;
/** Diverging fill: neutral at zero, stronger with size. Text on top always carries the sign. */
function heat(v: number, max: number): string { const k = Math.min(1, Math.abs(v) / (max || 1)); return Math.abs(v) < 1e-9 ? "var(--color-raised)" : `color-mix(in oklab, var(--color-${v > 0 ? "up" : "down"}) ${Math.round(12 + k * 58)}%, var(--color-raised))`; }
const Bubble = ({ title, b }: { title: string; b: Bucket }) => <div className="num"><div className="font-semibold">{fmtR(b.totalR)}</div><div>{title}</div><div className="text-ink2">{plural(b.trades)}, {fmtPct(b.winRate * 100, 0)} won, average {fmtR(b.avgR)}</div></div>;

export function Panel({ title, note, action, children, className }: { title: string; note?: string; action?: React.ReactNode; children: React.ReactNode; className?: string }) {
  return <section className={cn("min-w-0 bg-bg p-4 sm:p-5", className)}><div className="mb-3 flex min-h-7 items-start justify-between gap-3"><div><h2 className="text-base">{title}</h2>{note && <p className="text-xs text-ink3">{note}</p>}</div>{action}</div>{children}</section>;
}

export function Sessions({ trades, active, onToggle }: { trades: Trade[]; active: SessionBucket[]; onToggle: (s: SessionBucket) => void }) {
  const rows = useMemo(() => bySession(trades), [trades]), max = Math.max(0.01, ...rows.map((r) => Math.abs(r.totalR))), best = rows.filter((r) => r.trades >= 10).sort((a, b) => b.avgR - a.avgR)[0];
  return (
    <div className="overflow-x-auto">
      <table className="w-full text-sm">
        <thead><tr className="text-left text-ink3 [&>th]:pb-2 [&>th]:font-normal"><th>Session</th><th className="w-[24%] max-sm:hidden sm:w-[30%]"><span className="sr-only">Total as a bar</span></th><th className="text-right">Total</th><th className="text-right">Average</th><th className="text-right">Won</th><th className="text-right max-sm:hidden">Profit factor</th><th className="text-right">Trades</th></tr></thead>
        <tbody>{rows.map((r) => {
          const s = r.key as SessionBucket, on = active.includes(s);
          return (
            <tr key={s} className={cn("border-t [&>td]:py-1.5", on && "bg-raised", "pointer-coarse:[&>td]:py-2.5", !r.trades && "opacity-45")}>
              <td className="pr-3"><button type="button" disabled={!r.trades && !on} aria-pressed={on} onClick={() => onToggle(s)} className="rounded-sm text-left hover:underline disabled:no-underline">{SESSION_LABEL[s]}</button>{best?.key === s && best.avgR > 0 && <span className="ml-2 text-xs text-ink2">best average</span>}</td>
              <td className="max-sm:hidden"><div className="relative h-3"><i className="absolute inset-y-0 left-1/2 w-px bg-line2" /><i className={cn("absolute inset-y-0", r.totalR >= 0 ? "left-1/2 rounded-r-xs bg-up" : "right-1/2 rounded-l-xs bg-down")} style={{ width: `${(Math.abs(r.totalR) / max) * 50}%` }} /></div></td>
              <td className={cn("num text-right font-semibold", tone(r.totalR))}>{r.trades ? fmtR(r.totalR, 1) : "–"}</td><td className="num text-right">{r.trades ? fmtR(r.avgR) : "–"}</td><td className="num text-right">{r.trades ? fmtPct(r.winRate * 100, 0) : "–"}</td><td className="num text-right max-sm:hidden">{r.trades ? fmtNum(r.profitFactor) : "–"}</td><td className="num text-right">{r.trades}</td>
            </tr>
          );
        })}</tbody>
      </table>
    </div>
  );
}

export function Calendar({ trades, selected, onPick }: { trades: Trade[]; selected?: string; onPick: (from: string, to: string) => void }) {
  const tz = usePrefs((s) => s.tz), days = useMemo(() => byDay(trades, tz), [trades, tz]);
  const months = useMemo(() => [...new Set([...days.keys()].map((d) => d.slice(0, 7)))].sort(), [days]);
  const [want, setWant] = useState<string | null>(null), month = want && want >= months[0] && want <= months[months.length - 1] ? want : months[months.length - 1];
  if (!month) return <p className="text-sm text-ink2">No trades to place on a calendar.</p>;
  const [y, m] = month.split("-").map(Number), first = new Date(Date.UTC(y, m - 1, 1)), count = new Date(Date.UTC(y, m, 0)).getUTCDate(), lead = (first.getUTCDay() + 6) % 7;
  const shift = (d: number) => setWant(new Date(Date.UTC(y, m - 1 + d, 1)).toISOString().slice(0, 7));
  const max = Math.max(0.5, ...[...days.values()].map((b) => Math.abs(b.totalR))) * 0.7, total = Array.from({ length: count }, (_, i) => days.get(`${month}-${String(i + 1).padStart(2, "0")}`)).reduce((a, b) => a + (b?.totalR ?? 0), 0);
  const weeks = Array.from({ length: Math.ceil((lead + count) / 7) }, (_, w) => Array.from({ length: 7 }, (_, d) => { const n = w * 7 + d - lead + 1; return n >= 1 && n <= count ? `${month}-${String(n).padStart(2, "0")}` : null; }));
  return (
    <div>
      <div className="mb-2 flex items-center gap-2">
        <Button size="icon" variant="ghost" aria-label="Previous month" disabled={month <= months[0]} onClick={() => shift(-1)}><ChevronLeft className="size-4" /></Button>
        <button type="button" className="min-w-36 text-center font-medium hover:underline" onClick={() => onPick(`${month}-01`, `${month}-${count}`)}>{first.toLocaleDateString("en-GB", { month: "long", year: "numeric", timeZone: "UTC" })}</button>
        <Button size="icon" variant="ghost" aria-label="Next month" disabled={month >= months[months.length - 1]} onClick={() => shift(1)}><ChevronRight className="size-4" /></Button>
        <span className={cn("num ml-auto font-semibold", tone(total))}>{fmtR(total, 1)}</span>
      </div>
      <div className="grid grid-cols-7 gap-[2px] text-sm sm:grid-cols-8">
        {[1, 2, 3, 4, 5, 6, 0].map((d) => <div key={d} className="pb-1 text-center text-xs text-ink3">{DOW[d]}</div>)}<div className="hidden pb-1 text-right text-xs text-ink3 sm:block">Week</div>
        {weeks.map((wk, wi) => {
          const ds = wk.filter((d): d is string => !!d), sum = ds.reduce((a, d) => a + (days.get(d)?.totalR ?? 0), 0), any = ds.some((d) => days.has(d));
          return [...wk.map((d, i) => {
            const b = d ? days.get(d) : undefined;
            if (!d) return <div key={`${wi}-${i}`} />;
            const cell = <button key={d} type="button" disabled={!b} onClick={() => onPick(d, d)} aria-label={b ? `${d}: ${fmtR(b.totalR)}, ${plural(b.trades)}` : `${d}: no trades`} aria-pressed={selected === d} className={cn("num h-12 overflow-hidden rounded-xs px-1 py-1 text-left leading-tight sm:px-1.5", b ? "hover:outline hover:outline-ink2" : "bg-panel text-ink3", selected === d && "outline-2 outline-ink")} style={b && { background: heat(b.totalR, max) }}><span className="text-xs text-ink2">{Number(d.slice(8))}</span>{b && <span className="block truncate font-semibold">{fmtR(b.totalR, 1).replace("R", "")}</span>}</button>;
            return b ? <Tip key={d} text={<Bubble title={fmtTime(Date.parse(d), "UTC", "date")} b={b} />}>{cell}</Tip> : cell;
          }), <button key={`w${wi}`} type="button" disabled={!any} onClick={() => onPick(ds[0], ds[ds.length - 1])} className={cn("num hidden self-center text-right hover:underline disabled:no-underline sm:block", any ? tone(sum) : "text-ink3")}>{any ? fmtR(sum, 1) : "–"}</button>];
        })}
      </div>
    </div>
  );
}

export function TimeHeat({ trades }: { trades: Trade[] }) {
  const tz = usePrefs((s) => s.tz), [mode, setMode] = useState<"totalR" | "avgR">("totalR");
  const map = useMemo(() => heatmap(trades, tz), [trades, tz]), hours = useMemo(() => byHour(trades, tz), [trades, tz]), dows = useMemo(() => byWeekday(trades, tz), [trades, tz]);
  const vals = [...map.values()].map((b) => Math.abs(b[mode])).sort((a, b) => a - b), max = vals[Math.floor(vals.length * 0.92)] || 1, days = dows.filter((d) => d.trades || (d.key !== "0" && d.key !== "6"));
  return (
    <div>
      <div className="mb-3"><Segmented label="Heatmap value" value={mode} onChange={setMode} options={[{ value: "totalR", label: "Total R" }, { value: "avgR", label: "Average R" }]} /></div>
      <div className="num grid gap-[2px] text-xs md:hidden" style={{ gridTemplateColumns: `2.2rem repeat(${days.length}, minmax(0, 1fr))` }}>
        <div />{days.map((d) => <div key={d.key} className="pb-1 text-center"><span className="text-ink2">{DOW[+d.key]}</span><span className={cn("block", d.trades ? tone(d[mode]) : "text-ink3")}>{d.trades ? fmtR(d[mode], mode === "totalR" ? 0 : 1) : "–"}</span></div>)}
        {hours.filter((h) => h.trades).map((h) => [<div key={h.key} className="flex items-center text-ink3">{h.key.padStart(2, "0")}:00</div>, ...days.map((d) => { const b = map.get(`${d.key}-${h.key}`), v = b?.[mode] ?? 0; const cell = <button key={d.key} type="button" disabled={!b} className="h-8 rounded-xs" style={{ background: b ? heat(v, max) : "var(--color-panel)" }}>{b ? fmtR(v, 1).replace("R", "") : ""}</button>; return b ? <Info key={d.key} text={<Bubble title={`${DOW[+d.key]} ${h.key.padStart(2, "0")}:00`} b={b} />}>{cell}</Info> : cell; })])}
      </div>
      <div className="overflow-x-auto max-md:hidden"><div className="grid min-w-[640px] grid-cols-[2.4rem_repeat(24,minmax(0,1fr))_3.4rem] gap-[2px] text-xs">
        <div />{hours.map((h) => <Column key={h.key} b={h} mode={mode} max={Math.max(0.01, ...hours.map((x) => Math.abs(x[mode])))} />)}<div />
        {days.map((d) => [
          <div key={d.key} className="flex items-center text-ink2">{DOW[+d.key]}</div>,
          ...hours.map((h) => { const b = map.get(`${d.key}-${h.key}`); const cell = <div key={h.key} className="h-7 rounded-xs" style={{ background: b ? heat(b[mode], max) : "var(--color-panel)" }} tabIndex={b ? 0 : undefined} role={b ? "img" : undefined} aria-label={b ? `${DOW[+d.key]} ${h.key}:00, ${fmtR(b[mode])}, ${plural(b.trades)}` : undefined} />; return b ? <Info key={h.key} text={<Bubble title={`${DOW[+d.key]} ${h.key.padStart(2, "0")}:00 to ${h.key.padStart(2, "0")}:59`} b={b} />}>{cell}</Info> : cell; }),
          <div key={`${d.key}t`} className={cn("num flex items-center justify-end", d.trades ? tone(d[mode]) : "text-ink3")}>{d.trades ? fmtR(d[mode], mode === "totalR" ? 1 : 2) : "–"}</div>,
        ])}
        <div />{hours.map((h) => <div key={h.key} className="num text-center text-ink3">{+h.key % 2 === 0 ? h.key.padStart(2, "0") : ""}</div>)}<div />
      </div></div>
    </div>
  );
}
function Column({ b, mode, max }: { b: Bucket; mode: "totalR" | "avgR"; max: number }) {
  const v = b.trades ? b[mode] : 0;
  const el = <div className="relative h-16" tabIndex={b.trades ? 0 : undefined} role={b.trades ? "img" : undefined} aria-label={b.trades ? `${b.key}:00, ${fmtR(v)}` : undefined}><i className="absolute inset-x-0 top-1/2 h-px bg-line2" />{b.trades > 0 && <i className={cn("absolute inset-x-[15%]", v >= 0 ? "bottom-1/2 rounded-t-xs bg-up" : "top-1/2 rounded-b-xs bg-down")} style={{ height: `${(Math.abs(v) / max) * 48}%` }} />}</div>;
  return b.trades ? <Info text={<Bubble title={`${b.key.padStart(2, "0")}:00, all days`} b={b} />}>{el}</Info> : el;
}

export function Weekdays({ trades }: { trades: Trade[] }) {
  const tz = usePrefs((s) => s.tz), rows = useMemo(() => byWeekday(trades, tz).filter((d) => d.trades), [trades, tz]), max = Math.max(0.01, ...rows.map((r) => Math.abs(r.totalR)));
  return <table className="w-full text-sm"><tbody>{rows.map((r) => <tr key={r.key} className="border-t first:border-0 [&>td]:py-1.5"><td className="w-12">{DOW[+r.key]}</td><td><div className="relative h-3"><i className="absolute inset-y-0 left-1/2 w-px bg-line2" /><i className={cn("absolute inset-y-0", r.totalR >= 0 ? "left-1/2 rounded-r-xs bg-up" : "right-1/2 rounded-l-xs bg-down")} style={{ width: `${(Math.abs(r.totalR) / max) * 50}%` }} /></div></td><td className={cn("num w-20 text-right font-semibold", tone(r.totalR))}>{fmtR(r.totalR, 1)}</td><td className="num w-16 text-right text-ink2">{fmtPct(r.winRate * 100, 0)} won</td><td className="num w-20 text-right text-ink2">{plural(r.trades)}</td></tr>)}</tbody></table>;
}

export function Distribution({ trades }: { trades: Trade[] }) {
  const [ref, w] = useWidth<HTMLDivElement>(), bins = useMemo(() => histogram(trades), [trades]), H = 190, max = Math.max(1, ...bins.map((b) => b.count)), bw = w / bins.length;
  return <div ref={ref}><div className="flex items-end gap-[2px]" style={{ height: H }}>
    {bins.map((b, i) => { const lbl = i === 0 ? `${fmtR(b.from + 0.5, 1)} or worse` : i === bins.length - 1 ? `${fmtR(b.from, 1)} or better` : `${fmtR(b.from, 1)} to ${fmtR(b.from + 0.5, 1)}`;
      return <Info key={b.from} text={<><b className="num">{plural(b.count)}</b><br />{lbl}</>}><div tabIndex={b.count ? 0 : undefined} role="img" aria-label={`${lbl}: ${b.count}`} className="flex h-full flex-1 items-end"><div className={cn("w-full rounded-t-sm", b.from >= 0 ? "bg-up" : "bg-down")} style={{ height: b.count ? Math.max(2, (b.count / max) * H) : 0 }} /></div></Info>; })}
  </div><svg width={w} height="18" className="border-t border-line2" aria-hidden>{bins.map((b, i) => (Number.isInteger(b.from) ? <text key={b.from} x={i * bw} y="13" textAnchor={i ? "middle" : "start"} className="num fill-ink3 text-xs">{fmtR(b.from, 0)}</text> : null))}</svg></div>;
}

/** Each dot is a trade: how far it went for you against what you kept. Dots far below the diagonal gave profit back. */
export function Excursion({ trades, onPick }: { trades: Trade[]; onPick: (id: number) => void }) {
  const [ref, w] = useWidth<HTMLDivElement>(), [hit, setHit] = useState<Trade | null>(null), H = 208, L = 34, B = 34;
  const shown = trades.length > 1500 ? trades.slice(-1500) : trades, mx = Math.max(2, ...[...shown].map((t) => t.mfeR).sort((a, b) => a - b).slice(0, Math.ceil(shown.length * 0.99)));
  const x = (v: number) => L + (Math.min(v, mx) / mx) * (w - L - 8), y = (v: number) => 6 + ((mx - Math.min(mx, Math.max(-2, v))) / (mx + 2)) * (H - B - 6);
  return <div ref={ref} className="relative"><svg width={w} height={H} className="block" role="img" aria-label="Peak open profit against final result for each trade" onPointerLeave={() => setHit(null)} onClick={() => hit && onPick(hit.id)}
    onPointerMove={(e) => { const r = e.currentTarget.getBoundingClientRect(), px = e.clientX - r.left, py = e.clientY - r.top; let best: Trade | null = null, d = 24 * 24; for (const t of shown) { const k = (x(t.mfeR) - px) ** 2 + (y(t.r) - py) ** 2; if (k < d) { d = k; best = t; } } setHit(best); }}>
    {niceTicks(-2, mx, 5).map((v) => <g key={v}><line x1={L} x2={w} y1={y(v)} y2={y(v)} stroke={v === 0 ? "var(--color-line2)" : "var(--color-line)"} /><text x={L - 5} y={y(v) + 4} textAnchor="end" className="num fill-ink3 text-xs">{fmtR(v, 0)}</text></g>)}
    {niceTicks(0, mx, 6).map((v) => <text key={v} x={x(v)} y={H - 18} textAnchor="middle" className="num fill-ink3 text-xs">{fmtR(v, 0)}</text>)}<text x={(w + L) / 2} y={H - 3} textAnchor="middle" className="fill-ink2 text-xs">Best open profit</text>
    <line x1={x(0)} y1={y(0)} x2={x(mx)} y2={y(mx)} stroke="var(--color-ink3)" strokeDasharray="4 4" />
    {shown.map((t) => <circle key={t.id} cx={x(t.mfeR)} cy={y(t.r)} r="3.5" fill={t.r > 0 ? "var(--color-up)" : "var(--color-down)"} opacity={shown.length > 400 ? 0.4 : 0.65} />)}
    {hit && <circle cx={x(hit.mfeR)} cy={y(hit.r)} r="6" fill="none" stroke="var(--color-ink)" strokeWidth="2" className="cursor-pointer" />}
  </svg>{hit && <div className="num pointer-events-none absolute z-10 rounded-sm border border-line2 bg-raised px-2.5 py-1.5 text-xs" style={{ top: Math.max(0, y(hit.r) - 54), ...(x(hit.mfeR) > w / 2 ? { right: w - x(hit.mfeR) + 12 } : { left: x(hit.mfeR) + 12 }) }}><b>{fmtR(hit.r)}</b> kept of {fmtR(hit.mfeR)}<div className="text-ink3">Click to replay</div></div>}</div>;
}

export function Months({ trades, onPick }: { trades: Trade[]; onPick: (from: string, to: string) => void }) {
  const tz = usePrefs((s) => s.tz), by = useMemo(() => new Map(byMonth(trades, tz).map((b) => [b.key, b])), [trades, tz]), years = [...new Set([...by.keys()].map((k) => k.slice(0, 4)))], max = Math.max(1, ...[...by.values()].map((b) => Math.abs(b.totalR)));
  return <div className="overflow-x-auto"><table className="w-full min-w-[640px] table-fixed border-separate border-spacing-[2px] text-center text-sm"><thead><tr className="text-xs text-ink3"><th className="w-12" />{Array.from({ length: 12 }, (_, i) => <th key={i} className="font-normal">{new Date(Date.UTC(2024, i)).toLocaleString("en", { month: "short", timeZone: "UTC" })}</th>)}<th className="font-normal">Year</th></tr></thead>
    <tbody>{years.map((y) => <tr key={y}><th className="num text-left font-normal text-ink2">{y}</th>{Array.from({ length: 12 }, (_, i) => { const k = `${y}-${String(i + 1).padStart(2, "0")}`, b = by.get(k); return <td key={k} className="num h-9 rounded-xs p-0" style={{ background: b ? heat(b.totalR, max) : "var(--color-panel)" }}>{b && <Tip text={<Bubble title={k} b={b} />}><button type="button" className="size-full" onClick={() => onPick(`${k}-01`, `${k}-${new Date(Date.UTC(+y, i + 1, 0)).getUTCDate()}`)}>{fmtR(b.totalR, 1).replace("R", "")}</button></Tip>}</td>; })}
      <td className={cn("num text-right font-semibold", tone([...by].filter(([k]) => k.startsWith(y)).reduce((a, [, b]) => a + b.totalR, 0)))}>{fmtR([...by].filter(([k]) => k.startsWith(y)).reduce((a, [, b]) => a + b.totalR, 0), 1)}</td></tr>)}</tbody></table></div>;
}

"use client";
import { useQueryClient } from "@tanstack/react-query";
import { EXIT_LABEL } from "@tp/core";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { api, type Expected, type LiveTrade } from "@/lib/api";
import { cn, fmtNum, fmtPct, fmtR, fmtTime, tone } from "@/lib/format";
import { usePrefs } from "@/lib/store";
import { RRuler } from "./r-ruler";
import { Button, Dialog, Field, Input } from "./ui";

/** Is live behaving the way the backtest said it would? */
export function Tracking({ trades, expected }: { trades: LiveTrade[]; expected: Expected | null }) {
  if (!expected || !expected.trades) return null;
  const n = trades.length, total = trades.reduce((a, t) => a + t.r, 0);
  if (n < 5) return <p className="border-b px-4 py-3 text-sm text-ink2">The comparison with the backtest starts after 5 closed trades. {n ? `${5 - n} to go.` : ""}</p>;
  const mid = expected.avgR * n, half = 2 * expected.stdR * Math.sqrt(n), lo = mid - half, hi = mid + half, state = total < lo ? "below" : total > hi ? "above" : "inside", a = Math.min(lo, total) - half * 0.2, b = Math.max(hi, total) + half * 0.2, x = (v: number) => `${((v - a) / (b - a)) * 100}%`;
  return (
    <div className="border-b px-4 py-4">
      <p className="font-medium">{state === "inside" ? "In line with the backtest" : state === "below" ? "Worse than the backtest predicts" : "Better than the backtest predicts"}</p>
      <p className="max-w-prose text-sm text-ink2">After {n} trades the backtest points to somewhere between {fmtR(lo, 1)} and {fmtR(hi, 1)}, 19 times in 20. Live stands at {fmtR(total, 1)}, winning {fmtPct((trades.filter((t) => t.r > 0).length / n) * 100, 0)} against {fmtPct(expected.winRate * 100, 0)}.{state === "below" && " Pause it and find out why before risking more."}</p>
      <div className="relative mt-3 h-5 max-w-xl" role="img" aria-label={`Live ${fmtR(total)}, expected ${fmtR(lo)} to ${fmtR(hi)}`}><i className="absolute inset-x-0 top-1/2 h-px bg-line2" /><i className="absolute inset-y-1 bg-sel/25" style={{ left: x(lo), width: `${((hi - lo) / (b - a)) * 100}%` }} /><i className="absolute inset-y-1 w-0.5 bg-sel" style={{ left: x(mid) }} /><i className={cn("absolute inset-y-0 w-1 -translate-x-1/2", state === "below" ? "bg-down" : "bg-ink")} style={{ left: x(total) }} /></div>
    </div>
  );
}

export function Journal({ id, trades }: { id: string; trades: LiveTrade[] }) {
  const tz = usePrefs((s) => s.tz), [edit, setEdit] = useState<LiveTrade | null>(null), [tag, setTag] = useState<string | null>(null);
  const tags = useMemo(() => { const m = new Map<string, { n: number; r: number; w: number }>(); for (const t of trades) for (const g of t.tags ?? []) { const x = m.get(g) ?? { n: 0, r: 0, w: 0 }; x.n++; x.r += t.r; if (t.r > 0) x.w++; m.set(g, x); } return [...m].sort((a, b) => b[1].n - a[1].n); }, [trades]);
  if (!trades.length) return <p className="p-5 text-ink2">Closed trades appear here, ready for a note and tags. Tags add up, so you can see which kinds of trade pay.</p>;
  const shown = [...trades].reverse().filter((t) => !tag || t.tags?.includes(tag));
  return (
    <div>
      {tags.length > 0 && <div className="no-bar flex gap-2 overflow-x-auto border-b px-4 py-3">{tags.map(([g, x]) => <button key={g} type="button" aria-pressed={tag === g} onClick={() => setTag(tag === g ? null : g)} className={cn("num shrink-0 rounded-sm border border-line2 px-3 py-1.5 text-left text-sm", tag === g && "border-ink bg-raised")}><b>{g}</b><span className="block text-xs text-ink2"><span className={tone(x.r)}>{fmtR(x.r, 1)}</span>, {x.n} {x.n === 1 ? "trade" : "trades"}, {fmtNum((x.w / x.n) * 100, 0)}% won</span></button>)}</div>}
      <ul className="divide-y">{shown.map((t) => <li key={t.id}><button type="button" onClick={() => setEdit(t)} className="block w-full px-4 py-3 text-left hover:bg-panel active:bg-panel"><span className="flex items-baseline justify-between gap-3"><span><b className="font-medium">{t.side === "long" ? "Long" : "Short"}</b> <span className="num text-sm text-ink2">{fmtTime(t.entryTime, tz)}</span></span><b className={cn("num", tone(t.r))}>{fmtR(t.r)}</b></span><RRuler className="my-1 max-w-md" r={t.r} mfe={t.mfeR} mae={t.maeR} height={10} /><span className="block text-sm text-ink2">{EXIT_LABEL[t.reason]}{t.tags?.map((g) => <span key={g} className="ml-2 rounded-xs bg-raised px-1.5 py-0.5 text-xs text-ink">{g}</span>)}</span>{t.note ? <span className="mt-1 block text-sm whitespace-pre-wrap">{t.note}</span> : <span className="mt-1 block text-sm text-sel">Add a note</span>}</button></li>)}</ul>
      {edit && <EditNote key={edit.id} id={id} t={edit} known={tags.map(([g]) => g)} onClose={() => setEdit(null)} />}
    </div>
  );
}
function EditNote({ id, t, known, onClose }: { id: string; t: LiveTrade; known: string[]; onClose: () => void }) {
  const qc = useQueryClient(), [note, setNote] = useState(t.note ?? ""), [text, setText] = useState((t.tags ?? []).join(", ")), [busy, setBusy] = useState(false), list = [...new Set(text.split(",").map((x) => x.trim().slice(0, 30)).filter(Boolean))].slice(0, 10);
  const toggle = (g: string) => setText((list.includes(g) ? list.filter((x) => x !== g) : [...list, g]).join(", "));
  return <Dialog open onOpenChange={(o) => !o && onClose()} title={`${t.side === "long" ? "Long" : "Short"}, ${fmtR(t.r)}`}><form className="space-y-4" onSubmit={async (e) => { e.preventDefault(); setBusy(true); try { await api.annotate(id, t.id, note.trim(), list); await qc.invalidateQueries({ queryKey: ["deployment", id] }); onClose(); } catch (x) { toast.error((x as Error).message); setBusy(false); } }}>
    <Field label="Note"><textarea rows={4} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="What was the market doing? Did the rules behave as you expected?" className="w-full rounded-sm border border-line2 bg-bg px-3 py-2 placeholder:text-ink3" /></Field>
    <Field label="Tags, separated by commas"><Input value={text} onChange={(e) => setText(e.target.value)} placeholder="news, late entry" /></Field>
    <div className="flex flex-wrap gap-1.5">{[...new Set([...known, "news", "choppy", "trend day", "bad fill"])].map((g) => <button key={g} type="button" aria-pressed={list.includes(g)} onClick={() => toggle(g)} className={cn("rounded-sm border border-line2 px-2.5 py-1 text-sm text-ink2 pointer-coarse:py-2", list.includes(g) && "border-ink bg-raised text-ink")}>{g}</button>)}</div>
    <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={busy}>Save note</Button></div></form></Dialog>;
}

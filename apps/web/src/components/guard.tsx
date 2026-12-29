"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { CHALLENGES } from "@tp/core";
import { useState } from "react";
import { toast } from "sonner";
import { api, type GuardConfig, type GuardInput, type GuardView } from "@/lib/api";
import { cn, fmtMoney } from "@/lib/format";
import { Button, Dialog, Field, Input, Notice, Select } from "./ui";

export interface GuardDraft { preset: string; size: string; daily: string; max: string; drawdown: "static" | "trailing"; tz: string; stopAt: string; dayStart: string }
const ZONES = [["Europe/Prague", "Prague (FTMO)"], ["Europe/Athens", "Athens (many brokers' server time)"], ["UTC", "UTC"], ["Europe/London", "London"], ["America/New_York", "New York"], ["America/Chicago", "Chicago"]] as const;
const text = (r: { dailyLossPct: number; maxLossPct: number; drawdown: "static" | "trailing" }) => ({ daily: String(r.dailyLossPct), max: String(r.maxLossPct), drawdown: r.drawdown });
export const newDraft = (size = ""): GuardDraft => ({ preset: "twoStep", size, ...text(CHALLENGES.twoStep.rules), tz: "Europe/Prague", stopAt: "80", dayStart: "" });
export const draftOf = (c: GuardConfig): GuardDraft => ({ preset: "custom", size: String(c.size), daily: String(c.dailyPct), max: String(c.maxPct), drawdown: c.drawdown, tz: c.tz, stopAt: String(Math.round(c.stopAt * 100)), dayStart: "" });
/** null while something is missing or impossible. */
export function readDraft(d: GuardDraft, label: string): GuardInput | null {
  const size = Number(d.size), dailyPct = Number(d.daily), maxPct = Number(d.max), stopAt = Number(d.stopAt) / 100, dayStart = d.dayStart.trim() ? Number(d.dayStart) : undefined;
  if (!(size > 0 && dailyPct > 0 && dailyPct <= 100 && maxPct > 0 && maxPct <= 100 && stopAt >= 0.1 && stopAt <= 0.95) || (dayStart !== undefined && !(dayStart > 0))) return null;
  return { label, config: { size, dailyPct, maxPct, drawdown: d.drawdown, tz: d.tz, stopAt }, dayStart };
}

export function GuardFields({ draft: d, onChange, running }: { draft: GuardDraft; onChange: (d: GuardDraft) => void; running?: boolean }) {
  const set = (x: Partial<GuardDraft>) => onChange({ ...d, ...x }), own = (x: Partial<GuardDraft>) => set({ ...x, preset: "custom" }), size = Number(d.size), stop = Number(d.stopAt) / 100, at = (pct: string) => (size > 0 && Number(pct) > 0 && stop > 0 ? `Stops after losing ${fmtMoney((size * Number(pct) * stop) / 100)}` : "Of the starting size");
  const zones = ZONES.some(([z]) => z === d.tz) ? ZONES : [...ZONES, [d.tz, d.tz] as const];
  return (
    <div className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <Field label="Rules"><Select label="Challenge" className="w-full" value={d.preset} onChange={(v) => set(CHALLENGES[v] ? { preset: v, ...text(CHALLENGES[v].rules), tz: "Europe/Prague" } : { preset: v })} options={[...Object.entries(CHALLENGES).map(([value, c]) => ({ value, label: c.label })), { value: "custom", label: "My own numbers" }]} /></Field>
        <Field label="Challenge account size" hint="What it started with, in the account's currency"><Input inputMode="decimal" value={d.size} onChange={(e) => set({ size: e.target.value })} placeholder="100000" /></Field>
        <Field label="Daily loss limit, %" hint={at(d.daily)}><Input inputMode="decimal" value={d.daily} onChange={(e) => own({ daily: e.target.value })} /></Field>
        <Field label="Total loss limit, %" hint={at(d.max)}><Input inputMode="decimal" value={d.max} onChange={(e) => own({ max: e.target.value })} /></Field>
        <Field label="Total loss is measured from"><Select label="Total loss is measured from" className="w-full" value={d.drawdown} onChange={(v) => own({ drawdown: v })} options={[{ value: "static", label: "The starting size" }, { value: "trailing", label: "The best day start so far" }]} /></Field>
        <Field label="The firm's day starts at midnight in"><Select label="The firm's day starts at midnight in" className="w-full" value={d.tz} onChange={(v) => set({ tz: v })} options={zones.map(([value, label]) => ({ value, label }))} /></Field>
        <Field label="Stop at, % of each limit" hint="Between 10 and 95. Lower leaves more room for gaps"><Input inputMode="decimal" value={d.stopAt} onChange={(e) => set({ stopAt: e.target.value })} /></Field>
        {!running && <Field label="Account value at the start of today" hint="Only if you already traded today"><Input inputMode="decimal" value={d.dayStart} onChange={(e) => set({ dayStart: e.target.value })} placeholder="Same as now" /></Field>}
      </div>
      <p className="max-w-prose text-sm text-ink2">Check these against your firm&apos;s current rules, and ask the firm whether it allows automated trading. The guard closes trades at market price, so a sudden gap can still go past a limit. It only closes trades opened by this app.</p>
    </div>
  );
}

function Meter({ label, used, limit, stop, note }: { label: string; used: number; limit: number; stop: number; note: string }) {
  const share = Math.max(0, Math.min(1, used / limit)), mark = Math.max(0, Math.min(1, stop / limit)), near = used >= stop * 0.75;
  return (
    <div>
      <div className="flex justify-between gap-3 text-sm"><span>{label}</span><span className="num text-ink2"><b className={cn("text-ink", near && "text-down")}>{fmtMoney(Math.max(0, used))}</b> lost of {fmtMoney(limit)}</span></div>
      <div className="relative mt-1.5 h-2 rounded-xs bg-line2" role="meter" aria-label={label} aria-valuemin={0} aria-valuemax={Math.round(limit)} aria-valuenow={Math.round(Math.max(0, used))}><i className={cn("absolute inset-y-0 left-0 rounded-xs", near ? "bg-down" : "bg-ink2")} style={{ width: `${share * 100}%` }} /><i className="absolute -inset-y-1 w-0.5 bg-ink" style={{ left: `calc(${mark * 100}% - 1px)` }} /></div>
      <p className="mt-1.5 text-xs text-ink3">{note}</p>
    </div>
  );
}
/** One guard on the Live page: how much of each limit is used, and what it is doing. */
export function GuardPanel({ g }: { g: GuardView }) {
  const qc = useQueryClient(), [open, setOpen] = useState<"edit" | "reset" | "remove" | null>(null), [draft, setDraft] = useState(() => draftOf(g.config)), [busy, setBusy] = useState(false), s = g.state, ready = readDraft(draft, g.label);
  const act = async (f: () => Promise<unknown>, done: string) => { setBusy(true); try { await f(); toast(done); setOpen(null); await qc.invalidateQueries({ queryKey: ["guards"] }); } catch (e) { toast.error((e as Error).message); } setBusy(false); };
  const base = g.config.drawdown === "static" ? g.config.size : Math.max(g.config.size, s?.high ?? 0), city = g.config.tz.split("/").at(-1)!.replaceAll("_", " ");
  return (
    <section aria-label={`Prop firm guard, ${g.label}`} className="py-4">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><h3 className="font-medium">{g.label}</h3><span className={cn("text-sm", s?.locked ? "text-down" : "text-ink2")} role="status">{s?.locked === "day" ? `Stopped for today. Trades again at midnight in ${city}` : s?.locked === "total" ? "Stopped. Nothing trades until you reset it" : s ? "Watching" : "Reads the account at the next check"}</span>
        <span className="flex gap-1 max-sm:w-full sm:ml-auto"><Button size="sm" variant="ghost" onClick={() => { setDraft(draftOf(g.config)); setOpen("edit"); }}>Edit</Button>{s?.locked && <Button size="sm" onClick={() => setOpen("reset")}>Reset</Button>}<Button size="sm" variant="ghost" onClick={() => setOpen("remove")}>Remove</Button></span></div>
      {s && <div className="mt-3 grid gap-5 sm:grid-cols-2"><Meter label="Today" used={s.dayStart - s.equity} limit={s.dayStart - g.dayLimit} stop={s.dayStart - g.dayStop} note={`Stops at ${fmtMoney(g.dayStop)}. The firm's limit is ${fmtMoney(g.dayLimit)}`} /><Meter label="In total" used={base - s.equity} limit={base - g.totalLimit} stop={base - g.totalStop} note={`Stops at ${fmtMoney(g.totalStop)}. The firm's limit is ${fmtMoney(g.totalLimit)}`} /></div>}
      <Dialog open={open === "edit"} onOpenChange={(o) => !o && setOpen(null)} wide title={`Guard for ${g.label}`} description="Changes apply at the next check, within a few seconds."><GuardFields draft={draft} onChange={setDraft} running /><div className="mt-5 flex justify-end gap-2"><Button onClick={() => setOpen(null)}>Cancel</Button><Button variant="primary" busy={busy} disabled={!ready} onClick={() => void act(() => api.setGuard(g.key, ready!), "Guard saved")}>Save guard</Button></div></Dialog>
      <Dialog open={open === "reset"} onOpenChange={(o) => !o && setOpen(null)} title={`Reset the guard for ${g.label}?`} description="Trading starts again, and today's loss is counted from the account's value now. The firm still counts from its own midnight, so check its dashboard first."><div className="flex justify-end gap-2"><Button onClick={() => setOpen(null)}>Keep it stopped</Button><Button variant="danger" busy={busy} onClick={() => void act(() => api.resetGuard(g.key), "Guard reset")}>Reset guard</Button></div></Dialog>
      <Dialog open={open === "remove"} onOpenChange={(o) => !o && setOpen(null)} title={`Remove the guard for ${g.label}?`} description="Strategies on this account keep running, with only their own daily limit."><div className="flex justify-end gap-2"><Button onClick={() => setOpen(null)}>Keep it</Button><Button variant="danger" busy={busy} onClick={() => void act(() => api.removeGuard(g.key), "Guard removed")}>Remove guard</Button></div></Dialog>
    </section>
  );
}
export const useGuards = (every?: number) => useQuery({ queryKey: ["guards"], queryFn: api.guards, refetchInterval: every });
export function GuardList() {
  const { data, error } = useGuards(4000);
  if (error) return <Notice kind="error">{error.message}</Notice>;
  if (!data?.length) return null;
  return <div className="mb-8"><h2 className="mb-1 text-base">Prop firm guard</h2><div className="divide-y border-y">{data.map((g) => <GuardPanel key={g.key} g={g} />)}</div></div>;
}

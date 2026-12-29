"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { ago, cn, fmtNum, fmtPct, fmtR, tone } from "@/lib/format";
import { useWorkspace } from "@/lib/store";
import { Button, Dialog, Input, Loading } from "./ui";

/** Named snapshots of the rules with the result they had, so experiments are never lost. */
export function Versions() {
  const w = useWorkspace(), id = w.id!, qc = useQueryClient(), [open, setOpen] = useState(false), [note, setNote] = useState(""), [busy, setBusy] = useState(false);
  const { data } = useQuery({ queryKey: ["versions", id], queryFn: () => api.versions(id), enabled: open });
  const refresh = () => qc.invalidateQueries({ queryKey: ["versions", id] });
  const save = async () => { setBusy(true); try { await api.saveVersion(id, note, w.script); setNote(""); await refresh(); } catch (e) { toast.error((e as Error).message); } setBusy(false); };
  return <>
    <Button size="sm" variant="ghost" onClick={() => setOpen(true)}>Versions</Button>
    <Dialog open={open} onOpenChange={setOpen} title="Versions" description="Save the rules before you experiment, then compare or go back." wide>
      <form className="mb-4 flex gap-2" onSubmit={(e) => { e.preventDefault(); void save(); }}><Input value={note} onChange={(e) => setNote(e.target.value)} maxLength={200} placeholder="What's different in this one?" aria-label="Version note" /><Button type="submit" variant="primary" busy={busy} disabled={w.errors.length > 0 || w.save === "saving"}>Save version</Button></form>
      {!data ? <Loading /> : !data.length ? <p className="text-sm text-ink2">No versions saved yet.</p> : <ul className="divide-y border-y">{data.map((v) => <li key={v.id} className="flex flex-wrap items-center gap-x-5 gap-y-1.5 py-3 text-sm"><div className="min-w-40 flex-1"><p className="font-medium">{v.note || "Untitled version"}{v.script === w.script && <span className="ml-2 text-xs font-normal text-ink3">current rules</span>}</p><p className="text-xs text-ink3">{v.symbol} {v.tf}, {ago(v.at)}</p></div>
        {v.summary && <span className="num flex gap-4 text-ink2"><b className={tone(v.summary.totalR)}>{fmtR(v.summary.totalR, 1)}</b><span>{fmtPct(v.summary.winRate * 100, 0)} won</span><span>PF {v.summary.profitFactor === null ? "∞" : fmtNum(v.summary.profitFactor)}</span><span>{v.summary.trades} trades</span></span>}
        <span className={cn("flex gap-1")}><Button size="sm" disabled={v.script === w.script} onClick={() => { w.edit({ script: v.script }); setOpen(false); toast("Version restored"); }}>Restore</Button><Button size="sm" variant="ghost" onClick={() => void api.deleteVersion(id, v.id).then(refresh)}>Delete</Button></span></li>)}</ul>}
    </Dialog>
  </>;
}

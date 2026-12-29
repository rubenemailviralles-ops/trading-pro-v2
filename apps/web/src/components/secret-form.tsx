"use client";
import { useState } from "react";
import { toast } from "sonner";
import { cn } from "@/lib/format";
import { Button, Dialog, Field, Input, Notice, Segmented } from "./ui";

export const KINDS = [["opened", "New trade"], ["closed", "Trade closed, with result"], ["stop", "Stop moved"], ["warning", "Warnings"], ["error", "Problems"]] as const;

export function SecretForm({ title, help, fields, env, kinds, label, submit, onClose, onSubmit }: { title: string; help: string; fields: [string, string, boolean][]; env?: string; kinds?: boolean; label: string; submit: string; onClose: () => void; onSubmit: (v: Record<string, string>, kinds: string[]) => Promise<string> }) {
  const [v, setV] = useState<Record<string, string>>({ label, ...(env && { env: "practice" }) }), [on, setOn] = useState<string[]>(["opened", "closed", "error"]), [busy, setBusy] = useState(false), [error, setError] = useState(""), live = v.env === "live";
  const ready = v.label?.trim() && fields.every(([k]) => v[k]?.trim()) && (!kinds || on.length);
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={title} description={help}>
      <form className="space-y-3.5" autoComplete="off" onSubmit={async (e) => { e.preventDefault(); setBusy(true); setError(""); try { toast(await onSubmit(v, on)); onClose(); } catch (x) { setError((x as Error).message); setBusy(false); } }}>
        {env && <div><Segmented label="Account type" value={v.env as "practice" | "live"} onChange={(x) => setV({ ...v, env: x })} options={[{ value: "practice", label: env }, { value: "live", label: "Real money" }]} />{live && <p className="mt-1.5 text-sm text-live">This key can trade real money.</p>}</div>}
        <Field label="Name in this app"><Input value={v.label} maxLength={60} onChange={(e) => setV({ ...v, label: e.target.value })} /></Field>
        {fields.map(([k, l, secret]) => <Field key={k} label={l}><Input type={secret ? "password" : "text"} autoComplete="off" data-1p-ignore spellCheck={false} value={v[k] ?? ""} onChange={(e) => setV({ ...v, [k]: e.target.value })} className={cn(secret && "font-mono")} /></Field>)}
        {kinds && <fieldset><legend className="mb-1 text-sm text-ink2">Send me</legend>{KINDS.map(([k, l]) => <label key={k} className="flex items-center gap-2 py-0.5 text-sm"><input type="checkbox" className="accent-(--color-sel)" checked={on.includes(k)} onChange={(e) => setOn(e.target.checked ? [...on, k] : on.filter((x) => x !== k))} />{l}</label>)}</fieldset>}
        {error && <Notice kind="error">{error}</Notice>}
        <div className="flex justify-end gap-2 pt-1"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={busy} disabled={!ready}>{submit}</Button></div>
      </form>
    </Dialog>
  );
}

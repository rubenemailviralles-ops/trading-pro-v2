"use client";
import { useQuery } from "@tanstack/react-query";
import { useState } from "react";
import { api } from "@/lib/api";
import { STATIC } from "@/lib/links";
import { copy } from "./pine";
import { Button, Dialog, Field, Input, Loading, Notice } from "./ui";

const KEY = "tp-ctrader-sign-in";
/** The exact address cTrader sends people back to. It has to be registered there, letter for letter. */
export const returnAddress = () => `${location.origin}${process.env.NEXT_PUBLIC_BASE_PATH ?? ""}/ctrader${STATIC ? "/" : ""}`;
/** Proof that this browser started the sign-in, so nobody can send you a link that connects their account to your app. */
export function takeStart(state: string | null): boolean {
  try { const s = JSON.parse(sessionStorage.getItem(KEY) ?? "null") as { at: number; state: string } | null; sessionStorage.removeItem(KEY); return !!s && Date.now() - s.at < 15 * 60_000 && (state === null || state === s.state); } catch { return false; }
}
export async function startSignIn() {
  const { app, signIn } = await api.ctrader();
  if (!app) throw new Error("Enter your application's client ID and secret first");
  const state = crypto.randomUUID();
  sessionStorage.setItem(KEY, JSON.stringify({ at: Date.now(), state }));
  location.assign(`${signIn}?${new URLSearchParams({ client_id: app.clientId, redirect_uri: returnAddress(), scope: "trading", product: "web", state })}`);
}

export function CtraderConnect({ onClose }: { onClose: () => void }) {
  const { data, error } = useQuery({ queryKey: ["ctrader"], queryFn: api.ctrader, staleTime: 0 }), [edit, setEdit] = useState(false), [id, setId] = useState(""), [secret, setSecret] = useState(""), [busy, setBusy] = useState(false), [problem, setProblem] = useState("");
  const asking = edit || (data && !data.app);
  const go = async () => { setBusy(true); setProblem(""); try { if (asking) await api.saveCtraderApp(id.trim(), secret.trim()); setSecret(""); await startSignIn(); } catch (e) { setProblem((e as Error).message); setBusy(false); } };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title="Connect cTrader" description="You sign in on cTrader's own site and choose which accounts to share. This app never sees your cTrader password.">
      {error ? <Notice kind="error">{error.message}</Notice> : !data ? <Loading /> : (
        <form className="space-y-4" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          {asking && <>
            <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink2"><li>Open <a className="text-sel hover:underline" href="https://openapi.ctrader.com" target="_blank" rel="noreferrer">openapi.ctrader.com</a>, sign in with your cTrader ID and add an application. cTrader has to approve it, which can take a while.</li><li>In the application&apos;s redirect list, add the address below. Don&apos;t put it first, because cTrader keeps the first one for its own test page.</li><li>Enter the client ID and secret it gives you.</li></ol>
            <div className="flex items-center gap-2"><code className="min-w-0 flex-1 truncate rounded-sm border bg-bg px-2 py-1.5 font-mono text-xs">{returnAddress()}</code><Button size="sm" onClick={() => void copy(returnAddress(), "Address")}>Copy</Button></div>
            <Field label="Client ID"><Input value={id} onChange={(e) => setId(e.target.value)} autoComplete="off" data-1p-ignore spellCheck={false} /></Field>
            <Field label="Client secret"><Input type="password" value={secret} onChange={(e) => setSecret(e.target.value)} autoComplete="off" data-1p-ignore className="font-mono" /></Field>
          </>}
          {!asking && <p className="text-sm text-ink2">Your application is set up. <button type="button" className="text-sel hover:underline" onClick={() => setEdit(true)}>Change its keys</button></p>}
          {problem && <Notice kind="error">{problem}</Notice>}
          <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={busy} disabled={!!asking && !(id.trim() && secret.trim())}>{asking ? "Save and sign in" : "Sign in to cTrader"}</Button></div>
        </form>)}
    </Dialog>
  );
}

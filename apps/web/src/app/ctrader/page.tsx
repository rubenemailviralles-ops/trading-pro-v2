"use client";
import { useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { returnAddress, startSignIn, takeStart } from "@/components/ctrader";
import { Button, EnvBadge, Loading, Notice } from "@/components/ui";
import { api, type CtraderAccount } from "@/lib/api";
import { fmtMoney } from "@/lib/format";

// A code works once, so it must survive React mounting the page twice.
let running: Promise<{ grantId: string; accounts: CtraderAccount[] }> | null = null;
function finish() {
  const q = new URLSearchParams(location.search), code = q.get("code"), redirect = returnAddress();
  history.replaceState(null, "", location.pathname);
  if (!code) return Promise.reject(new Error(q.get("error_description") ?? "cTrader sent no sign-in. Access may have been declined"));
  if (!takeStart(q.get("state"))) return Promise.reject(new Error("This sign-in wasn't started from this browser tab, or it took too long. Start again from Connections"));
  return api.ctraderSignIn(code, redirect);
}

/** Where cTrader sends people after they allow access. */
export default function Page() {
  const qc = useQueryClient(), [r, setR] = useState<{ grantId: string; accounts: CtraderAccount[] } | null>(null), [error, setError] = useState(""), [busy, setBusy] = useState(0), [done, setDone] = useState<number[]>([]);
  useEffect(() => { let on = true; (running ??= finish()).then((x) => on && setR(x), (e: Error) => on && setError(e.message)); return () => { on = false; }; }, []);
  const add = async (a: CtraderAccount) => {
    setBusy(a.accountId);
    try {
      const x = await api.addConnection({ provider: "ctrader", env: a.env, label: `${a.broker} ${a.login}`, accountId: String(a.accountId), grantId: r!.grantId, login: a.login });
      toast(`Connected. Balance ${fmtMoney(x.account.equity)} ${x.account.currency}`); setDone((d) => [...d, a.accountId]);
      for (const k of ["connections", "sources"]) void qc.invalidateQueries({ queryKey: [k] });
    } catch (e) { toast.error((e as Error).message); }
    setBusy(0);
  };
  return (
    <div className="mx-auto max-w-2xl px-4 py-6 sm:px-6">
      <h1 className="text-xl">Your cTrader accounts</h1>
      {error ? <div className="mt-4 space-y-4"><Notice kind="error">{error}</Notice><div className="flex gap-2"><Button variant="primary" onClick={() => void startSignIn().catch((e: Error) => toast.error(e.message))}>Sign in again</Button><Link href="/connections" className="self-center px-2 text-sm text-sel hover:underline">Back to Connections</Link></div></div>
        : !r ? <Loading>Finishing the sign-in</Loading>
        : <>
          <p className="mt-1 mb-4 text-ink2">{r.accounts.length ? "Connect the ones this app should use. Start with a demo account." : "cTrader shared no accounts. Sign in again and tick at least one."}</p>
          <ul className="divide-y border-y">{r.accounts.map((a) => <li key={a.accountId} className="flex flex-wrap items-center gap-3 py-3"><span className="font-medium">{a.broker}</span><span className="num text-sm text-ink2">account {a.login}</span><EnvBadge env={a.env} /><span className="ml-auto">{a.connected || done.includes(a.accountId) ? <span className="text-sm text-ink2">Connected</span> : <Button size="sm" busy={busy === a.accountId} onClick={() => void add(a)}>Connect</Button>}</span></li>)}</ul>
          <p className="mt-4 text-sm"><Link href="/connections" className="text-sel hover:underline">Back to Connections</Link></p>
        </>}
    </div>
  );
}

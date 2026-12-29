"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { PROVIDER, api, type CtraderAccount } from "@/lib/api";
import { fmtMoney } from "@/lib/format";
import { useWorkspace } from "@/lib/store";
import { APK } from "@/lib/links";
import { native, phoneSetup } from "@/lib/native";
import { BROKERS, WEB_BROKERS, type KeyBroker } from "./brokers";
import { SecretForm } from "./secret-form";
import { Button, Dialog, EnvBadge, Field, Input, Notice, Switch } from "./ui";

/** Asks for the PIN, or sets one. Everything that depends on the keys is loaded again afterwards. */
export function PinForm({ first, onDone, compact }: { first: boolean; onDone?: () => void; compact?: boolean }) {
  const qc = useQueryClient(), [pin, setPin] = useState(""), [again, setAgain] = useState(""), [busy, setBusy] = useState(false), [error, setError] = useState("");
  const go = async () => {
    if (first && pin !== again) { setError("The two PINs are different"); return; }
    setBusy(true); setError("");
    try { await api.unlock(pin); setPin(""); setAgain(""); onDone?.(); await qc.invalidateQueries(); const w = useWorkspace.getState(); if (w.id && w.barsError) void w.loadBars(); } catch (e) { setError((e as Error).message); }
    setBusy(false);
  };
  return (
    <form className={compact ? "flex flex-wrap items-end gap-2" : "max-w-sm space-y-3.5"} autoComplete="off" onSubmit={(e) => { e.preventDefault(); void go(); }}>
      <Field label={first ? "Choose a PIN or password" : "PIN"} hint={first ? "At least 6 characters. Longer is safer" : undefined}><Input type="password" autoComplete="off" value={pin} onChange={(e) => setPin(e.target.value)} aria-label={first ? "Choose a PIN or password" : "PIN"} /></Field>
      {first && <Field label="Type it again"><Input type="password" autoComplete="off" value={again} onChange={(e) => setAgain(e.target.value)} /></Field>}
      <Button type="submit" variant="primary" busy={busy} disabled={!pin || (first && !again)}>{first ? "Set PIN" : "Unlock"}</Button>
      {error && <div className="w-full"><Notice kind="error">{error}</Notice></div>}
    </form>
  );
}

function CtraderForm({ onClose }: { onClose: () => void }) {
  const qc = useQueryClient(), { data } = useQuery({ queryKey: ["ctrader"], queryFn: api.ctrader, staleTime: 0 }), [v, setV] = useState({ id: "", secret: "", token: "" }), [r, setR] = useState<{ grantId: string; accounts: CtraderAccount[] } | null>(null), [busy, setBusy] = useState(0), [error, setError] = useState("");
  const known = !!data?.app && !v.id && !v.secret, ready = v.token.trim() && (known || (v.id.trim() && v.secret.trim()));
  const go = async () => { setBusy(-1); setError(""); try { setR(await api.ctraderTokens({ clientId: v.id, clientSecret: v.secret, refreshToken: v.token })); setV({ id: "", secret: "", token: "" }); } catch (e) { setError((e as Error).message); } setBusy(0); };
  const add = async (a: CtraderAccount) => {
    setBusy(a.accountId);
    try { const x = await api.addConnection({ provider: "ctrader", env: a.env, label: `${a.broker} ${a.login}`, accountId: String(a.accountId), grantId: r!.grantId, login: a.login }); toast(`Connected. Balance ${fmtMoney(x.account.equity)} ${x.account.currency}`); setR({ ...r!, accounts: r!.accounts.map((y) => (y === a ? { ...y, connected: true } : y)) }); void qc.invalidateQueries({ queryKey: ["connections"] }); void qc.invalidateQueries({ queryKey: ["sources"] }); }
    catch (e) { toast.error((e as Error).message); }
    setBusy(0);
  };
  return (
    <Dialog open onOpenChange={(o) => !o && onClose()} title={r ? "Your cTrader accounts" : "Connect cTrader"} description={r ? "Connect the ones to trade from this app. Start with a demo account." : "cTrader gives you keys on its own site. You paste them here once."}>
      {r ? <><ul className="divide-y border-y">{r.accounts.map((a) => <li key={a.accountId} className="flex flex-wrap items-center gap-3 py-3"><span className="font-medium">{a.broker}</span><span className="num text-sm text-ink2">account {a.login}</span><EnvBadge env={a.env} /><span className="ml-auto">{a.connected ? <span className="text-sm text-ink2">Connected</span> : <Button size="sm" busy={busy === a.accountId} onClick={() => void add(a)}>Connect</Button>}</span></li>)}</ul>{!r.accounts.length && <p className="text-sm text-ink2">cTrader shared no accounts. Get a new token and tick at least one account.</p>}<div className="mt-4 flex justify-end"><Button variant="primary" onClick={onClose}>Done</Button></div></>
        : <form className="space-y-3.5" autoComplete="off" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <ol className="list-decimal space-y-1.5 pl-5 text-sm text-ink2"><li>Open <a className="text-sel hover:underline" href="https://openapi.ctrader.com/apps" target="_blank" rel="noreferrer">openapi.ctrader.com</a>, sign in with your cTrader ID and add an application. cTrader has to approve it, which can take a while.</li><li>Copy the client ID and secret from the application.</li><li>Open its Playground, choose trading access, press Get token, and copy the refresh token.</li></ol>
          <Field label="Client ID" hint={data?.app ? "Leave both empty to use the saved application" : undefined}><Input value={v.id} onChange={(e) => setV({ ...v, id: e.target.value })} autoComplete="off" autoCapitalize="none" spellCheck={false} data-1p-ignore /></Field>
          <Field label="Client secret"><Input type="password" value={v.secret} onChange={(e) => setV({ ...v, secret: e.target.value })} autoComplete="off" data-1p-ignore className="font-mono" /></Field>
          <Field label="Refresh token"><Input type="password" value={v.token} onChange={(e) => setV({ ...v, token: e.target.value })} autoComplete="off" data-1p-ignore className="font-mono" /></Field>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="flex justify-end gap-2"><Button onClick={onClose}>Cancel</Button><Button type="submit" variant="primary" busy={busy === -1} disabled={!ready}>Check and continue</Button></div>
        </form>}
    </Dialog>
  );
}

/** Broker accounts on this device, for trading with no server at all. */
export function PhoneBrokers() {
  const qc = useQueryClient(), { data: status } = useQuery({ queryKey: ["status"], queryFn: api.status }), { data: conns } = useQuery({ queryKey: ["connections"], queryFn: api.connections });
  const [adding, setAdding] = useState<KeyBroker | "ctrader" | null>(null), [ask, setAsk] = useState<"forget" | "live" | null>(null), [removing, setRemoving] = useState<{ id: string; label: string } | null>(null), [typed, setTyped] = useState(""), [testing, setTesting] = useState("");
  if (!status) return null;
  const run = async (f: () => Promise<unknown>, done?: string) => { try { await f(); if (done) toast(done); setAsk(null); setRemoving(null); setTyped(""); await qc.invalidateQueries(); } catch (e) { toast.error((e as Error).message); } };
  return (
    <section>
      <h1 className="text-xl">Trade from this app</h1>
      {native ? <p className="mt-2 max-w-prose text-ink2">Connect your broker and this phone places the trades itself. It keeps going <b className="text-ink">with the screen locked or the app closed</b>, as long as the phone is on and has internet. Every trade&apos;s stop rests at the broker, so an open trade stays protected if the phone dies.</p>
        : <p className="mt-2 max-w-prose text-ink2">Connect your broker and this app places the trades itself, with no server. In a browser it works <b className="text-ink">only while the app is open on your screen</b>. Every trade&apos;s stop rests at the broker, so an open trade stays protected.</p>}
      {native ? <PhoneCheck /> : <AndroidApp />}
      <div className="mt-5 space-y-5">
        {status.keys !== "open" ? <>
          <p className="max-w-prose text-sm text-ink2">{status.keys === "none" ? `Your broker keys are encrypted on this device with a PIN. Nobody can recover it for you, and this phone's own lock still matters.${native ? " So that trading survives a restart, the phone also remembers how to unlock them until you tap Lock now." : ""} Start with a practice account.` : "Your broker keys are locked. Strategies on a broker account wait until you enter your PIN."}</p>
          <PinForm first={status.keys === "none"} />{status.keys === "locked" && <button type="button" className="text-sm text-sel hover:underline" onClick={() => setAsk("forget")}>Forgot your PIN?</button>}
        </> : <>
          {!!conns?.length && <ul className="divide-y border-y">{conns.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5"><span className="font-medium">{c.label}</span><span className="text-sm text-ink2">{PROVIDER[c.provider]}, {c.hint}</span><EnvBadge env={c.env} /><span className="ml-auto flex gap-1"><Button size="sm" variant="ghost" busy={testing === c.id} onClick={async () => { setTesting(c.id); try { const a = await api.testConnection(c.id); toast(`Connected. Balance ${fmtMoney(a.equity)} ${a.currency}`); } catch (e) { toast.error((e as Error).message); } setTesting(""); }}>Test</Button><Button size="sm" variant="ghost" onClick={() => setRemoving(c)}>Remove</Button></span></li>)}</ul>}
          <div className="grid gap-px overflow-hidden rounded-md border bg-line sm:grid-cols-2">{(native ? (Object.keys(BROKERS) as KeyBroker[]) : WEB_BROKERS).map((k) => <button key={k} type="button" onClick={() => setAdding(k)} className="bg-panel p-4 text-left hover:bg-raised"><span className="font-medium">Connect {BROKERS[k].name}</span><span className="block text-sm text-ink2">{BROKERS[k].what}</span></button>)}<button type="button" onClick={() => setAdding("ctrader")} className="bg-panel p-4 text-left hover:bg-raised"><span className="font-medium">Connect cTrader</span><span className="block text-sm text-ink2">Your broker or prop firm</span></button></div>
          <div className="flex items-start justify-between gap-4 rounded-md border p-4"><div><p className="font-medium">Real money</p><p className="text-sm text-ink2">{status.allowLive ? "On. Strategies can trade live accounts from this app." : "Off. Only practice accounts and paper can trade."}</p></div><Switch label="Real money" checked={status.allowLive} onCheckedChange={(on) => (on ? setAsk("live") : void run(() => api.setLive(false), "Real money is off"))} /></div>
          <div className="flex flex-wrap gap-2"><Button size="sm" onClick={() => void run(api.lock, "Locked")}>Lock now</Button><Button size="sm" variant="ghost" onClick={() => setAsk("forget")}>Remove all keys</Button></div>
        </>}
      </div>
      {adding && adding !== "ctrader" && <SecretForm key={adding} title={`Connect ${BROKERS[adding].name}`} help={BROKERS[adding].help} fields={BROKERS[adding].fields} env={BROKERS[adding].practice} label={BROKERS[adding].name} submit="Check and connect" onClose={() => setAdding(null)}
        onSubmit={async (v) => { const r = await api.addConnection({ provider: adding, ...v }); await qc.invalidateQueries({ queryKey: ["connections"] }); await qc.invalidateQueries({ queryKey: ["sources"] }); return `Connected. Balance ${fmtMoney(r.account.equity)} ${r.account.currency}${r.note ? `. ${r.note}` : ""}`; }} />}
      {adding === "ctrader" && <CtraderForm onClose={() => setAdding(null)} />}
      <Dialog open={ask === "live"} onOpenChange={(o) => !o && setAsk(null)} title="Trade real money from this app?" description={`Losses are real. If ${native ? "the phone is off, loses internet or shuts this app down" : "the app closes or the phone locks"}, open trades keep their stop at the broker, but nothing moves the stop, takes partial profits or runs the prop firm guard until ${native ? "it is back" : "you come back"}.`}><Field label="Type REAL MONEY to switch it on"><Input value={typed} onChange={(e) => setTyped(e.target.value)} autoComplete="off" /></Field><div className="mt-4 flex justify-end gap-2"><Button onClick={() => setAsk(null)}>Keep it off</Button><Button variant="live" disabled={typed.trim().toUpperCase() !== "REAL MONEY"} onClick={() => void run(() => api.setLive(true, typed), "Real money is on")}>Switch on</Button></div></Dialog>
      <Dialog open={ask === "forget"} onOpenChange={(o) => !o && setAsk(null)} title="Remove all broker keys from this device?" description="You can connect again with a new PIN. Open trades stay at your broker with their stops, but this app stops managing them, so check them in your broker's own app first."><div className="flex justify-end gap-2"><Button onClick={() => setAsk(null)}>Keep them</Button><Button variant="danger" onClick={() => void run(api.wipeKeys, "Keys removed")}>Remove keys</Button></div></Dialog>
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Remove ${removing?.label}?`} description="Its keys are deleted from this device."><div className="flex justify-end gap-2"><Button onClick={() => setRemoving(null)}>Keep it</Button><Button variant="danger" onClick={() => void run(() => api.deleteConnection(removing!.id), "Removed")}>Remove</Button></div></Dialog>
    </section>
  );
}

function AndroidApp() {
  return <div className="mt-4 rounded-md border p-4"><p className="font-medium">Trade with your phone locked</p><p className="mt-1 max-w-prose text-sm text-ink2">The Android app keeps strategies running with the screen off, and also connects Bybit, Binance and Alpaca, which don&apos;t accept calls from a website. iPhones don&apos;t allow this, so there use the cTrader robot or a server.</p><a className="mt-2 inline-block text-sm text-sel hover:underline" href={APK}>Download for Android</a></div>;
}
/** What the phone still has to allow. Checked again whenever the person comes back from the settings. */
function PhoneCheck() {
  const [s, setS] = useState(phoneSetup);
  useEffect(() => { const again = () => setS(phoneSetup()); const t = setInterval(again, 2000); return () => clearInterval(t); }, []);
  if (!s) return null;
  const row = (ok: boolean, title: string, body: string, fix: string) => <li className="flex items-center justify-between gap-4 py-3"><span><span className="font-medium">{title}</span><span className="block text-sm text-ink2">{body}</span></span>{ok ? <span className="shrink-0 text-sm text-up">Allowed</span> : <Button size="sm" onClick={() => native!.fix(fix)}>Allow</Button>}</li>;
  return (
    <div className="mt-4"><ul className="divide-y border-y">
      {row(s.battery, "Run without battery limits", "Without this, Android cuts the internet when the phone lies still.", "battery")}
      {row(s.alerts, "Notifications", "Tells you when a trade opens or closes, or something goes wrong.", "alerts")}
    </ul>{/samsung|xiaomi|redmi|huawei|honor|oppo|vivo|oneplus|realme|tecno|infinix/i.test(s.maker) && <p className="mt-2 max-w-prose text-sm text-ink2">{s.maker} phones can still close apps by themselves. <a className="text-sel hover:underline" href={`https://dontkillmyapp.com/${s.maker.toLowerCase()}`} target="_blank" rel="noreferrer">See what else to switch off</a>.</p>}</div>
  );
}

/** Stops the phone from dimming and locking while a strategy depends on the app being on screen. */
export function useAwake(on: boolean): void {
  useEffect(() => {
    if (!on || native || !("wakeLock" in navigator)) return;
    let held: WakeLockSentinel | null = null, off = false;
    // The browser drops it whenever the app is hidden, so ask again on return.
    const take = () => { if (document.visibilityState === "visible" && !off) navigator.wakeLock.request("screen").then((w) => { if (off) void w.release(); else held = w; }, () => {}); };
    take(); document.addEventListener("visibilitychange", take);
    return () => { off = true; document.removeEventListener("visibilitychange", take); void held?.release(); };
  }, [on]);
}

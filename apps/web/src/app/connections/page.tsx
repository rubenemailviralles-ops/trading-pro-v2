"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { useEffect, useState } from "react";
import { toast } from "sonner";
import { CtraderConnect } from "@/components/ctrader";
import { Button, Dialog, EnvBadge, Field, Input, Loading, Notice, Segmented } from "@/components/ui";
import { PROVIDER, api, type Connection } from "@/lib/api";
import { cn, fmtMoney } from "@/lib/format";
import { saveLink, serverLink, signIn, type ServerLink } from "@/lib/link";
import { REPO, STATIC } from "@/lib/links";

/** cTrader signs in on its own site, so it has a form of its own. */
type Provider = Exclude<Connection["provider"], "ctrader">;
const BROKERS: Record<Provider, { name: string; what: string; practice: string; help: string; fields: [string, string, boolean][] }> = {
  oanda: { name: "OANDA", what: "Forex, gold, indices", practice: "Practice", help: "In OANDA's account hub, open Manage API Access and generate a token. The account ID looks like 101-004-1234567-001. Practice and live use different tokens.", fields: [["accountId", "Account ID", false], ["token", "API token", true]] },
  alpaca: { name: "Alpaca", what: "US stocks and ETFs", practice: "Paper", help: "On Alpaca's dashboard, switch to the paper or live account, then generate an API key. Each account has its own pair.", fields: [["keyId", "Key ID", false], ["secret", "Secret key", true]] },
  binance: { name: "Binance futures", what: "Crypto perpetuals", practice: "Testnet", help: "Create an API key with futures trading allowed. Leave withdrawals off and limit the key to this machine's IP address. Testnet keys come from Binance's futures demo site.", fields: [["keyId", "API key", false], ["secret", "Secret key", true]] },
};
const CHANNELS = {
  telegram: { name: "Telegram", help: "Message @BotFather, send /newbot and copy the token. Then message your new bot once, and get your chat ID from @userinfobot.", fields: [["botToken", "Bot token", true], ["chatId", "Chat ID", false]] },
  webhook: { name: "Webhook, Discord or Slack", help: "Paste a Discord or Slack webhook address and messages arrive as text. Any other https address receives JSON.", fields: [["url", "Webhook address", true]] },
  email: { name: "Email", help: "Uses your mail provider's SMTP server. Gmail and most others need an app password, not your normal one.", fields: [["to", "Send to", false], ["host", "SMTP server", false], ["port", "Port, usually 587 or 465", false], ["user", "SMTP user", false], ["pass", "SMTP password", true]] },
} as const;
const KINDS = [["opened", "New trade"], ["closed", "Trade closed, with result"], ["stop", "Stop moved"], ["warning", "Warnings"], ["error", "Problems"]] as const;

export default function Page() {
  const [link, setLink] = useState<ServerLink | null | undefined>(STATIC ? undefined : null);
  useEffect(() => { if (STATIC) setLink(serverLink()); }, []);
  if (!STATIC) return <Connections />;
  if (link === undefined) return <Loading />;
  if (!link?.token) return <LinkServer known={link?.url ?? ""} />;
  return <><div className="border-b bg-panel px-4 py-2.5 text-sm"><div className="mx-auto flex max-w-4xl items-center justify-between gap-3 sm:px-2"><span className="min-w-0 truncate">Linked to <b>{new URL(link.url).host}</b></span><Button size="sm" onClick={() => { saveLink(null); location.reload(); }}>Unlink</Button></div></div><Connections /></>;
}

/** The one step between the app on GitHub Pages and trading around the clock. */
function LinkServer({ known }: { known: string }) {
  const [address, setAddress] = useState(known), [password, setPassword] = useState(""), [error, setError] = useState(""), [busy, setBusy] = useState(false);
  const go = async () => {
    setBusy(true); setError("");
    try {
      const mine = known ? [] : await api.strategies();
      saveLink(await signIn(address, password));
      // Bring along what was written here before linking. Ids match, so linking twice never makes copies.
      if (mine.length) { const there = new Set((await api.strategies()).map((s) => s.id)); for (const { createdAt: _c, updatedAt: _u, ...s } of mine) if (!there.has(s.id) && s.source !== "csv") await api.saveStrategy(s); }
      location.reload();
    } catch (e) { setError((e as Error).message); setBusy(false); }
  };
  return (
    <div className="mx-auto max-w-xl space-y-8 px-4 py-6 sm:px-6">
      <section><h1 className="text-xl">{known ? "Sign in to your server" : "Link your server"}</h1><p className="mt-2 text-ink2">{known ? "Your sign-in lasts a week. Strategies kept running while you were signed out." : "Your server holds the broker keys and trades around the clock, even when this app, your phone and your computer are closed. This app becomes its remote control."}</p>
        <form className="mt-5 space-y-3.5" onSubmit={(e) => { e.preventDefault(); void go(); }}>
          <Field label="Server address"><Input value={address} onChange={(e) => setAddress(e.target.value)} placeholder="https://203-0-113-7.sslip.io" inputMode="url" autoCapitalize="none" autoComplete="url" spellCheck={false} /></Field>
          <Field label="App password"><Input type="password" autoComplete="current-password" value={password} onChange={(e) => setPassword(e.target.value)} /></Field>
          {error && <Notice kind="error">{error}</Notice>}
          <div className="flex gap-2"><Button type="submit" variant="primary" busy={busy} disabled={!address.trim() || !password}>{known ? "Sign in" : "Link server"}</Button>{known && <Button onClick={() => { saveLink(null); location.reload(); }}>Unlink</Button>}</div>
        </form></section>
      {!known && <section><h2 className="text-lg">No server yet?</h2><p className="mt-2 text-ink2">Any small Linux server works, and setup is one command. It prints the address and password to enter above.</p><a className="mt-2 inline-block text-sel hover:underline" href={`${REPO}#run-it-around-the-clock`}>How to set one up</a><p className="mt-4 text-sm text-ink2">Without a server, everything else works here: writing, replay, analysis, stress tests, and paper trading while a tab stays open. Strategies are kept in this browser.</p></section>}
    </div>
  );
}

function Connections() {
  const qc = useQueryClient(), conns = useQuery({ queryKey: ["connections"], queryFn: api.connections }), chans = useQuery({ queryKey: ["channels"], queryFn: api.channels }), { data: status } = useQuery({ queryKey: ["status"], queryFn: api.status });
  const [adding, setAdding] = useState<Provider | null>(null), [ctrader, setCtrader] = useState(false), [channel, setChannel] = useState<keyof typeof CHANNELS | null>(null), [removing, setRemoving] = useState<{ kind: "connection" | "channel"; id: string; label: string } | null>(null), [testing, setTesting] = useState("");
  const refresh = () => Promise.all(["connections", "channels", "sources"].map((k) => qc.invalidateQueries({ queryKey: [k] })));
  const test = async (id: string, f: () => Promise<string>) => { setTesting(id); try { toast(await f()); } catch (e) { toast.error((e as Error).message); } setTesting(""); };
  if (conns.isPending || chans.isPending) return <Loading />;
  const failed = conns.error ?? chans.error;
  if (failed) return <div className="p-6"><Notice kind="error" action={<Button size="sm" onClick={() => void refresh()}>Try again</Button>}>{failed.message}</Notice></div>;
  return (
    <div className="mx-auto max-w-4xl space-y-10 px-4 py-6 sm:px-6">
      <section>
        <h1 className="text-xl">Brokers and market data</h1><p className="mt-1 mb-4 max-w-prose text-ink2">One connection covers both prices and orders. Keys are checked with the broker, encrypted, and stored on the machine running the engine. They are never shown again or sent to this browser.</p>
        {conns.data!.length > 0 && <ul className="mb-4 divide-y border-y">{conns.data!.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5"><span className="font-medium">{c.label}</span><span className="text-sm text-ink2">{PROVIDER[c.provider]}, {c.hint}</span><EnvBadge env={c.env} /><span className="ml-auto flex gap-1"><Button size="sm" variant="ghost" busy={testing === c.id} onClick={() => void test(c.id, async () => { const a = await api.testConnection(c.id); return `Connected. Balance ${fmtMoney(a.equity)} ${a.currency}`; })}>Test</Button><Button size="sm" variant="ghost" onClick={() => setRemoving({ kind: "connection", id: c.id, label: c.label })}>Remove</Button></span></li>)}</ul>}
        <div className="grid gap-px overflow-hidden rounded-md border bg-line sm:grid-cols-2 lg:grid-cols-4"><button type="button" onClick={() => setCtrader(true)} className="bg-panel p-4 text-left hover:bg-raised"><span className="font-medium">Connect cTrader</span><span className="block text-sm text-ink2">Your broker or prop firm</span></button>{(Object.keys(BROKERS) as Provider[]).map((p) => <button key={p} type="button" onClick={() => setAdding(p)} className="bg-panel p-4 text-left hover:bg-raised"><span className="font-medium">Connect {BROKERS[p].name}</span><span className="block text-sm text-ink2">{BROKERS[p].what}</span></button>)}</div>
        <p className="mt-3 text-sm text-ink2">No account needed: simulated markets, Binance price history and CSV files exported from TradingView or MetaTrader. {status && !status.allowLive && "Real-money trading is off until you set ALLOW_LIVE_TRADING=true."}</p>
      </section>
      <section>
        <h2 className="text-xl">Notifications</h2><p className="mt-1 mb-4 max-w-prose text-ink2">Everything appears in the app. Add a channel to hear about trades when you&apos;re away from it.</p>
        {chans.data!.length > 0 && <ul className="mb-4 divide-y border-y">{chans.data!.map((c) => <li key={c.id} className="flex flex-wrap items-center gap-3 py-2.5"><span className="font-medium">{c.label}</span><span className="text-sm text-ink2">{CHANNELS[c.type].name}: {c.kinds.map((k) => KINDS.find(([x]) => x === k)?.[1].toLowerCase()).join("; ")}</span><span className="ml-auto flex gap-1"><Button size="sm" variant="ghost" busy={testing === c.id} onClick={() => void test(c.id, async () => { await api.testChannel(c.id); return "Test sent"; })}>Send a test</Button><Button size="sm" variant="ghost" onClick={() => setRemoving({ kind: "channel", id: c.id, label: c.label })}>Remove</Button></span></li>)}</ul>}
        <div className="flex flex-wrap gap-2">{(Object.keys(CHANNELS) as (keyof typeof CHANNELS)[]).map((k) => <Button key={k} onClick={() => setChannel(k)}>Add {k === "webhook" ? CHANNELS[k].name.toLowerCase().replace("discord", "Discord").replace("slack", "Slack") : k === "email" ? "email" : CHANNELS[k].name}</Button>)}</div>
      </section>
      <section><h2 className="text-xl">Strategy writing</h2><p className="mt-1 max-w-prose text-ink2">{status?.ai ? "Claude reads your descriptions. Every script it writes is compiled and checked before you see it." : "Descriptions are read by a built-in phrase reader, which works offline and handles common setups. Set ANTHROPIC_API_KEY in .env and restart the engine to have Claude read free-form descriptions."}</p></section>
      {ctrader && <CtraderConnect onClose={() => setCtrader(false)} />}
      {adding && <SecretForm key={adding} title={`Connect ${BROKERS[adding].name}`} help={BROKERS[adding].help} fields={BROKERS[adding].fields} env={BROKERS[adding].practice} label={BROKERS[adding].name} submit="Check and connect" onClose={() => setAdding(null)}
        onSubmit={async (v) => { const r = await api.addConnection({ provider: adding, ...v }); await refresh(); return `Connected. Balance ${fmtMoney(r.account.equity)} ${r.account.currency}`; }} />}
      {channel && <SecretForm key={channel} title={`Add ${CHANNELS[channel].name}`} help={CHANNELS[channel].help} fields={CHANNELS[channel].fields as unknown as [string, string, boolean][]} kinds label={CHANNELS[channel].name.split(",")[0]} submit="Add channel" onClose={() => setChannel(null)}
        onSubmit={async (v, kinds) => { await api.addChannel({ type: channel, ...v, kinds }); await refresh(); return "Channel added. Send a test to check it"; }} />}
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Remove ${removing?.label}?`} description="The stored keys are deleted. You can add it again later."><div className="flex justify-end gap-2"><Button onClick={() => setRemoving(null)}>Keep it</Button><Button variant="danger" onClick={() => void (removing!.kind === "connection" ? api.deleteConnection(removing!.id) : api.deleteChannel(removing!.id)).then(() => { setRemoving(null); return refresh(); }).catch((e: Error) => toast.error(e.message))}>Remove</Button></div></Dialog>
    </div>
  );
}

function SecretForm({ title, help, fields, env, kinds, label, submit, onClose, onSubmit }: { title: string; help: string; fields: [string, string, boolean][]; env?: string; kinds?: boolean; label: string; submit: string; onClose: () => void; onSubmit: (v: Record<string, string>, kinds: string[]) => Promise<string> }) {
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

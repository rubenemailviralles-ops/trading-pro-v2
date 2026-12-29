"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { defaultCosts, parse, planScale, sizeTrade, sign } from "@tp/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PROVIDER, api, type Connection } from "@/lib/api";
import { cn, fmtMoney } from "@/lib/format";
import { useStandalone } from "@/lib/link";
import { liveHref } from "@/lib/links";
import { native } from "@/lib/native";
import { useWorkspace } from "@/lib/store";
import { Calc, cash } from "./calc";
import { PinForm } from "./phone-broker";
import { riskOf } from "./test-panel";
import { Button, EnvBadge, Input, Notice } from "./ui";

/** The same coin at another source, when there is an obvious one. */
export function sameMarket(symbol: string, to: string): string | null {
  const coin = /^(?:SIM-)?([A-Z]{2,5}?)[-_/]?(?:USDT|USD)$/.exec(symbol)?.[1]; if (!coin) return null;
  return to === "bybit" || to === "binance" ? `${coin}USDT` : to === "bitstamp" ? `${coin}USD` : to === "oanda" && /^(XAU|XAG|EUR|GBP|AUD|NZD)$/.test(coin) ? `${coin}_USD` : null;
}
/** One tap from a tested idea to a running one. Nothing here is sent until the button at the bottom is pressed. */
export function GoLive({ balance }: { balance: string }) {
  const w = useWorkspace(), alone = useStandalone(), router = useRouter(), qc = useQueryClient(), { data: conns } = useQuery({ queryKey: ["connections"], queryFn: api.connections }), { data: status } = useQuery({ queryKey: ["status"], queryFn: api.status });
  const [pick, setPick] = useState<string | null>(null), [confirm, setConfirm] = useState(""), [busy, setBusy] = useState(false), first = conns?.find((c) => c.env === "practice") ?? null, where = pick ?? first?.id ?? "paper", conn = conns?.find((c) => c.id === where) ?? null, locked = status?.keys === "locked";
  const acct = useQuery({ queryKey: ["account", conn?.id], enabled: !!conn && !locked, queryFn: () => api.testConnection(conn!.id), staleTime: 30_000, retry: false }), risk = riskOf(w.script), equity = conn ? acct.data?.equity ?? 0 : Number(balance) || 10_000, unit = conn ? acct.data?.currency ?? "" : "";
  const z = useMemo(() => {
    const t = w.result?.trades.at(-1), b = w.bars; if (!t || !b || !(equity > 0)) return null;
    // The last trade's stop distance at today's price: the nearest honest guess at the next one.
    const now = b.c[b.length - 1], entry = now * (1 + sign(t.side) * (w.costs.slippageBps / 10_000)), dist = (t.risk / t.entry) * entry, legs = parse(w.script).ast.legs;
    return { side: t.side, planned: legs.some((l) => l.kind === "add"), z: sizeTrade({ side: t.side, entry, initialStop: entry - sign(t.side) * dist, risk: dist, ...(legs.length && { scale: planScale(legs, sign(t.side), entry, dist) }) }, equity, risk, w.costs) };
  }, [w.result, w.bars, w.script, w.costs, equity, risk]);
  if (!conns || !status) return null;
  const other = conn && conn.provider !== w.market.source ? conn.provider : null, real = conn?.env === "live", mapped = other && sameMarket(w.market.symbol, other), last = w.tests[0];
  const follow = async () => {
    const symbol = mapped ?? (await api.sources()).find((s) => s.id === other)?.symbols[0]?.id; if (!symbol) { toast.error("Pick a market from your broker at the top of this page"); return; }
    w.edit({ costs: defaultCosts(other!, symbol) }); w.setMarket({ source: other!, symbol });
  };
  const why = w.errors.length ? "Fix the strategy first." : w.market.source === "csv" ? "A file has no live prices. Pick a live market above." : conn && locked ? "Enter your PIN first." : other ? "" : real && !status.allowLive ? (alone ? "Real money is off. Turn it on under Connections." : "Real money is off on your server. Set ALLOW_LIVE_TRADING=true there.") : conn && acct.isError ? (acct.error as Error).message : real && confirm.trim() !== w.name.trim() ? "Type the name to confirm." : "";
  const start = async () => {
    setBusy(true);
    try {
      const d = await api.deploy({ strategyId: w.id ?? undefined, name: w.name.trim() || "My strategy", script: w.script, mode: "script", source: w.market.source, symbol: w.market.symbol, tf: w.market.tf, costs: w.costs, connectionId: conn?.id ?? null, riskPct: risk, maxDailyLossR: 3, startEquity: conn ? 10_000 : equity, confirm, expected: last && last.script === w.script && last.trades >= 20 ? { trades: last.trades, avgR: last.avgR, stdR: last.stdR, winRate: last.winRate, tradesPerWeek: last.tradesPerWeek } : null });
      await qc.invalidateQueries({ queryKey: ["deployments"] }); router.push(liveHref(d.id));
    } catch (e) { toast.error((e as Error).message); setBusy(false); }
  };
  const row = (id: string, title: string, sub: string, env: "paper" | Connection["env"]) => <button key={id} type="button" role="radio" aria-checked={where === id} onClick={() => setPick(id)} className={cn("flex w-full items-center gap-3 px-4 py-3 text-left hover:bg-panel", where === id && "bg-raised")}><i className={cn("size-3.5 shrink-0 rounded-full border border-ink3", where === id && "border-4 border-sel")} /><span className="min-w-0 flex-1"><span className="font-medium">{title}</span><span className="block text-sm text-ink2">{sub}</span></span><EnvBadge env={env} /></button>;
  return (
    <div className="space-y-4">
      <div role="radiogroup" aria-label="Where to trade" className="divide-y rounded-md border">
        {conns.map((c) => row(c.id, c.label, `${PROVIDER[c.provider]}, ${c.hint}${where === c.id && acct.data ? `, balance ${fmtMoney(acct.data.equity)} ${acct.data.currency}` : ""}`, c.env))}
        {row("paper", "Paper", "Live prices, pretend money. No account needed.", "paper")}
      </div>
      <Link href="/connections" className="inline-block text-sm text-sel hover:underline pointer-coarse:py-2">{conns.length ? "Connect another broker" : "Connect your broker"}</Link>
      {conn && locked && <PinForm first={false} />}
      {other ? <Notice kind="warn" action={<Button size="sm" onClick={() => void follow()}>Use {PROVIDER[other]}{mapped ? ` ${mapped}` : ""}</Button>}>Orders and prices must come from the same place. This strategy is on {w.market.symbol} from another source.</Notice>
        : z && <details className="group rounded-md border"><summary className="flex min-h-11 items-center justify-between gap-3 px-4 py-2.5"><span><span className="font-medium">If it traded now, it would risk <span className="num">{cash(z.z.loss)}{unit && ` ${unit}`}</span></span><span className="block text-sm text-ink2">Exactly {risk}% with all costs. Tap to see the sum</span></span><span className="text-ink3 transition-transform group-open:rotate-180" aria-hidden>▾</span></summary><div className="border-t p-4"><p className="mb-3 text-sm text-ink2">A {z.side === "long" ? "buy" : "sell"} at the current price, with a stop as far away as its last trade. Each real trade is worked out again with its own stop{conn ? ", your live balance and your broker's own fee where it shares it" : " and the balance at that moment"}.</p><Calc z={z.z} unit={unit} planned={z.planned} /></div></details>}
      {!last && !other && <Notice kind="warn">You haven&apos;t tested this one yet. Test it above first.</Notice>}
      {last && last.script === w.script && last.avgR <= 0 && <Notice kind="warn">This strategy lost money in its last test.</Notice>}
      {real && status.allowLive && !other && <div className="rounded-md border border-live p-4"><p className="font-semibold text-live">This uses real money</p><p className="mt-1 text-sm text-ink2">Type <b className="text-ink">{w.name}</b> to confirm.</p><Input className="mt-2" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Type the strategy name to confirm" autoComplete="off" /></div>}
      {!other && <><Button variant={real ? "live" : "primary"} className="h-12 w-full text-base" busy={busy} disabled={!!why || (!!conn && !acct.data)} onClick={() => void start()}>{real ? "Run live with real money" : conn ? `Run live on ${conn.label}` : "Run on paper"}</Button>
        <p className="text-sm text-ink2">{why || `Stops for the day after losing 3 full trades.${alone && !native ? " In a browser it only runs while this page stays open. The Android app keeps going with the phone locked." : ""}`}</p></>}
    </div>
  );
}

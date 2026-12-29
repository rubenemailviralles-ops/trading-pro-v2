"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { computeMetrics, defaultCosts, parse } from "@tp/core";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { PROVIDER, api } from "@/lib/api";
import { cn, fmtMoney, fmtNum, fmtR } from "@/lib/format";
import { useStandalone } from "@/lib/link";
import { liveHref } from "@/lib/links";
import { native } from "@/lib/native";
import { START_EQUITY, useWorkspace } from "@/lib/store";
import { GuardFields, newDraft, readDraft, useGuards, type GuardDraft } from "./guard";
import { Button, EnvBadge, Field, Input, Loading, Notice, Switch } from "./ui";

/** Plain warnings about the evidence. They inform; only missing rules or data block a deployment. */
function review(m: ReturnType<typeof computeMetrics>, source: string): { ok: boolean; text: string }[] {
  const share = m.trades ? m.ambiguous / m.trades : 0;
  return [
    source === "demo" ? { ok: false, text: "Tested on simulated prices only. That shows the rules run, not that they make money. Test on real history first" } : { ok: true, text: "Tested on real price history" },
    { ok: m.trades >= 100, text: m.trades >= 100 ? `${m.trades} trades is a usable sample` : `Only ${m.trades} trades. Under 100, luck explains most results` },
    { ok: m.profitFactor > 1.1, text: m.profitFactor > 1.1 ? `Profit factor of ${fmtNum(m.profitFactor)} after costs` : m.totalR > 0 ? `Profit factor of ${fmtNum(m.profitFactor)} leaves almost no margin for error` : "Lost money in the backtest" },
    { ok: share < 0.05, text: share < 0.05 ? "Few trades depend on guessing what happened inside a bar" : `${Math.round(share * 100)}% of trades touched stop and target in one bar. Test on a lower timeframe` },
    { ok: m.maxDrawdownR < 15, text: `Be ready for losing stretches of ${fmtR(-m.maxDrawdownR, 0)} or more` },
  ];
}

export function Deploy() {
  const w = useWorkspace(), alone = useStandalone(), router = useRouter(), qc = useQueryClient();
  const { data: conns } = useQuery({ queryKey: ["connections"], queryFn: api.connections }), { data: status } = useQuery({ queryKey: ["status"], queryFn: api.status });
  const [where, setWhere] = useState("paper"), [mode, setMode] = useState<"script" | "webhook">("script"), [limit, setLimit] = useState("3"), [balance, setBalance] = useState("10000"), [risk, setRisk] = useState<string | null>(null), [confirm, setConfirm] = useState(""), [busy, setBusy] = useState(false), [many, setMany] = useState(!!w.basket && w.basket.symbols.length > 1 && w.basket.symbols.includes(w.market.symbol));
  const { data: guards } = useGuards(), [guardOn, setGuardOn] = useState(false), [draft, setDraft] = useState<GuardDraft>(newDraft);
  const group = mode === "script" && many && w.basket && w.basket.symbols.length > 1 ? w.basket : null;
  const ast = useMemo(() => parse(w.script).ast, [w.script]), m = useMemo(() => w.result && computeMetrics(w.result.trades, w.result.riskPct, START_EQUITY), [w.result]);
  const conn = conns?.find((c) => c.id === where) ?? null, env = conn?.env ?? "paper", riskText = risk ?? String(ast.riskPct), r = Number(riskText), lim = Number(limit), bal = Number(balance);
  const mismatch = conn && conn.provider !== w.market.source, isLive = env === "live", csv = w.market.source === "csv";
  const locked = !!conn && status?.keys === "locked";
  const problem = locked ? "Enter your PIN under Connections first." : csv ? "A CSV file has no live prices. Pick a live market at the top of this page." : mode === "script" && w.errors.length ? "Fix the rules under Build first." : mode === "script" && ast.legs.length && conn?.provider === "alpaca" ? "Alpaca locks the shares under the stop, so \"take\" and \"add\" lines can't run there safely. Remove them, or use paper, OANDA, cTrader, Bybit or Binance." : mismatch ? `Prices and orders must come from the same place. Switch the market at the top to ${PROVIDER[conn.provider]}.`
    : isLive && !status?.allowLive ? alone ? "Real money is switched off. Turn it on under Connections." : "Real-money trading is switched off. Set ALLOW_LIVE_TRADING=true in .env and restart the engine." : !(r > 0 && r <= 10) ? "Risk per trade must be above 0% and at most 10%." : !(lim > 0) ? "Set a daily loss limit above zero." : !conn && !(bal > 0) ? "Set a paper balance above zero." : isLive && confirm.trim() !== w.name.trim() ? "Type the strategy name to confirm." : "";
  const guarded = conn && guards?.find((g) => g.key === `conn:${conn.id}`), shown = { ...draft, size: draft.size || (conn ? "" : balance) }, guard = guardOn && !guarded ? readDraft(shown, conn?.label ?? w.name.trim()) : null;
  const stop = problem || (guardOn && !guarded && !guard ? "Fill in the guard's numbers, or switch it off." : "");
  const go = async () => {
    setBusy(true);
    try {
      const body = { strategyId: w.id ?? undefined, name: w.name.trim(), script: w.script, mode, source: w.market.source, symbol: w.market.symbol, tf: w.market.tf, costs: w.costs, connectionId: conn?.id ?? null, riskPct: r, maxDailyLossR: lim, startEquity: conn ? 10_000 : bal, confirm, expected: mode === "script" && m && m.trades >= 20 ? { trades: m.trades, avgR: m.avgR, stdR: m.stdR, winRate: m.winRate, tradesPerWeek: m.tradesPerWeek } : null, ...(guard && { guard }) };
      if (group) { await api.deployTogether({ ...body, maxOpen: group.maxOpen, markets: group.symbols.map((symbol) => ({ symbol, costs: symbol === w.market.symbol ? w.costs : defaultCosts(w.market.source, symbol), expected: symbol === w.market.symbol ? body.expected : null })) }); await qc.invalidateQueries({ queryKey: ["deployments"] }); router.push("/live"); return; }
      const d = await api.deploy(body);
      await qc.invalidateQueries({ queryKey: ["deployments"] }); router.push(liveHref(d.id));
    } catch (e) { toast.error((e as Error).message); setBusy(false); }
  };
  if (!conns || !status) return <Loading />;
  return (
    <div className="mx-auto grid max-w-5xl gap-8 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,1fr)_320px]">
      <div className="space-y-7">
        <fieldset><legend className="mb-2 font-medium">Where should it trade?</legend>
          <div className="divide-y rounded-md border">
            <Option on={where === "paper"} onClick={() => setWhere("paper")} title="Paper" env="paper">{alone && !native ? "Simulated fills, while this app stays open." : "Live prices, simulated fills. No account needed."}</Option>
            {conns.map((c) => <Option key={c.id} on={where === c.id} onClick={() => setWhere(c.id)} title={c.label} env={c.env}>{PROVIDER[c.provider]}, {c.hint}{alone && !native && ". Trades only while this app is open on your screen"}</Option>)}
          </div>
          <Link href="/connections" className="mt-2 inline-block text-sm text-sel hover:underline">Connect a broker</Link>
        </fieldset>
        <fieldset><legend className="mb-2 font-medium">What gives the signals?</legend>
          <div className="divide-y rounded-md border">
            <Option on={mode === "script"} onClick={() => setMode("script")} title="These rules">The engine evaluates them at every bar close, exactly as the backtest does.</Option>
            {!alone && <Option on={mode === "webhook"} onClick={() => setMode("webhook")} title="TradingView alerts">You get a private address to paste into a TradingView alert. The alert sends the direction and the stop.</Option>}
          </div>
        </fieldset>
        {w.basket && w.basket.symbols.length > 1 && mode === "script" && <fieldset><legend className="mb-2 font-medium">Which markets?</legend>
          <div className="divide-y rounded-md border">
            <Option on={!many} onClick={() => setMany(false)} title={`Only ${w.market.symbol}`}>One market.</Option>
            <Option on={many} onClick={() => setMany(true)} title={`${w.basket.symbols.length} markets together`}>{w.basket.symbols.join(", ")}. At most {w.basket.maxOpen} {w.basket.maxOpen === 1 ? "trade" : "trades"} open at once, one shared daily loss limit{conn ? "" : " and balance"}.</Option>
          </div>
        </fieldset>}
        <div className="grid gap-4 sm:grid-cols-3">
          <Field label="Risk per trade, %" hint={mode === "script" && r !== ast.riskPct ? `The rules say ${ast.riskPct}%` : "Of the account, lost at the stop"}><Input inputMode="decimal" value={riskText} onChange={(e) => setRisk(e.target.value)} aria-invalid={!(r > 0 && r <= 10)} /></Field>
          <Field label="Daily loss limit, R" hint="No new trades after this, until 00:00 UTC"><Input inputMode="decimal" value={limit} onChange={(e) => setLimit(e.target.value)} aria-invalid={!(lim > 0)} /></Field>
          {!conn && <Field label="Paper balance" hint="Simulated money"><Input inputMode="decimal" value={balance} onChange={(e) => setBalance(e.target.value)} aria-invalid={!(bal > 0)} /></Field>}
        </div>
        <fieldset className="rounded-md border p-4"><legend className="sr-only">Prop firm guard</legend>
          {guarded ? <><p className="font-medium">Prop firm guard is on</p><p className="text-sm text-ink2">This account already has one, and it covers this strategy too. Change it under Live.</p></>
            : <><div className="flex items-start justify-between gap-4"><div><p className="font-medium">Prop firm guard</p><p className="text-sm text-ink2">Closes trades and stops before you reach a firm&apos;s daily or total loss limit. {conn ? "It watches the whole account." : "Try it on paper first."}</p></div><Switch label="Prop firm guard" checked={guardOn} onCheckedChange={setGuardOn} /></div>{guardOn && <div className="mt-4 border-t pt-4"><GuardFields draft={shown} onChange={setDraft} /></div>}</>}
        </fieldset>
        {isLive && status.allowLive && !mismatch && <div className="rounded-md border border-live p-4"><p className="font-semibold text-live">This places orders with real money</p><p className="mt-1 text-sm text-ink2">Losses can exceed the planned risk when price gaps through a stop. Type <b className="text-ink">{w.name}</b> to confirm.</p><Input className="mt-3 max-w-xs" value={confirm} onChange={(e) => setConfirm(e.target.value)} aria-label="Type the strategy name to confirm" autoComplete="off" /></div>}
        <div className="flex flex-wrap items-center gap-4"><Button variant={isLive ? "live" : "primary"} className="max-sm:w-full" busy={busy} disabled={!!stop} onClick={() => void go()}>{isLive ? "Start trading real money" : conn ? "Start on practice account" : "Start paper trading"}</Button>{stop && <span className="max-w-md text-sm text-ink2">{stop}</span>}</div>
      </div>
      <aside className="space-y-5 lg:border-l lg:pl-8">
        <div><h2 className="mb-2 text-base">What you&apos;re starting</h2><dl className="space-y-1 text-sm">{([[group ? "Markets" : "Market", group ? `${group.symbols.length} markets, ${w.market.tf}` : `${w.market.symbol} ${w.market.tf}`], ["Signals", mode === "script" ? w.name : "TradingView alerts"], ["Risk per trade", conn ? `${riskText}%` : `${riskText}% (${fmtMoney((bal * r) / 100)})`], ["Stops for the day at", `${fmtR(-lim, 0)}`]] as const).map(([k, v]) => <div key={k} className="flex justify-between gap-4"><dt className="text-ink2">{k}</dt><dd className="num text-right">{v}</dd></div>)}</dl></div>
        {mode === "script" && m && <div><h2 className="mb-2 text-base">What the backtest supports</h2><ul className="space-y-2 text-sm">{review(m, w.market.source).map((x) => <li key={x.text} className={cn("border-l-2 pl-3", x.ok ? "border-line2 text-ink2" : "border-ink")}>{x.text}</li>)}</ul></div>}
        <Notice>The rules are copied when you start. Later edits won&apos;t change what is running.</Notice>
      </aside>
    </div>
  );
}
function Option({ on, onClick, title, env, children }: { on: boolean; onClick: () => void; title: string; env?: "paper" | "practice" | "live"; children: React.ReactNode }) {
  return <button type="button" role="radio" aria-checked={on} onClick={onClick} className={cn("flex w-full items-start gap-3 px-4 py-3 text-left hover:bg-panel", on && "bg-raised")}><i className={cn("mt-1 size-3.5 shrink-0 rounded-full border border-ink3", on && "border-4 border-sel")} /><span className="flex-1"><span className="font-medium">{title}</span><span className="block text-sm text-ink2">{children}</span></span>{env && <EnvBadge env={env} />}</button>;
}

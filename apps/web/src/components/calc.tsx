"use client";
import type { Sizing } from "@tp/core";
import { cn, decimals, fmtMoney, fmtPrice } from "@/lib/format";

export const cash = (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const amount = (x: number) => x.toLocaleString("en-US", { maximumSignificantDigits: 7 });
/** Every step from "risk 1%" to a quantity. The rows are the real sum, so anyone can check it with a calculator. */
export function Calc({ z, unit: cur, done, planned }: { z: Sizing; /** Account currency. */ unit: string; /** The trade is really open or closed, so its size is known. */ done?: boolean; planned?: boolean }) {
  const unit = cur && ` ${cur}`, p = (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: 2, maximumFractionDigits: Math.max(4, decimals(z.entry)) }), pct = (bps: number) => `${+(bps / 100).toFixed(4)}%`, off = Math.abs(z.qty - z.exact) > z.exact * 1e-9;
  const rows: [string, string, string, boolean?][] = [
    ["Account", "", `${cash(z.equity)}${unit}`],
    [`Risk ${z.riskPct}%`, `${cash(z.equity)} × ${z.riskPct}%`, `${cash(z.money)}${unit}`, true],
    ["Entry to stop", `${fmtPrice(z.entry)} to ${fmtPrice(z.stop, z.entry)}`, p(z.distance)],
    ["Fee to open", pct(z.costs.commissionBps), p(z.entryFee)],
    ["Fee to close", pct(z.costs.commissionBps), p(z.exitFee)],
    ["Slippage on the stop", pct(z.costs.slippageBps), p(z.slippage)],
    ["Loss per unit", "distance + fees + slippage", p(z.total), true],
    ...(z.rate !== 1 ? [["Currency", `into ${cur}`, amount(z.rate)] as [string, string, string]] : []),
    ["Quantity", `${cash(z.money)} ÷ ${p(z.total)}${z.rate !== 1 ? ` ÷ ${amount(z.rate)}` : ""}`, amount(z.exact)],
    ...(off ? [["After the broker's step", "rounded down, never up", amount(z.qty)] as [string, string, string]] : []),
    ["Position value", `${z.equity > 0 ? (z.value / z.equity).toFixed(2) : "–"} × the account`, `${fmtMoney(z.value)}${unit}`],
  ];
  return (
    <div>
      <dl className="num divide-y border-y text-sm">{rows.map(([a, b, c, strong]) => <div key={a} className="grid grid-cols-[minmax(0,1fr)_auto] items-baseline gap-x-4 py-1.5"><dt className={cn("min-w-0", strong ? "font-medium" : "text-ink2")}>{a}{b && <span className="ml-2 text-xs text-ink3">{b}</span>}</dt><dd className={cn("text-right", strong && "font-semibold")}>{c}</dd></div>)}</dl>
      <p className="mt-2.5 text-sm">If the stop is hit, {done ? "this trade loses" : "it loses"} <b className="num">{cash(z.loss)}{unit}</b>, which is <b className="num">{z.pct.toFixed(z.pct >= z.riskPct - 5e-5 ? 2 : 3)}%</b> of the account with every cost in it.</p>
      <p className="mt-1 text-xs text-ink3">{planned && "With planned adds, this is the whole plan with every add filled. "}{done ? "" : "The broker rounds the quantity down to its own step, so the real loss is this or slightly less. "}Price can jump over a stop in fast markets. That is the one thing no size can prevent.</p>
    </div>
  );
}

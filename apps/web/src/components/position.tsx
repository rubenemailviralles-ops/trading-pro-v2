"use client";
import type { LivePosition } from "@/lib/api";
import { cn, fmtMoney, fmtPrice, fmtR, fmtSpan, tone } from "@/lib/format";
import { RRuler } from "./r-ruler";

/** An open trade at a glance: result in R, and where price sits between stop and target. */
export function PositionStrip({ p, price, big }: { p: LivePosition; price: number | null; big?: boolean }) {
  const d = p.side === "long" ? 1 : -1, toR = (x: number) => ((x - p.entry) * d) / p.risk, target = p.target === null ? null : toR(p.target), max = Math.max(3, Math.ceil(Math.max(target ?? 0, p.mfeR) + 0.5));
  return (
    <div>
      <div className="grid grid-cols-3 items-end gap-x-4 gap-y-2.5 sm:flex sm:flex-wrap sm:gap-x-6 sm:gap-y-2">
        <div className={cn("num font-semibold", big ? "text-3xl" : "text-2xl", "min-w-28 leading-none max-sm:col-span-3", tone(p.r))} aria-live="off">{fmtR(p.r)}</div>
        {([[p.side === "long" ? "Long from" : "Short from", fmtPrice(p.entry)], ["Price", price === null ? "–" : fmtPrice(price, p.entry)], [p.stopKind === "stop" ? "Stop" : p.stopKind === "trail" ? "Trailing stop" : "Break-even stop", `${fmtPrice(p.stop, p.entry)} (${fmtR(toR(p.stop), 1)})`], ["Target", p.target === null ? "None" : `${fmtPrice(p.target, p.entry)} (${fmtR(target!, 1)})`], ["Peak", fmtR(p.mfeR)], ["Profit", fmtMoney(p.pnl)], ["Open for", fmtSpan(Date.now() - p.entryTime)]] as const).map(([k, v]) => <div key={k} className="min-w-0"><div className="truncate text-xs text-ink3">{k}</div><div className="num text-sm">{v}</div></div>)}
      </div>
      {!!p.legs?.length && <p className="num mt-2 text-sm text-ink2">{p.legs.map((l) => `${l.kind === "take" ? "Take" : "Add"} ${Math.round(l.part * 100)}% at ${fmtPrice(l.price, p.entry)}${l.done ? " (done)" : ""}`).join(", ")}</p>}
      <RRuler className="mt-2.5" labels r={p.r} mfe={p.mfeR} mae={p.maeR} target={target} stop={toR(p.stop)} min={-1.25} max={max} height={big ? 24 : 18} />
    </div>
  );
}

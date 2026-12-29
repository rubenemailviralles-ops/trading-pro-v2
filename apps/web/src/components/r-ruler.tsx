"use client";
import { cn, fmtR } from "@/lib/format";

/**
 * A trade on a ruler marked in R. The bar runs from the worst to the best open result, the tick is
 * where it ended (or is now), and the notch at -1R is the stop it was sized on. The same ruler is
 * used for finished trades and live positions, so one glance reads the same everywhere.
 */
export function RRuler({ r, mfe, mae, target, stop, min = -1.5, max = 4, height = 14, className, labels }: {
  r: number; mfe: number; mae: number; target?: number | null; stop?: number; min?: number; max?: number; height?: number; className?: string; labels?: boolean;
}) {
  const x = (v: number) => `${((Math.min(max, Math.max(min, v)) - min) / (max - min)) * 100}%`;
  const w = (a: number, b: number) => `${((Math.min(max, b) - Math.max(min, a)) / (max - min)) * 100}%`;
  const ticks = Array.from({ length: Math.floor(max) - Math.ceil(min) + 1 }, (_, i) => Math.ceil(min) + i);
  const step = max - min > 14 ? 5 : max - min > 8 ? 2 : 1;
  return (
    <div className={cn("w-full", className)} role="img" aria-label={`Result ${fmtR(r)}, best ${fmtR(mfe)}, worst ${fmtR(mae)}`}>
      <div className="relative" style={{ height }}>
        <div className="absolute inset-x-0 top-1/2 h-px bg-line" />
        {ticks.filter((t) => t % step === 0).map((t) => <i key={t} className={cn("absolute top-0 h-full w-px", t === 0 ? "bg-ink3" : "bg-line")} style={{ left: x(t) }} />)}
        <i className="absolute top-1/2 h-[42%] -translate-y-1/2 bg-down/45" style={{ left: x(mae), width: w(mae, 0) }} />
        <i className="absolute top-1/2 h-[42%] -translate-y-1/2 bg-up/45" style={{ left: x(0), width: w(0, mfe) }} />
        {target != null && <i className="absolute top-0 h-full border-l border-dashed border-up" style={{ left: x(target) }} />}
        {stop !== undefined && <i className="absolute top-0 h-full border-l border-dashed border-down" style={{ left: x(stop) }} />}
        <i className={cn("absolute top-0 h-full w-[3px] -translate-x-1/2", r >= 0 ? "bg-up" : "bg-down")} style={{ left: x(r) }} />
      </div>
      {labels && <div className="relative mt-1 h-4 text-xs text-ink3 num">{ticks.filter((t) => t % step === 0).map((t) => <span key={t} className="absolute -translate-x-1/2" style={{ left: x(t) }}>{t === 0 ? "0" : fmtR(t, 0)}</span>)}</div>}
    </div>
  );
}

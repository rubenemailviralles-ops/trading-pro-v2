"use client";
import { equityCurve, type Trade } from "@tp/core";
import { useEffect, useId, useMemo, useRef, useState } from "react";
import { fmtR, fmtTime, tone } from "@/lib/format";
import { START_EQUITY, usePrefs } from "@/lib/store";

export function useWidth<T extends HTMLElement>(): [React.RefObject<T | null>, number] {
  const ref = useRef<T>(null), [w, setW] = useState(600);
  useEffect(() => { const o = new ResizeObserver(([e]) => setW(e.contentRect.width)); o.observe(ref.current!); return () => o.disconnect(); }, []);
  return [ref, w];
}
/** Round axis steps: 1, 2, 5, 10, 20, 50... */
export function niceTicks(lo: number, hi: number, n: number): number[] {
  const raw = (hi - lo) / n || 1, p = 10 ** Math.floor(Math.log10(raw)), s = [1, 2, 5, 10].map((k) => k * p).find((k) => k >= raw)!;
  const out = []; for (let v = Math.ceil(lo / s) * s; v <= hi + 1e-9; v += s) out.push(Math.round(v * 1e6) / 1e6); return out;
}

/** Cumulative R with drawdown below on its own scale. Time runs left to right at true spacing. */
export function EquityChart({ trades, riskPct, height = 300, compact }: { trades: Trade[]; riskPct: number; height?: number; compact?: boolean }) {
  const [ref, w] = useWidth<HTMLDivElement>(), tz = usePrefs((s) => s.tz), [hi, setHi] = useState<number | null>(null), id = useId();
  const pts = useMemo(() => equityCurve(trades, riskPct, START_EQUITY), [trades, riskPct]);
  const R = compact ? 0 : 44, ddH = compact ? 0 : Math.round(height * 0.24), eqH = height - ddH - (compact ? 4 : 34);
  const g = useMemo(() => {
    if (!pts.length) return null;
    const t0 = trades[0].entryTime, t1 = pts[pts.length - 1].t, iw = Math.max(10, w - R);
    const lo = Math.min(0, ...pts.map((p) => p.r)), top = Math.max(1, ...pts.map((p) => p.r)), dd = Math.min(-1, ...pts.map((p) => p.ddR));
    const x = (t: number) => ((t - t0) / Math.max(1, t1 - t0)) * iw, y = (r: number) => 6 + (1 - (r - lo) / (top - lo)) * (eqH - 10), yd = (r: number) => eqH + 14 + (r / dd) * (ddH - 4);
    // More points than pixels add nothing, so thin them while always keeping the last.
    const every = Math.max(1, Math.floor(pts.length / 1500)), use = pts.filter((_, i) => i % every === 0 || i === pts.length - 1);
    const line = `M0,${y(0)}` + use.map((p) => `L${x(p.t).toFixed(1)},${y(p.r).toFixed(1)}`).join(""), ddl = use.map((p) => `L${x(p.t).toFixed(1)},${yd(p.ddR).toFixed(1)}`).join("");
    return { x, y, yd, iw, lo, top, dd, t0, t1, line, ddArea: `M0,${yd(0)}${ddl}L${iw},${yd(0)}Z` };
  }, [pts, trades, w, R, eqH, ddH]);
  const p = hi !== null ? pts[Math.min(hi, pts.length - 1)] : null;
  const find = (px: number) => { if (!g) return; const t = g.t0 + (px / g.iw) * (g.t1 - g.t0); let lo = 0, h = pts.length - 1; while (lo < h) { const m = (lo + h) >> 1; if (pts[m].t < t) lo = m + 1; else h = m; } setHi(lo > 0 && t - pts[lo - 1].t < pts[lo].t - t ? lo - 1 : lo); };
  return (
    <div ref={ref} className="relative w-full" style={{ height }}>
      {g && <>
        <svg width={w} height={height} role="img" aria-label={`Equity curve ending at ${fmtR(pts[pts.length - 1].r)} after ${pts.length} trades`} tabIndex={0} className="block"
          onPointerMove={(e) => find(e.clientX - e.currentTarget.getBoundingClientRect().left)} onPointerLeave={() => setHi(null)} onBlur={() => setHi(null)}
          onKeyDown={(e) => { if (e.key === "ArrowRight") setHi((h) => Math.min(pts.length - 1, (h ?? -1) + 1)); if (e.key === "ArrowLeft") setHi((h) => Math.max(0, (h ?? pts.length) - 1)); }}>
          <defs><clipPath id={`${id}a`}><rect x="0" y="0" width={g.iw} height={g.y(0)} /></clipPath><clipPath id={`${id}b`}><rect x="0" y={g.y(0)} width={g.iw} height={eqH} /></clipPath></defs>
          {!compact && niceTicks(g.lo, g.top, 5).map((v) => <g key={v}><line x1="0" x2={g.iw} y1={g.y(v)} y2={g.y(v)} stroke="var(--color-line)" /><text x={g.iw + 6} y={g.y(v) + 4} className="num fill-ink3 text-xs">{fmtR(v, 0)}</text></g>)}
          <line x1="0" x2={g.iw} y1={g.y(0)} y2={g.y(0)} stroke="var(--color-line2)" />
          <path d={`${g.line}L${g.iw},${g.y(0)}Z`} fill="var(--color-up)" opacity=".13" clipPath={`url(#${id}a)`} /><path d={`${g.line}L${g.iw},${g.y(0)}Z`} fill="var(--color-down)" opacity=".13" clipPath={`url(#${id}b)`} />
          <path d={g.line} fill="none" stroke="var(--color-ink)" strokeWidth={compact ? 1.5 : 2} strokeLinejoin="round" />
          {!compact && <>
            <path d={g.ddArea} fill="var(--color-down)" opacity=".5" /><line x1="0" x2={g.iw} y1={g.yd(0)} y2={g.yd(0)} stroke="var(--color-line2)" />
            <text x={g.iw + 6} y={g.yd(g.dd) + 2} className="num fill-ink3 text-xs">{fmtR(g.dd, 0)}</text><text x="4" y={g.yd(g.dd)} className="fill-ink3 text-xs">Drawdown</text>
            {(w < 520 ? [0, 0.5, 1] : [0, 0.25, 0.5, 0.75, 1]).map((k) => <text key={k} x={k * g.iw} y={height - 4} textAnchor={k === 0 ? "start" : k === 1 ? "end" : "middle"} className="fill-ink3 text-xs">{fmtTime(g.t0 + k * (g.t1 - g.t0), tz, "date")}</text>)}
          </>}
          {p && <><line x1={g.x(p.t)} x2={g.x(p.t)} y1="0" y2={eqH + ddH + 10} stroke="var(--color-ink3)" /><circle cx={g.x(p.t)} cy={g.y(p.r)} r="4" fill="var(--color-ink)" stroke="var(--color-bg)" strokeWidth="2" /></>}
        </svg>
        {p && <div className="num pointer-events-none absolute top-1 z-10 rounded-sm border border-line2 bg-raised px-2.5 py-1.5 text-xs whitespace-nowrap" style={g.x(p.t) > g.iw / 2 ? { right: w - g.x(p.t) + 10 } : { left: g.x(p.t) + 10 }}>
          <div className="text-sm font-semibold">{fmtR(p.r)} total</div><div className="text-ink2">Trade {pts.indexOf(p) + 1}: <span className={tone(p.trade.r)}>{fmtR(p.trade.r)}</span></div>{p.ddR < 0 && <div className="text-ink2">Drawdown {fmtR(p.ddR)}</div>}<div className="text-ink3">{fmtTime(p.t, tz)}</div>
        </div>}
      </>}
    </div>
  );
}

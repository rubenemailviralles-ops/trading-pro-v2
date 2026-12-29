/** What is happening right now: which setups just fired on a market, and the state it is in. */
import { TRIGGERS, DEFS } from "./learn";
import { atr, ema, rsi, sma } from "./indicators";
import { compile } from "./lang/compile";
import { runBacktest, type Costs, type Trade } from "./engine/backtest";
import { entrySignal } from "./engine/position";
import type { CompiledStrategy } from "./lang/compile";
import { tfToMs, type BarSeries, type Side } from "./types";

export interface Fired { setup: number; say: string; side: Side; /** Finished bars since it fired; 0 is the latest. */ ago: number }
export interface MarketState { price: number; dayChange: number | null; rsi: number; trend: "up" | "down" | "mixed"; /** Current range against the usual one; 1 is normal. */ heat: number }
export const SETUPS = TRIGGERS.map((t, i) => ({ id: i, say: t.say }));
export function setupScript(i: number): string {
  const t = TRIGGERS[i], defs = [...new Set([...t.defs, "atr14"])], w = Math.max(...defs.map((d) => d.length));
  return [`strategy "${t.say.slice(0, 70)}"`, "", ...defs.map((d) => `${d.padEnd(w)} = ${DEFS[d]}`), "", `long when ${t.long}`, `short when ${t.short}`, "", "stop 2 * atr14", "target 2R", "risk 1%", ""].join("\n");
}
const compiled = new Map<number, CompiledStrategy>();
export function firedSetups(s: BarSeries, within = 3, only?: number): Fired[] {
  const out: Fired[] = [], m = tfToMs(s.tf) / 60_000;
  TRIGGERS.forEach((t, i) => {
    if ((only !== undefined && only !== i) || (t.minutes !== undefined && m > t.minutes)) return;
    let c = compiled.get(i);
    if (!c) { const r = compile(setupScript(i)); if (!r.ok) return; compiled.set(i, (c = r.strategy)); }
    const ev = c.evaluate(s);
    for (let ago = 0; ago < within && ago < s.length; ago++) { const side = entrySignal(ev, s.length - 1 - ago); if (side) { out.push({ setup: i, say: t.say, side, ago }); break; } }
  });
  return out.sort((a, b) => a.ago - b.ago);
}
export function marketState(s: BarSeries): MarketState {
  const n = s.length - 1, c = s.c[n], a = atr(s, 14), usual = sma(a, 100), e20 = ema(s.c, 20)[n], e50 = ema(s.c, 50)[n], back = Math.round(86_400_000 / tfToMs(s.tf));
  let k = n; while (k > 0 && s.t[k] > s.t[n] - 86_400_000) k--;
  return { price: c, dayChange: back >= 1 && n > 0 ? (c / s.c[k] - 1) * 100 : null, rsi: rsi(s.c, 14)[n], trend: c > e20 && e20 > e50 ? "up" : c < e20 && e20 < e50 ? "down" : "mixed", heat: a[n] / usual[n] };
}
/** A strategy's standing on a market: a fresh signal, the trade it would be in, or nothing. */
export function strategyNow(st: CompiledStrategy, s: BarSeries, costs: Costs): { signal: Side | null; open: Trade | null; last: Trade | null } {
  const r = runBacktest(st, s, { costs, startEquity: 1 }), end = r.trades.at(-1), open = end?.reason === "end" ? end : null;
  return { signal: open ? null : entrySignal(st.evaluate(s), s.length - 1), open, last: (open ? r.trades.at(-2) : end) ?? null };
}

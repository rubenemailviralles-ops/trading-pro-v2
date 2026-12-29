/**
 * How big a trade is. "Risk 1%" means 1% of the account is gone when the stop is hit, with every cost already in it:
 * commission on the way in, commission on the way out, and the slippage expected on the stop. The backtest, paper
 * trading and live trading all size with this, and a result of -1R is exactly that amount of money.
 */
import type { Costs } from "./backtest";
import { sign, type Position } from "./position";

/** What one unit loses at the first stop, in price. With planned adds, one unit is the whole plan with every add filled. */
export interface StopCost { /** Entry to stop. */ distance: number; entryFee: number; exitFee: number; /** Expected on the stop, and on adds. Slippage on the entry is already in the entry price. */ slippage: number; total: number }
type Sized = Pick<Position, "side" | "entry" | "initialStop" | "risk" | "scale">;
export function stopCost(p: Sized, c: Costs): StopCost {
  const d = sign(p.side), fee = c.commissionBps / 10_000, slip = c.slippageBps / 10_000, s = p.scale;
  let size = s?.unit ?? 1, turn = size * p.entry, slippage = 0;
  for (const l of s?.legs ?? []) if (l.kind === "add") { const w = l.part * s!.unit; size += w; turn += w * l.price * (1 + d * slip); slippage += w * l.price * slip; }
  slippage += size * p.initialStop * slip;
  const entryFee = turn * fee, exitFee = size * p.initialStop * (1 - d * slip) * fee;
  return { distance: p.risk, entryFee, exitFee, slippage, total: p.risk + entryFee + exitFee + slippage };
}

/** Every step from "risk 1%" to a quantity, kept with the trade so it can be shown. */
export interface Sizing extends StopCost {
  equity: number; riskPct: number;
  /** Money that may be lost. */
  money: number;
  entry: number; stop: number; costs: Costs;
  /** Account currency per unit of the currency the market is priced in. */
  rate: number;
  /** Quantity that loses exactly `money`, and the one really used after the broker's step size. */
  exact: number; qty: number;
  /** What the used quantity loses at the stop, in money and as a share of the account. */
  loss: number; pct: number;
  /** Size of the position in account currency. */
  value: number;
}
export function sizeTrade(p: Sized, equity: number, riskPct: number, costs: Costs, o: { qty?: number; rate?: number } = {}): Sizing {
  const c = stopCost(p, costs), rate = o.rate ?? 1, money = (equity * riskPct) / 100, exact = money / (c.total * rate), qty = o.qty ?? exact, loss = qty * c.total * rate;
  return { ...c, equity, riskPct, money, entry: p.entry, stop: p.initialStop, costs, rate, exact, qty, loss, pct: equity > 0 ? (loss / equity) * 100 : 0, value: qty * p.entry * rate };
}

/** Plain-language findings. Each needs enough trades and a difference unlikely to be luck before it is said. */
import type { Trade } from "../engine/backtest";
import { SESSION_BUCKETS, SESSION_LABEL } from "../time";

export interface Insight { tone: "good" | "bad" | "note"; title: string; body: string }
const sum = (a: Trade[]) => a.reduce((x, t) => x + t.r, 0);
/** How many standard errors the average sits from zero. */
function tStat(a: Trade[]): number {
  const n = a.length; if (n < 2) return 0;
  const m = sum(a) / n, v = a.reduce((x, t) => x + (t.r - m) ** 2, 0) / (n - 1);
  return v > 0 ? m / Math.sqrt(v / n) : 0;
}
const R = (x: number, d = 1) => `${x < 0 ? "\u2212" : "+"}${Math.abs(x).toFixed(d)}R`;
const pct = (x: number) => `${Math.round(x * 100)}%`;

export function insights(trades: Trade[]): Insight[] {
  const out: Insight[] = [], n = trades.length, total = sum(trades);
  if (n < 30) return [{ tone: "note", title: "Too few trades to say much", body: `With ${n} trades, patterns here are mostly chance. Test a longer period.` }];
  const t = tStat(trades);
  if (t > 2) out.push({ tone: "good", title: "The average is clearly above zero", body: `It sits ${t.toFixed(1)} standard errors above break-even. Picking the best of many variations weakens that.` });
  else if (total > 0) out.push({ tone: "note", title: "The profit could still be luck", body: `The average is ${t.toFixed(1)} standard errors above zero. Around 2 or more is the usual bar.` });

  const best5 = [...trades].sort((a, b) => b.r - a.r).slice(0, 5).reduce((a, x) => a + x.r, 0);
  if (total > 0 && best5 / total > 0.5 && n >= 50) out.push({ tone: "bad", title: "A handful of trades carry the result", body: `The best 5 of ${n} trades made ${R(best5)} of ${R(total)}. Missing one or two would change the picture.` });

  for (const s of SESSION_BUCKETS) {
    const a = trades.filter((x) => x.session === s);
    if (a.length < 25 || a.length === n) continue;
    // A higher bar than usual, because six sessions are being compared at once.
    const ts = tStat(a);
    if (ts < -2.2) out.push({ tone: "bad", title: `${SESSION_LABEL[s]} costs money`, body: `${a.length} trades for ${R(sum(a))}. Without them the total is ${R(total - sum(a))}.` });
    else if (ts > 2.6) out.push({ tone: "good", title: `${SESSION_LABEL[s]} is the strongest session`, body: `${a.length} trades averaging ${R(sum(a) / a.length, 2)}.` });
  }
  const long = trades.filter((x) => x.side === "long"), short = trades.filter((x) => x.side === "short");
  for (const [name, a, other] of [["Long", long, short], ["Short", short, long]] as const)
    if (a.length >= 30 && other.length >= 30 && tStat(a) < -2 && sum(other) > 0) out.push({ tone: "bad", title: `${name} trades drag the system down`, body: `${a.length} trades for ${R(sum(a))}, against ${R(sum(other))} on the other side.` });

  const losers = trades.filter((x) => x.r <= 0), up1 = losers.filter((x) => x.mfeR >= 1);
  if (losers.length >= 20 && up1.length / losers.length > 0.25) out.push({ tone: "bad", title: "Many losers were winning first", body: `${pct(up1.length / losers.length)} of losing trades had been up 1R or more. Test a break-even stop or a nearer target.` });
  const win = trades.filter((x) => x.r > 0 && x.mfeR > 0), kept = win.reduce((a, x) => a + Math.min(1, x.r / x.mfeR), 0) / (win.length || 1);
  if (win.length >= 20 && kept < 0.45) out.push({ tone: "note", title: "Winners give back a lot", body: `They keep ${pct(kept)} of their best open profit on average. A tighter trail may help, at the cost of fewer big runs.` });

  if (n >= 90) {
    const third = Math.floor(n / 3), first = trades.slice(0, third), last = trades.slice(-third);
    if (sum(first) > 0 && tStat(first) > 1.5 && sum(last) <= 0) out.push({ tone: "bad", title: "The edge faded", body: `The first third of trades made ${R(sum(first))}, the last third ${R(sum(last))}. Recent behaviour matters more.` });
  }
  const fees = trades.reduce((a, x) => a + x.feesR, 0);
  if (fees > Math.abs(total) && fees / n > 0.05) out.push({ tone: "bad", title: "Commission outweighs the result", body: `Commission took ${fees.toFixed(1)}R. Fewer trades or wider stops shrink its share.` });
  const amb = trades.filter((x) => x.ambiguous).length;
  if (amb / n > 0.05) out.push({ tone: "note", title: "Bars are too coarse for these exits", body: `${pct(amb / n)} of trades touched stop and target inside one bar. A lower timeframe gives a truer test.` });
  return out;
}

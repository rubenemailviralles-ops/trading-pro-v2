/** Builds simulated markets off the main thread: two years of minutes take about a second. */
import { DEMO_SYMBOLS, DemoMarket, type Timeframe } from "@tp/core";
export interface FeedIn { id: number; symbol: string; tf: Timeframe; from: number; to: number }
const markets = new Map<string, DemoMarket>();
self.onmessage = (e: MessageEvent<FeedIn>) => {
  const { id, symbol, tf, from, to } = e.data, spec = DEMO_SYMBOLS[symbol];
  let m = markets.get(symbol);
  if (!m && spec) markets.set(symbol, (m = new DemoMarket(spec)));
  const bars = m?.bars(tf, from, to) ?? [], n = bars.length, a = new Float64Array(n * 6);
  for (let i = 0; i < n; i++) { const b = bars[i]; a[i] = b.t; a[n + i] = b.o; a[2 * n + i] = b.h; a[3 * n + i] = b.l; a[4 * n + i] = b.c; a[5 * n + i] = b.v; }
  (self as unknown as Worker).postMessage({ id, a }, [a.buffer]);
};

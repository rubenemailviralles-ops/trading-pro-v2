/** Bybit USDT perpetual candles. Public, no key. Demo accounts trade on these same prices. */
import { tfToMs, type Bar, type Timeframe } from "@tp/core";
import { AppError, UncertainError, request, sleep, type Fetch } from "../http";

const TF: Record<Timeframe, string> = { "1m": "1", "5m": "5", "15m": "15", "30m": "30", "1h": "60", "4h": "240", "1d": "D" };
export async function bybitBars(symbol: string, tf: Timeframe, from: number, to: number, f: Fetch = fetch, base = "https://api.bybit.com"): Promise<Bar[]> {
  const ms = tfToMs(tf), out: Bar[] = [];
  for (let at = Math.ceil(from / ms) * ms; at < to; at += 1000 * ms) {
    const q = new URLSearchParams({ category: "linear", symbol, interval: TF[tf], start: String(at), end: String(Math.min(to, at + 1000 * ms) - 1), limit: "1000" });
    for (let go = 1; ; go++) {
      const r = await request<{ retCode: number; retMsg: string; result: { list?: string[][] } }>("Bybit", `${base}/v5/market/kline?${q}`, {}, f);
      if (r.retCode === 0) { out.push(...(r.result.list ?? []).map((k) => ({ t: +k[0], o: +k[1], h: +k[2], l: +k[3], c: +k[4], v: +k[5] })).reverse()); break; }
      if (go >= 5 || r.retCode !== 10006) throw r.retCode === 10016 || r.retCode === 10000 ? new UncertainError(`Bybit: ${r.retMsg}`) : new AppError(r.retCode === 10001 ? `Bybit has no USDT perpetual called ${symbol}` : `Bybit: ${r.retMsg}`, 502);
      await sleep(300 * 2 ** go);
    }
  }
  return out;
}

/** OANDA addresses and candles. No server-only code, because the app on a phone uses it too. */
import { tfToMs, type Bar, type Timeframe } from "@tp/core";
import { request, type Fetch } from "../http";

export const OANDA_URL = { practice: "https://api-fxpractice.oanda.com", live: "https://api-fxtrade.oanda.com" };
const OANDA_TF: Record<Timeframe, string> = { "1m": "M1", "5m": "M5", "15m": "M15", "30m": "M30", "1h": "H1", "4h": "H4", "1d": "D" };
export async function oandaBars(c: { env: "practice" | "live"; token: string }, symbol: string, tf: Timeframe, from: number, to: number, f: Fetch = fetch): Promise<Bar[]> {
  const out: Bar[] = [], ms = tfToMs(tf);
  for (let at = from; at < to; ) {
    // Aligning to 00:00 UTC keeps 4h and daily bars consistent with every other source.
    const q = new URLSearchParams({ granularity: OANDA_TF[tf], price: "M", from: String(at / 1000), count: "5000", dailyAlignment: "0", alignmentTimezone: "UTC" });
    const { candles } = await request<{ candles: { time: string; volume: number; mid: Record<"o" | "h" | "l" | "c", string> }[] }>(
      "OANDA", `${OANDA_URL[c.env]}/v3/instruments/${encodeURIComponent(symbol)}/candles?${q}`,
      { headers: { Authorization: `Bearer ${c.token}`, "Accept-Datetime-Format": "UNIX" } }, f);
    for (const k of candles) {
      const t = Math.round(Number(k.time) * 1000);
      if (t >= at && t < to) out.push({ t, o: +k.mid.o, h: +k.mid.h, l: +k.mid.l, c: +k.mid.c, v: k.volume });
    }
    if (candles.length < 5000) break;
    at = Math.round(Number(candles[candles.length - 1].time) * 1000) + ms;
  }
  return out;
}


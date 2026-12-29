import type { Bar, Timeframe } from "@tp/core";
import { request, type Fetch } from "../http";

const TF: Record<Timeframe, string> = { "1m": "1Min", "5m": "5Min", "15m": "15Min", "30m": "30Min", "1h": "1Hour", "4h": "4Hour", "1d": "1Day" };
export async function alpacaBars(c: { keyId: string; secret: string }, symbol: string, tf: Timeframe, from: number, to: number, f: Fetch = fetch, plan = "iex"): Promise<Bar[]> {
  const out: Bar[] = [];
  let page = "";
  do {
    const q = new URLSearchParams({ timeframe: TF[tf], start: new Date(from).toISOString(), end: new Date(to - 1).toISOString(), limit: "10000", adjustment: "split", feed: plan });
    if (page) q.set("page_token", page);
    const r = await request<{ bars: { t: string; o: number; h: number; l: number; c: number; v: number }[] | null; next_page_token: string | null }>(
      "Alpaca", `https://data.alpaca.markets/v2/stocks/${encodeURIComponent(symbol)}/bars?${q}`,
      { headers: { "APCA-API-KEY-ID": c.keyId, "APCA-API-SECRET-KEY": c.secret } }, f);
    for (const b of r.bars ?? []) out.push({ t: Date.parse(b.t), o: b.o, h: b.h, l: b.l, c: b.c, v: b.v });
    page = r.next_page_token ?? "";
  } while (page);
  return out;
}

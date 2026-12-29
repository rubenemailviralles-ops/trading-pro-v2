/**
 * Bar history with a disk cache. History is split into fixed chunks; a chunk that ended in the past
 * never changes, so it is downloaded once. Only the current chunk is fetched again.
 */
import { existsSync, mkdirSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import { tfToMs, type Bar, type Timeframe } from "@tp/core";
import { AppError, UncertainError, sleep } from "../http";
import type { Feed } from "./feeds";

const DAY = 86_400_000;
export class DataService {
  constructor(private feeds: Record<string, Feed>, private dir: string, private pause = 500) {}
  feed(source: string): Feed {
    const f = Object.hasOwn(this.feeds, source) ? this.feeds[source] : undefined;
    if (!f) throw new AppError(`Unknown data source "${source}"`);
    return f;
  }
  async history(source: string, symbol: string, tf: Timeframe, from: number, to: number): Promise<Bar[]> {
    const feed = this.feed(source);
    if (!/^[A-Za-z0-9._-]{1,30}$/.test(symbol) || symbol.includes("..")) throw new AppError("That symbol has characters no market uses");
    const ms = tfToMs(tf);
    // Finished bars only. A bar still forming would give a different result on every reload.
    to = Math.min(to, Date.now() - ms + 1);
    // Simulated bars are built from minutes, so ask up to now and then drop the unfinished one.
    if (source === "demo") return (await feed.bars(symbol, tf, from, Date.now())).filter((b) => b.t < to);
    const span = ms < 300_000 ? 7 * DAY : ms < 3_600_000 ? 30 * DAY : 360 * DAY;
    const chunks: number[] = [];
    for (let c = Math.floor(from / span) * span; c < to; c += span) chunks.push(c);
    const parts: Bar[][] = new Array(chunks.length);
    let next = 0;
    // Four downloads at a time stays well inside every provider's rate limit.
    await Promise.all(Array.from({ length: 4 }, async () => {
      while (next < chunks.length) { const k = next++; parts[k] = await this.chunk(feed, source, symbol, tf, chunks[k], span); }
    }));
    return parts.flat().filter((b) => b.t >= from && b.t < to);
  }
  private async chunk(feed: Feed, source: string, symbol: string, tf: Timeframe, start: number, span: number): Promise<Bar[]> {
    const file = join(this.dir, feed.cacheAs ? `${source}-${feed.cacheAs()}` : source, symbol, tf, `${start}.f64`), end = start + span;
    // An hour of grace lets the exchange finalise its last bars.
    const settled = end < Date.now() - 3_600_000;
    if (settled && existsSync(file)) {
      const b = readFileSync(file), a = new Float64Array(b.buffer.slice(b.byteOffset, b.byteOffset + b.byteLength));
      return Array.from({ length: a.length / 6 }, (_, i) => ({ t: a[i * 6], o: a[i * 6 + 1], h: a[i * 6 + 2], l: a[i * 6 + 3], c: a[i * 6 + 4], v: a[i * 6 + 5] }));
    }
    // Ten years is hundreds of requests, so one busy moment at the source shouldn't throw them all away.
    let bars: Bar[] = [];
    for (let go = 1; ; go++) {
      try { bars = await feed.bars(symbol, tf, start, Math.min(end, Date.now() + 1)); break; }
      catch (e) { if (go >= 5 || !(e instanceof UncertainError || (e as { upstream?: number }).upstream === 429)) throw e; await sleep(this.pause * 2 ** go); }
    }
    if (settled) {
      mkdirSync(dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      writeFileSync(tmp, new Uint8Array(Float64Array.from(bars.flatMap((b) => [b.t, b.o, b.h, b.l, b.c, b.v])).buffer));
      renameSync(tmp, file);
    }
    return bars;
  }
}

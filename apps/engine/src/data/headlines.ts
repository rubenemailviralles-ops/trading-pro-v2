import { PUBLISHERS, mergeHeadlines, parseRss, type Headline, type HeadlineList } from "@tp/core";
import { AppError, type Fetch } from "../http";

const FRESH = 5 * 60_000;
/** Asks each publisher at most once every five minutes, and keeps the last good answer from one that is down. */
export class Headlines {
  private last = new Map<string, Headline[]>();
  private list: HeadlineList | null = null;
  private busy: Promise<HeadlineList> | null = null;
  constructor(private f: Fetch = fetch, private feeds: readonly { name: string; url: string }[] = PUBLISHERS) {}
  async get(now = Date.now()): Promise<HeadlineList> {
    if (this.list && now - this.list.at < FRESH) return this.list;
    return (this.busy ??= this.load(now).finally(() => { this.busy = null; }));
  }
  private async load(now: number): Promise<HeadlineList> {
    const missing: string[] = [];
    await Promise.all(this.feeds.map(async (p) => {
      try {
        const r = await this.f(p.url, { headers: { accept: "application/rss+xml, application/xml, text/xml", "user-agent": "TradingPro/2 (headline reader)" }, signal: AbortSignal.timeout(12_000) });
        const xml = r.ok ? (await r.text()).slice(0, 3_000_000) : "", items = parseRss(xml, p.name, now);
        if (!items.length) throw new Error("nothing readable");
        this.last.set(p.name, items);
      } catch { missing.push(p.name); }
    }));
    if (missing.length === this.feeds.length) { if (this.list) return this.list; throw new AppError("None of the news sites could be reached. Check this server's internet connection", 502); }
    return (this.list = { items: mergeHeadlines([...this.last.values()]), at: now, missing });
  }
}

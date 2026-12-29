/** Crypto headlines from publishers' own RSS feeds. Only the headline, publisher, time and link are kept. */
export interface Headline { title: string; url: string; source: string; at: number; coins: string[] }
export interface HeadlineList { items: Headline[]; at: number; /** Publishers that could not be reached this time. */ missing: string[] }
export const PUBLISHERS = [
  { name: "CoinDesk", url: "https://www.coindesk.com/arc/outboundfeeds/rss/?outputType=xml" }, { name: "Cointelegraph", url: "https://cointelegraph.com/rss" },
  { name: "Decrypt", url: "https://decrypt.co/feed" }, { name: "The Block", url: "https://www.theblock.co/rss.xml" }, { name: "Bitcoin Magazine", url: "https://bitcoinmagazine.com/feed" },
] as const;

const COINS: [string, RegExp][] = [["BTC", /\b(bitcoin|btc)\b/i], ["ETH", /\b(ethereum|ether|eth)\b/i], ["SOL", /\b[Ss]olana|\bSOL\b/], ["XRP", /\b(xrp|ripple)\b/i], ["BNB", /\bBNB\b/], ["DOGE", /\b(dogecoin|doge)\b/i], ["ADA", /\bcardano\b|\bADA\b/i], ["LTC", /\blitecoin\b|\bLTC\b/i], ["LINK", /\bchainlink\b/i], ["AVAX", /\bavalanche\b|\bAVAX\b/i]];
export const coinsIn = (title: string) => COINS.filter(([, re]) => re.test(title)).map(([c]) => c);
export const COIN_NAMES = COINS.map(([c]) => c);

const NAMED: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", hellip: "…", ndash: "–", mdash: "—", lsquo: "‘", rsquo: "’", ldquo: "“", rdquo: "”" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]{1,6}|#\d{1,7}|[a-z]+);/gi, (m, e: string) => {
  if (e[0] !== "#") return NAMED[e.toLowerCase()] ?? m;
  const n = e[1].toLowerCase() === "x" ? parseInt(e.slice(2), 16) : Number(e.slice(1));
  return n > 31 && n <= 0x10ffff ? String.fromCodePoint(n) : " ";
});
const text = (raw: string) => { const c = /^\s*<!\[CDATA\[([\s\S]*?)\]\]>\s*$/.exec(raw); return decode(c ? c[1] : decode(raw)).replace(/<[^>]*>/g, "").replace(/\s+/g, " ").trim(); };
/** Feeds are other people's text, so a link is only followed when it is an ordinary web address. */
export function webLink(raw: string): string | null {
  try { const u = new URL(raw.trim()); return u.protocol === "https:" || u.protocol === "http:" ? u.href : null; } catch { return null; }
}
export function headline(title: string, link: string, source: string, at: number, now: number): Headline | null {
  const url = webLink(link), t = title.length > 220 ? `${title.slice(0, 219)}…` : title;
  // A date in the future would pin a story to the top for ever.
  return url && t && Number.isFinite(at) && at <= now + 600_000 ? { title: t, url, source, at: Math.min(at, now), coins: coinsIn(t) } : null;
}
/** With no publisher given, each story names its own in its <source> tag, as in feeds that gather several. */
export function parseRss(xml: string, source: string | null, now = Date.now()): Headline[] {
  const out: Headline[] = [];
  for (const [, item] of xml.matchAll(/<item[\s>]([\s\S]*?)<\/item>/gi)) {
    const tag = (n: string) => { const m = new RegExp(`<${n}(?:\\s[^>]*)?>([\\s\\S]*?)</${n}>`, "i").exec(item); return m ? text(m[1]) : ""; };
    const h = headline(tag("title"), tag("link"), source ?? (tag("source").slice(0, 40) || "Unknown source"), Date.parse(tag("pubDate") || tag("dc:date")), now);
    if (h) out.push(h);
  }
  return out;
}
/** Newest first, each story once. */
export function mergeHeadlines(lists: Headline[][], limit = 80): Headline[] {
  const seen = new Set<string>();
  return lists.flat().sort((a, b) => b.at - a.at).filter((h) => { const u = new URL(h.url), k = `${u.host}${u.pathname}`.toLowerCase(), t = h.title.toLowerCase(); if (seen.has(k) || seen.has(t)) return false; seen.add(k); seen.add(t); return true; }).slice(0, limit);
}

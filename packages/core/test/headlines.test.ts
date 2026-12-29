import { expect, test } from "vitest";
import { mergeHeadlines, parseRss, webLink } from "../src";

const now = Date.parse("2026-12-29T08:00:00Z"), item = (title: string, link: string, date = "Tue, 29 Dec 2026 07:00:00 +0000") => `<item><title>${title}</title><link>${link}</link><guid isPermaLink="false">x</guid><description><![CDATA[<img src=x onerror=alert(1)> body]]></description><pubDate>${date}</pubDate></item>`;
test("reads titles in either form, and tags the coins", () => {
  const xml = `<?xml version="1.0"?><rss><channel><title>Site</title>${item("<![CDATA[Bitcoin & Ether slip]]>", "https://a.com/1")}${item("Solana&#8217;s upgrade &amp; XRP &lt;b&gt;news&lt;/b&gt;", "https://a.com/2?utm=x")}</channel></rss>`;
  expect(parseRss(xml, "A", now)).toEqual([{ title: "Bitcoin & Ether slip", url: "https://a.com/1", source: "A", at: now - 3_600_000, coins: ["BTC", "ETH"] }, { title: "Solana’s upgrade & XRP news", url: "https://a.com/2?utm=x", source: "A", at: now - 3_600_000, coins: ["SOL", "XRP"] }]);
});
test("a feed that gathers several names each publisher", () => expect(parseRss(item("X", "https://a.com/1").replace("</item>", '<source url="https://a.com">The Block</source></item>'), null, now)[0].source).toBe("The Block"));
test("drops unsafe links, undated and future stories, and never throws on rubbish", () => {
  for (const bad of ["javascript:alert(1)", "data:text/html,x", "/relative", ""]) expect(webLink(bad), bad).toBeNull();
  expect(parseRss(item("X", "javascript:alert(1)") + item("Y", "https://a.com", "soon") + item("Z", "https://a.com", "Fri, 01 Jan 2027 00:00:00 GMT") + "<item><title>open", "A", now)).toEqual([]);
  expect(parseRss("<html>blocked</html>", "A", now)).toEqual([]);
});
test("the same story from two places appears once, newest first", () => {
  const [a] = parseRss(item("Same", "https://a.com/1?x=1"), "A", now), [b] = parseRss(item("Same", "https://b.com/9", "Tue, 29 Dec 2026 07:30:00 GMT"), "B", now), [c] = parseRss(item("Other", "https://a.com/1?x=2"), "A", now);
  expect(mergeHeadlines([[a, c], [b]]).map((h) => h.source + h.title)).toEqual(["BSame", "AOther"]);
});

/**
 * Plain English to strategy script, without an AI model. It recognises the phrases traders use most,
 * and reports what it assumed and what it could not read rather than guessing silently.
 */
import { compile } from "../lang/compile";
import type { Timeframe } from "../types";
import { NAMED, type DrawnName, type Named } from "./names";
export type { DrawnName } from "./names";
import { smart } from "./smart";
export { isSmart } from "./smart";

export interface Translation {
  script: string;
  /** Choices the description left open. */
  assumptions: string[];
  /** Phrases that did not make it into the rules. */
  unread: string[];
  by: "rules" | "ai";
  /** The chart these rules have to run on, when the description decides it. */
  tf?: Timeframe;
}

/** A condition and its mirror image for the other side. */
interface Cond { text: string; mirror: string; /** The words it was read from, when its own text says too little to find them again. */ from?: string }
type SideKey = "long" | "short" | "both";

const TF = String.raw`(?:\s+(?:on|of)\s+(?:the\s+)?(\d+)[\s-]?(m|min|minute|h|hr|hour|d|day|daily)s?\b(?:\s+(?:chart|timeframe))?)?`;
const tfOf = (n?: string, u?: string) => (n && u ? ` on ${n}${u[0].toLowerCase()}` : "");
const MA = "(ema|sma|wma|exponential moving average|simple moving average|moving average|ma)";
const maFn = (s: string) => (/^(ema|exp)/i.test(s) ? "ema" : /^wma/i.test(s) ? "wma" : "sma");

/**
 * Rewrites everyday shortcuts into the full wording the reader below understands. Each one has a single sensible
 * meaning: "if X buy" is "buy when X", "sell when it crosses below" is the opposite of the buy just described, and
 * a bare "crosses" means up for a buy and down for a sell.
 */
function plainer(text: string): string {
  let s = text.replace(/[’]/g, "'").replace(/\s+/g, " ").trim();
  s = s.replace(/(^|[,.;]\s*|\band\s+|\bthen\s+)(?:if|when|once)\s+([^,.;]+?),?\s+(?:then\s+)?(?:i\s+|we\s+)?(buy|sell|go long|go short|long|short)(?=\s*(?:[,.;]|$))/gi, "$1$3 when $2");
  s = s.replace(/(?:[,.;]\s*)?(?:\band\s+|\bthen\s+)?\b(?:buy|sell|sells|go long|go short|long|short|shorts|longs)\s+(?:when|if|once|on)\s+(?:it|they|price|the\s+(?:lines?|cross|emas?|averages?))\s+(?:cross(?:es)?|goes|go|turns?|flips?)\s+(?:back\s+)?(?:below|under|down|above|over|up|the other way)(?=\s*(?:[,.;]|$|\band\b))/gi, ". Vice versa. ");
  s = s.replace(/\b(?:and\s+)?(?:buy|sell|go long|go short|long|short)\s+(?:on\s+|to\s+)?(?:the\s+)?(?:downside|upside|other side)\b/gi, ". Vice versa. ").replace(/\b(cross(?:es)?)\s+([^,.;]{3,30}?)\s+to\s+the\s+(up|down)side\b/gi, (_m, c: string, x: string, d: string) => `${c} ${/up/i.test(d) ? "above" : "below"} ${x}`);
  let side = "";
  return s.replace(/\b(buys?|longs?|sells?|shorts?)\b|\b(cross(?:es)?)\s+(?!above|below|over\b|under\b|back|up|down|of\b|through|when|and\b)(?=(?:the\s+|its\s+|an?\s+)?(?:\d|ema|sma|wma|ma\b|moving|vwap|signal|zero|price|yesterday|previous))/gi, (m, w: string | undefined, c: string | undefined) => { if (w) { side = /^(b|l)/i.test(w) ? "above" : "below"; return m; } return side ? `${c} ${side} ` : m; });
}

/** `drawn` are the drawings on the chart, so that "buy when price breaks my trend line" means that very line. */
export const translate = (typed: string, drawn: DrawnName[] = []): Translation => smart(typed, (t) => plain(t, drawn)) ?? plain(typed, drawn);

function plain(typed: string, drawn: DrawnName[] = []): Translation {
  const input = plainer(typed);
  const assumptions: string[] = [], unread: string[] = [], rules: string[] = [], filters: string[] = [];
  const lets = new Map<string, string>();
  const use = (name: string, def: string) => { lets.set(name, def); return name; };
  const ma = (kind: string, len: string, on = "") => {
    const fn = maFn(kind);
    return use(`${fn}${len}${on.replace(" on ", "_")}`, `${fn}(close, ${len})${on}`);
  };
  const atr = () => use("atr14", "atr(14)");

  let text = ` ${input.replace(/[“”]/g, '"').replace(/[’]/g, "'").replace(/\s+/g, " ").trim()} `;
  /** Finds a phrase, handles it, and blanks it out so later patterns can't read it twice. */
  const take = (re: RegExp, f: (m: RegExpExecArray) => void): boolean => {
    let hit = false;
    for (let m = re.exec(text); m; m = re.exec(text)) {
      f(m); hit = true;
      text = text.slice(0, m.index) + " ".repeat(1) + "\u0001" + text.slice(m.index + m[0].length);
      if (!re.flags.includes("g")) break;
      re.lastIndex = 0;
    }
    return hit;
  };
  const amount = (n: string, unit: string): string => {
    const u = unit.toLowerCase();
    return u.includes("atr") ? `${n} * ${atr()}` : u === "%" || u.startsWith("percent") ? `${n}%` : `${n}R`;
  };
  const Q = String.raw`(\d+(?:\.\d+)?)\s*(?:x\s*|times\s+(?:the\s+)?)?\s*(atrs?\b|%|percent\b|r\b)`;

  // --- Trade management ---
  let stop = "", target = "", stopAt: [string, string] | null = null, targetAt: [string, string] | null = null;
  const share = (w: string) => (/half/i.test(w) ? "50" : /third/i.test(w) ? "33" : /quarter/i.test(w) ? "25" : /\d+(?:\.\d+)?/.exec(w)![0]);
  const PART = String.raw`(?:an?\s+|one\s+)?(half|third|quarter|\d+(?:\.\d+)?\s*(?:%|percent))`, POS = String.raw`(?:\s+(?:of\s+)?(?:the\s+|my\s+)?(?:position|trade|size|profits?))?`;
  take(new RegExp(String.raw`(?:take|close|sell|bank|scale out(?: of)?|scale off)\s+(?:off\s+)?${PART}${POS}(?:\s+(?:off|out))?${POS}\s+(?:at|when\s+(?:it\s+)?(?:reaches|hits))\s+\+?(\d+(?:\.\d+)?)\s*r\b`, "gi"), (m) => rules.push(`take ${share(m[1])}% at ${m[2]}R`));
  take(new RegExp(String.raw`(?:take\s+)?partials?(?:\s+profits?)?\s+(?:of\s+)?(?:${PART}\s+)?at\s+\+?(\d+(?:\.\d+)?)\s*r\b`, "gi"), (m) => { rules.push(`take ${m[1] ? share(m[1]) : "50"}% at ${m[2]}R`); if (!m[1]) assumptions.push("Partial profit takes half the trade off"); });
  take(new RegExp(String.raw`(?:add|scale in(?: with)?|pyramid)\s+(?:another\s+)?${PART}${POS}\s+(?:more\s+)?(?:at|when\s+(?:it\s+)?(?:reaches|hits))\s+([+-]?\d+(?:\.\d+)?)\s*r\b`, "gi"), (m) => rules.push(`add ${share(m[1])}% at ${m[2].replace("+", "")}R`));
  take(/(?:close|exit|flat(?:ten)?|be out)(?:\s+(?:all|any|open|the|my)?\s*(?:trades?|positions?))?\s+before\s+(?:major\s+|big\s+|high[\s-]impact\s+)?news/i, () => rules.push("close before news"));
  take(/(?:avoid|skip|no\s+(?:new\s+)?(?:trades?|trading|entries)|don'?t\s+trade|not\s+trade)\s+(?:(?:around|during|near|on)\s+)?(?:any\s+|major\s+|big\s+|high[\s-]impact\s+|red[\s-]folder\s+)*news(?:\s+(?:events?|releases?))?(?:\s+(?:by|within|for))?(?:\s+(\d+)\s*(m|min|minutes?|h|hours?)\b)?/i, (m) => rules.push(`avoid news ${m[1] ? Number(m[1]) * (/^h/i.test(m[2]) ? 60 : 1) : 30} minutes`));
  if (rules.includes("close before news") && !rules.some((r) => r.startsWith("avoid news"))) rules.push("avoid news 30 minutes");
  if (rules.some((r) => r.startsWith("avoid news"))) assumptions.push("News means Fed rate decisions, US jobs and US inflation, plus ECB, Bank of England and Bank of Japan decisions on euro, pound and yen markets");
  take(new RegExp(String.raw`(?:move|bring|set)?\s*(?:the\s+)?(?:stop(?:[\s-]?loss)?|sl)?\s*(?:to\s+)?break[\s-]?even\s*(?:at|after|once|when|@)?\s*(?:(?:price|trade|it)?\s*(?:reaches|hits|is up|is at)?\s*)?\+?(\d+(?:\.\d+)?)\s*r\b`, "i"), (m) => rules.push(`breakeven at ${m[1]}R`));
  take(new RegExp(String.raw`(?:use\s+)?(?:an?\s+)?trail(?:ing)?(?:\s+(?:the\s+)?stop(?:[\s-]?loss)?)?\s*(?:by|of|at|with|using|:)?\s*(?:an?\s+)?${Q}(?:\s*(?:after|once|from|when)\s*(?:it\s+)?(?:reaches|hits|up|at)?\s*\+?(\d+(?:\.\d+)?)\s*r\b)?`, "i"),
    (m) => rules.push(`trail ${amount(m[1], m[2])}${m[3] ? ` after ${m[3]}R` : ""}`));
  take(new RegExp(String.raw`(?:with\s+)?(?:an?\s+|the\s+|my\s+)?(?:hard\s+|initial\s+)?(?:stop(?:[\s-]?loss)?|sl)\s*(?:is|at|of|=|:|set at|placed)?\s*(?:an?\s+)?${Q}(?:\s+(?:away|below|above|from)[^,.;]*)?`, "i"), (m) => {
    stop = amount(m[1], m[2]).replace(/R$/, "%");
    if (/^r$/i.test(m[2])) { stop = ""; assumptions.push("A stop can't be measured in R, because the stop defines 1R"); }
  });
  if (!stop) take(new RegExp(String.raw`(?:with\s+)?(?:an?\s+|the\s+|my\s+)?${Q}\s+(?:stop(?:[\s-]?loss)?|sl)\b`, "i"), (m) => { stop = amount(m[1], m[2]); });
  if (!stop) take(/(?:with\s+)?(?:an?\s+|the\s+|my\s+)?(?:stop(?:[\s-]?loss)?|sl)\s*(?:is|at|goes|placed|set|:)?\s*(?:just\s+)?(?:below|under|above|at|beyond|behind)\s+(?:the\s+)?(?:last|recent|previous|prior)?\s*(?:(\d+)[\s-]*(?:bars?|candles?|periods?)?\s*)?(?:swing\s+)?(?:lows?|highs?)(?:\s+of\s+the\s+last\s+(\d+)\s+(?:bars|candles))?/i, (m) => {
    const n = m[1] ?? m[2] ?? "10";
    if (!m[1] && !m[2]) assumptions.push("Swing high/low for the stop uses the last 10 bars");
    stop = `SWING ${n}`;
  });
  take(new RegExp(String.raw`(?:take[\s-]?profit|tp|profit target|target)\s*(?:is|at|of|=|:|set at)?\s*(?:an?\s+)?${Q}`, "i"), (m) => { target = amount(m[1], m[2]); });
  if (!target) take(new RegExp(String.raw`${Q}\s+(?:take[\s-]?profit|tp|profit target|target)\b`, "i"), (m) => { target = amount(m[1], m[2]); });
  take(/(?:(?:take[\s-]?profit|tp|target|risk)?\s*(?:at|of|with|to)?\s*(?:an?\s+)?)?(\d+(?:\.\d+)?)\s*(?::|to)\s*(\d+(?:\.\d+)?)\s*(?:risk[\s:/-]*(?:to[\s-]*)?reward|reward[\s:/-]*(?:to[\s-]*)?risk|rr|r:r|r\/r)(?:\s+ratio)?/i, (m) => {
    // "1:3" and "3:1" both mean three times the risk.
    const a = Number(m[1]), b = Number(m[2]);
    target ||= `${Math.round((Math.max(a, b) / Math.min(a, b)) * 100) / 100}R`;
  });
  // The same ratio with the name in front: "rr 1:3", "risk reward of 1 to 2".
  take(/(?:rr|r:r|r\/r|risk[\s:/-]*(?:to[\s-]*)?reward)(?:\s+ratio)?\s*(?:of|is|at|=|:)?\s*(\d+(?:\.\d+)?)\s*(?::|to)\s*(\d+(?:\.\d+)?)/i, (m) => { const a = Number(m[1]), b = Number(m[2]); target ||= `${Math.round((Math.max(a, b) / Math.min(a, b)) * 100) / 100}R`; });
  take(/(?:exit|close|get out)(?:\s+(?:the\s+)?(?:trade|position))?\s+after\s+(\d+)\s+(?:bars|candles)/i, (m) => rules.push(`exit after ${m[1]} bars`));
  take(/(?:(?:max(?:imum)?(?:\s+of)?|at most|no more than|up to|only)\s+)?(\d+|one|two|three|four|five)\s+trades?\s+(?:per|a|each)\s+day/i, (m) => {
    filters.push(`max ${{ one: 1, two: 2, three: 3, four: 4, five: 5 }[m[1].toLowerCase()] ?? m[1]} trades per day`);
  });
  let risk = "";
  take(/(?:risk(?:ing)?\s*(?:of|is|:)?\s*(\d+(?:\.\d+)?)\s*%|(\d+(?:\.\d+)?)\s*%\s*risk)(?:\s*(?:per|a|each|of|on)\s*(?:the\s+)?(?:trade|account|equity|balance))*/i, (m) => { risk = m[1] ?? m[2]; });

  // --- Range breakouts own their clock times, so read them before the session filters ---
  const conds: { side: SideKey; c: Cond; pos: number }[] = [];
  const mark = (at: number, c: Cond, side?: SideKey) => conds.push({ side: side ?? "both", c, pos: at });
  const zones: Record<string, string> = { london: "london", "new york": "newyork", ny: "newyork", est: "newyork", et: "newyork", tokyo: "tokyo", utc: "utc", gmt: "utc" };
  let isRange = false;
  take(/(?:trade\s+(?:the\s+)?|on\s+)?(?:an?\s+|the\s+)?(?:breakouts?|breaks?)\s*(?:of|above|from|out of)?\s*(?:the\s+)?asian?\s+(?:session\s+)?(?:range|session|high)|asian?\s+(?:session\s+)?range\s+(?:breakouts?|breaks?)/i, (m) => {
    isRange = true;
    use("range_top", "range_high(00:00, 07:00, utc)"); use("range_bottom", "range_low(00:00, 07:00, utc)");
    assumptions.push("Asian range is measured from 00:00 to 07:00 UTC");
    mark(m.index, { text: "close crosses above range_top", mirror: "close crosses below range_bottom" });
  });
  take(/(?:(\d+)[\s-]?(?:m|min|minutes?)\s+)?(?:(?:breakouts?|breaks?)\s+(?:of\s+)?(?:the\s+)?)?(?:opening range|orb)\s*(?:breakouts?|breaks?)?(?:\s*\(?(?:first\s+)?(\d+)\s*(?:m|min|minutes?)\)?)?/i, (m) => {
    isRange = true;
    const n = Number(m[1] ?? m[2] ?? 30);
    if (!m[1] && !m[2]) assumptions.push("Opening range is the first 30 minutes");
    const end = 9 * 60 + 30 + n, hhmm = `${String(Math.floor(end / 60)).padStart(2, "0")}:${String(end % 60).padStart(2, "0")}`;
    use("range_top", `range_high(09:30, ${hhmm}, newyork)`); use("range_bottom", `range_low(09:30, ${hhmm}, newyork)`);
    assumptions.push("Opening range starts at 09:30 New York");
    filters.push(`between ${hhmm} and 16:00 newyork`);
    mark(m.index, { text: "close crosses above range_top", mirror: "close crosses below range_bottom" });
  });

  // --- When to trade ---
  take(/(?:only\s+)?(?:trade\s+)?(?:between|from)\s+(\d{1,2}:\d{2})\s*(?:and|to|-)\s*(\d{1,2}:\d{2})\s*(new york|ny|london|tokyo|utc|gmt|est|et)?(?:\s+time)?/i, (m) => {
    if (filters.some((f) => f.startsWith("between"))) return;
    if (!m[3]) assumptions.push("Clock times are read as UTC");
    filters.push(`between ${m[1].padStart(5, "0")} and ${m[2].padStart(5, "0")} ${zones[m[3]?.toLowerCase() ?? "utc"]}`);
  });
  const ses = new Set<string>();
  take(/(?:only\s+)?(?:trade\s+)?(?:during|in|within)?\s*(?:the\s+)?\b(london|new york|ny|asian?|tokyo)\b(?:\s*(?:and|\/|&|,|or)\s*(?:the\s+)?\b(london|new york|ny|asian?|tokyo)\b)?\s*(?:sessions?|hours|open|overlap)?(?:\s+only)?/gi, (m) => {
    for (const s of [m[1], m[2]]) if (s) ses.add(/lon/i.test(s) ? "london" : /^n/i.test(s) ? "newyork" : "asia");
  });
  if (ses.size) filters.push(`session ${[...ses].join(", ")}`);
  if (take(/(?:close|exit|flat(?:ten)?)(?:\s+(?:all|any|every|open|the|trades?|positions?|everything))*\s+(?:at|by|before)\s+(?:the\s+)?(?:end of (?:the\s+)?(?:session|day)|session end|session close)/i, () => {})) {
    if (filters.some((f) => /^(session|between)/.test(f))) rules.push("close at session end");
    else assumptions.push('"Close at session end" was left out because no session is set');
  }
  take(/(?:no|avoid|skip|don't trade|never trade)\s+(?:trades?\s+)?(?:on\s+)?fridays?/i, () => filters.push("days mon, tue, wed, thu"));

  // --- Conditions ---
  const dir = (s: string) => /above|over|higher|up|greater|>|bull/i.test(s);
  const REL = String.raw`(?:is\s+|are\s+|trades\s+|closes\s+|moves\s+|goes\s+)?(crosses\s+|crossing\s+|cross\s+|breaks\s+)?(?:back\s+)?(above|over|below|under|greater than|less than|higher than|lower than|>|<)\s*(?:the\s+|an?\s+|its\s+)?`;
  const rel = (l: string, cross: boolean, up: boolean, r: string, r2 = r): Cond => ({
    text: `${l} ${cross ? (up ? "crosses above" : "crosses below") : up ? ">" : "<"} ${r}`,
    mirror: `${l} ${cross ? (up ? "crosses below" : "crosses above") : up ? "<" : ">"} ${r2}`,
  });
  const P = String.raw`[\s-]*(?:period|day|bar)?[\s-]*`;

  // --- Indicators and drawings by name
  if (/mich(?:ae|ea)l/i.test(text)) text = text.replace(/\b(?:the|these|those)\s+bands\b/gi, "michaels bands");
  const esc = (x: string) => x.replace(/[.*+?^${}()|[\]\\]/g, "\\$&").replace(/\s+/g, "\\s*"), called = drawn.map((d) => [...(/^[a-z ]+ \d+$/i.test(d.label) ? [d.label.replace(/\s*\d+$/, "").toLowerCase()] : []), ...(d.also ?? [])]), only = (k: number) => called[k].filter((x) => called.filter((y) => y.includes(x)).length === 1);
  const mine = drawn.map((d, k): Named => ({ re: `(?:my\\s+|the\\s+)?(?:drawn\\s+)?${esc(d.label.toLowerCase())}${only(k).map((x) => `|(?:my\\s+|the\\s+)?(?:drawn\\s+)?${esc(x)}(?!\\s*\\d)`).join("")}`, n: 0, text: () => { for (const l of d.def.split("\n")) { const [a, ...b] = l.split(" = "); use(a.trim(), b.join(" = ")); } return d.name; }, ...(d.edges && { edges: d.edges }) }));
  const PRICE = String.raw`(?:(?:the\s+)?(?:price|close|candle|market|it)\s+)?`, wide = (e: [string, string] | undefined, n: number) => e?.map((x) => x.replace("#", String(n))) as [string, string] | undefined;
  // One line against another: "the 21 hma crosses above the 55 hma", "price line" names on both sides.
  const LINES: Named[] = [...mine, ...NAMED.filter((x) => x.mid === undefined), { re: "(?:ema|exponential\\s+moving\\s+average)", n: 20, text: (n) => `ema(close, ${n})` }, { re: "(?:sma|simple\\s+moving\\s+average)", n: 20, text: (n) => `sma(close, ${n})` }, { re: "vwap", n: 0, text: () => "vwap()" }];
  const there = LINES.filter((x) => new RegExp(`(?:^|[^\\w])(?:${x.re})(?![\\w])`, "i").test(text));
  for (const x of there) for (const y of there) {
    if (![x, y].some((z) => NAMED.includes(z) || mine.includes(z))) continue;
    const NAME = (z: Named) => String.raw`(?:the\s+|its\s+|an?\s+|my\s+)?(?:(\d+)[\s-]*(?:period|bar|day)?\s+)?(?:${z.re})(?!\w)(?:\s*\(?(\d+)\)?(?!\s*[%\d]|\.\d|\s*(?:r|atr)\b))?${TF}`;
    take(new RegExp(String.raw`${NAME(x)}\s*${REL}${NAME(y)}`, "gi"), (m) => { const val = (z: Named, i: number) => { const t = z.text(z.n ? Number(m[i] ?? m[i + 1] ?? z.n) : 0), on = tfOf(m[i + 2], m[i + 3]); return on ? `(${t})${on}` : t; }; mark(m.index, { ...rel(val(x, 1), !!m[5], dir(m[6]), val(y, 7)), from: m[0].trim().toLowerCase() }); });
  }
  for (const x of [...mine, ...NAMED]) {
    if (!new RegExp(`(?:^|[^\\w])(?:${x.re})(?![\\w])`, "i").test(text)) continue;
    // "20 hull ma" and "hull ma 20" both carry the setting. "cci above 100" does not.
    const NAME = String.raw`(?:the\s+|its\s+|an?\s+|my\s+)?(?:(\d+)[\s-]*(?:period|bar|day)?\s+)?(?:${x.re})(?!\w)(?:\s*\(?(\d+)\)?(?!\s*[%\d]|\.\d|\s*(?:r|atr)\b))?${TF}`;
    const len = (m: RegExpExecArray, i: number) => (x.n ? Number(m[i] ?? m[i + 1] ?? x.n) : 0), onTf = (m: RegExpExecArray, i: number) => tfOf(m[i + 2], m[i + 3]);
    const say = (m: RegExpExecArray, c: Cond) => mark(m.index, { ...c, from: m[0].trim().toLowerCase() });
    const v = (n: number, on: string) => { const t = x.text(n); return on ? `(${t})${on}` : t; };
    const edge = (n: number, on: string): [string, string] => { x.text(n); const e = wide(x.edges, n); return e ? (on ? [`${e[0]}${on}`, `${e[1]}${on}`] : e) : [v(n, on), v(n, on)]; };
    if (x.mid === undefined) {
      // A stop or target that sits at the line.
      take(new RegExp(String.raw`(?:with\s+)?(?:an?\s+|the\s+|my\s+)?(stop(?:[\s-]?loss)?|sl|target|tp|take[\s-]?profit)\s+(?:is\s+|goes\s+|set\s+|placed\s+|just\s+)*(at|below|under|above|beyond|behind|on)\s+${NAME}`, "gi"), (m) => { const [a, b] = edge(len(m, 3), onTf(m, 3)); if (/^(?:s)/i.test(m[1])) { stop = "AT"; const pad = /^(?:at|on)$/i.test(m[2]) ? "" : " * 1"; stopAt = pad ? [`${b} - 0.1 * ${atr()}`, `${a} + 0.1 * ${atr()}`] : [b, a]; if (pad) assumptions.push("\"Below\" or \"beyond\" a line means a tenth of the average range past it"); } else targetAt = [a, b]; });
      // The indicator is described as below or above price.
      take(new RegExp(String.raw`${NAME}\s+(?:is\s+|are\s+)?(flips?\s+|turns?\s+|moves?\s+|goes\s+|switches\s+)?(?:to\s+)?(below|under|above|over)\s+(?:the\s+)?(?:price|candles?|bars?)\b`, "gi"), (m) => { const [a, b] = edge(len(m, 1), onTf(m, 1)), up = /below|under/i.test(m[6]); say(m, up ? rel("close", !!m[5], true, a, b) : rel("close", !!m[5], false, b, a)); });
      take(new RegExp(String.raw`${NAME}\s+(?:breakouts?|breaks?)\b`, "gi"), (m) => { const [a, b] = edge(len(m, 1), onTf(m, 1)); say(m, rel("close", true, true, a, b)); });
    }
    // Turns green, flips bullish, is up.
    if (x.way) take(new RegExp(String.raw`${NAME}\s+(?:is\s+|are\s+|turns?\s+|flips?\s+|goes\s+|go\s+|to\s+|cross(?:es)?\s+)+(green|bullish|up|long|red|bearish|down|short)\b`, "gi"), (m) => { const on = onTf(m, 1), w = on ? `(${x.way})${on}` : x.way!; say(m, rel(w, /turn|flip|\bgo|cross/i.test(m[0]), /green|bull|up|long/i.test(m[5]), "0")); });
    if (x.mid !== undefined) {
      const m2 = (t: number) => String(2 * x.mid! - t);
      take(new RegExp(String.raw`${NAME}\s*${REL}(-?\d+(?:\.\d+)?|zero)\b(?!\s*(?:ema|sma|ma|period|bar))`, "gi"), (m) => { const t = /zero/i.test(m[7]) ? 0 : Number(m[7]); say(m, rel(v(len(m, 1), onTf(m, 1)), !!m[5], dir(m[6]), String(t), m2(t))); });
      if (x.low !== undefined) take(new RegExp(String.raw`${NAME}\s+(?:is\s+|goes\s+|gets\s+)?(oversold|overbought)`, "gi"), (m) => { const up = /bought/i.test(m[5]); assumptions.push(`Oversold and overbought mean below ${x.low} and above ${x.high} here`); say(m, rel(v(len(m, 1), onTf(m, 1)), false, up, String(up ? x.high : x.low), String(up ? x.low : x.high))); });
      take(new RegExp(String.raw`${NAME}\s+(?:is\s+)?(?:(?:cross(?:es)?|goes|go|turns?)\s+)?(?:its\s+)?(up|down|positive|negative|bullish|bearish|above\s+(?:its\s+|the\s+)?signal(?:\s+line)?|below\s+(?:its\s+|the\s+)?signal(?:\s+line)?)\b`, "gi"), (m) => { const n = len(m, 1), up = /up|pos|bull|above/i.test(m[5]); say(m, rel(v(n, onTf(m, 1)), /cross|turn|goes?\b/i.test(m[0]), up, x.pair ? (onTf(m, 1) ? `(${x.pair.replace("#", String(n))})${onTf(m, 1)}` : x.pair.replace("#", String(n))) : String(x.mid))); });
      continue;
    }
    // Price touching a line and turning away from it.
    take(new RegExp(String.raw`${PRICE}(?:bounc\w+|reject\w*|respects?|turns?\s+at|taps?|touch\w*|retests?|holds?)(?:\s+(?:and\s+)?(?:bounc\w+|holds?|rejects?))?\s+(?:off\s+|from\s+|at\s+|on\s+|of\s+)*${NAME}`, "gi"), (m) => { const [a, b] = edge(len(m, 1), onTf(m, 1)); say(m, { text: `low <= ${a} and close > ${b}`, mirror: `high >= ${b} and close < ${a}` }); });
    take(new RegExp(String.raw`(?:${PRICE}(?:is\s+)?)(?:at|near)\s+${NAME}`, "gi"), (m) => { const [a, b] = edge(len(m, 1), onTf(m, 1)); say(m, { text: `low <= ${a} and close > ${b}`, mirror: `high >= ${b} and close < ${a}` }); });
    take(new RegExp(String.raw`${PRICE}(?:is\s+)?(?:inside|within|in)\s+${NAME}`, "gi"), (m) => { const [a, b] = edge(len(m, 1), onTf(m, 1)), t = `close < ${a} and close > ${b}`; if (a !== b) say(m, { text: t, mirror: t }); });
    take(new RegExp(String.raw`${PRICE}${REL}${NAME}`, "gi"), (m) => { const [a, b] = edge(len(m, 3), onTf(m, 3)), up = dir(m[2]), hit = !!m[1] || /\bbreaks?\b|\bcloses?\b/i.test(m[0]); say(m, up ? rel("close", hit, true, a, b) : rel("close", hit, false, b, a)); });
    // "Breaks my trend line" without a direction: up for a buy, down for a sell.
    take(new RegExp(String.raw`${PRICE}(?:breaks?(?:\s*out)?(?:\s+(?:of|through))?|breakouts?\s+(?:of|from))\s+${NAME}`, "gi"), (m) => { const [a, b] = edge(len(m, 1), onTf(m, 1)); say(m, rel("close", true, true, a, b)); });
  }

  take(new RegExp(String.raw`(?:the\s+)?(?:fast\s+)?(\d+)${P}${MA}?\s*${REL}(?:slow\s+)?(\d+)${P}${MA}${TF}`, "gi"), (m) => {
    const on = tfOf(m[7], m[8]), k = m[2] ?? m[6];
    mark(m.index, rel(ma(k, m[1], on), !!m[3], dir(m[4]), ma(m[6], m[5], on)));
  });
  take(new RegExp(String.raw`(?:the\s+)?${MA}\s*\(?(\d+)\)?\s*${REL}${MA}\s*\(?(\d+)\)?${TF}`, "gi"), (m) => {
    const on = tfOf(m[7], m[8]);
    mark(m.index, rel(ma(m[1], m[2], on), !!m[3], dir(m[4]), ma(m[5], m[6], on)));
  });
  take(new RegExp(String.raw`(?:an?\s+)?(\d+)\s*(?:\/|and|x)\s*(\d+)${P}${MA}s?\s+(?:cross(?:over)?s?)`, "i"), (m) => mark(m.index, rel(ma(m[3], m[1]), true, true, ma(m[3], m[2]))));
  take(new RegExp(String.raw`(?:the\s+)?(?:price|close|candle|market|it)?\s*${REL}(\d+)${P}${MA}${TF}`, "gi"), (m) => mark(m.index, rel("close", !!m[1], dir(m[2]), ma(m[4], m[3], tfOf(m[5], m[6])))));
  take(new RegExp(String.raw`(?:the\s+)?(?:price|close|candle|market|it)?\s*${REL}${MA}\s*\(?(\d+)\)?${TF}`, "gi"), (m) => mark(m.index, rel("close", !!m[1], dir(m[2]), ma(m[3], m[4], tfOf(m[5], m[6])))));

  const rsi = (n?: string) => use(`rsi${n ?? 14}`, `rsi(close, ${n ?? 14})`);
  take(new RegExp(String.raw`(?:the\s+)?(?:(\d+)${P})?rsi\s*\(?(\d+)?\)?\s*${REL}(\d+)`, "gi"), (m) => {
    const x = Number(m[5]);
    mark(m.index, rel(rsi(m[1] ?? m[2]), !!m[3], dir(m[4]), String(x), String(100 - x)));
  });
  take(/(?:the\s+)?rsi\s+(?:is\s+)?(oversold|overbought)/gi, (m) => {
    assumptions.push("Oversold and overbought mean RSI below 30 and above 70");
    mark(m.index, rel(rsi(), false, /bought/i.test(m[1]), /bought/i.test(m[1]) ? "70" : "30", /bought/i.test(m[1]) ? "30" : "70"));
  });
  take(new RegExp(String.raw`(?:the\s+)?macd(?:\s+line)?\s+(?:(?:has|is|makes|gives)\s+(?:an?\s+)?)?(?:${REL}(?:signal(?:\s+line)?|zero|0)|(bullish|bearish)\s+cross(?:over)?)`, "gi"), (m) => {
    const zero = /zero|0$/i.test(m[0]);
    use("macd_line", "macd(close, 12, 26)");
    const r = zero ? "0" : use("macd_sig", "macd_signal(close, 12, 26, 9)");
    mark(m.index, rel("macd_line", !!m[1] || !!m[3], dir(m[2] ?? m[3]), r));
  });
  take(new RegExp(String.raw`(?:the\s+)?adx\s*\(?(\d+)?\)?\s*${REL}(\d+)`, "gi"), (m) => {
    const c = `${use("adx14", `adx(${m[1] ?? 14})`)} ${dir(m[3]) ? ">" : "<"} ${m[4]}`;
    mark(m.index, { text: c, mirror: c });
  });
  take(new RegExp(String.raw`(?:the\s+)?(?:price|close|candle|market|it)?\s*${REL}vwap`, "gi"), (m) => mark(m.index, rel("close", !!m[1], dir(m[2]), "vwap()")));
  take(/(?:the\s+)?(?:price|close|candle|market|it)?\s*(?:is\s+|closes\s+|breaks\s+|touches\s+|crosses\s+|hits\s+|tags\s+)*(?:above|below|outside|under|over)?\s*(?:the\s+)?(upper|lower)\s+(?:bollinger(?:\s+bands?)?|bb|band)/gi, (m) => {
    const up = /upper/i.test(m[1]), touch = /touch|hit|tag/i.test(m[0]);
    use("band_top", "bb_upper(close, 20, 2)"); use("band_bottom", "bb_lower(close, 20, 2)");
    const t = touch ? "high >= band_top" : "close > band_top", b = touch ? "low <= band_bottom" : "close < band_bottom";
    mark(m.index, up ? { text: t, mirror: b } : { text: b, mirror: t });
  });
  take(/(?:the\s+)?supertrend\s+(?:is\s+|turns\s+|flips\s+|goes\s+)*(up|bullish|green|down|bearish|red|long|short)/gi, (m) => {
    const up = /up|bull|green|long/i.test(m[1]), flip = /turn|flip|goes/i.test(m[0]);
    mark(m.index, rel("supertrend_dir(3, 10)", flip, up, "0"));
  });
  take(/(?:the\s+)?(?:price|close|candle|market|it)?\s*(?:closes\s+|breaks\s+|crosses\s+|trades\s+|is\s+)*(?:out\s+)?(above|below|over|under)?\s*(?:the\s+)?(?:previous|prior|yesterday'?s?|last)\s*(?:day'?s?)?\s*(high|low)\b/gi, (m) => {
    const up = /high/i.test(m[2]);
    const a = "close crosses above prev_day_high()", b = "close crosses below prev_day_low()";
    mark(m.index, up ? { text: a, mirror: b } : { text: b, mirror: a });
  });
  take(/(?:the\s+)?(?:price|close|candle|market|it)?\s*(?:closes\s+|breaks\s+(?:out\s+)?|crosses\s+|makes\s+|hits\s+|breakout\s+)*(?:above|below|over|under|of)?\s*(?:the\s+|an?\s+)?(?:new\s+)?(\d+)[\s-]*(?:bar|candle|period|day)s?\s+(high|low)(?:\s+breakouts?)?/gi, (m) => {
    const up = /high/i.test(m[2]);
    use("recent_high", `highest(high, ${m[1]})[1]`); use("recent_low", `lowest(low, ${m[1]})[1]`);
    const a = "close > recent_high", b = "close < recent_low";
    mark(m.index, up ? { text: a, mirror: b } : { text: b, mirror: a });
  });
  take(/(?:the\s+)?volume\s+(?:is\s+)?(?:above|over|greater than|higher than|>)\s*(?:its\s+|the\s+)?(?:(\d+)[\s-]*(?:bar|period)?\s*)?(?:average|avg|mean|sma|ma)/gi, (m) => {
    const c = `volume > sma(volume, ${m[1] ?? 20})`;
    mark(m.index, { text: c, mirror: c });
  });

  take(/(?:an?\s+|the\s+)?(bullish|bearish)?\s*engulfing(?:\s+(?:candles?|bars?|patterns?))?/gi, (m) => {
    const up = "close > open and close[1] < open[1] and close > open[1] and open <= close[1]", down = "close < open and close[1] > open[1] and close < open[1] and open >= close[1]", bear = /bear/i.test(m[1] ?? "");
    mark(m.index, bear ? { text: down, mirror: up } : { text: up, mirror: down });
  });

  if (conds.some((x) => /auto_(support|resistance)/.test(x.c.text)) || /auto_/.test([...(stopAt ?? []), ...(targetAt ?? [])].join())) assumptions.push("Support and resistance are lines through the last two swing lows and highs, redrawn as new ones form. Draw your own on the chart to use exactly that one");

  // --- Which side does each condition belong to? Read the words in front of it. ---
  const both = /\b(vice versa|opposite|mirror(?:ed)?|reverse for|both (?:ways|directions|sides)|longs? and shorts?|buy and sell|long or short)\b/i.test(input) || (isRange && !/\blong only\b|\bonly long/i.test(input));
  const exits: { side: SideKey; c: Cond }[] = [], sides = { long: [] as Cond[], short: [] as Cond[], both: [] as Cond[] };
  // `take` rewrites the text as it goes, so positions are recovered from the original wording.
  const src = input.toLowerCase();
  const words = [...src.matchAll(/\b(exit(?:\s+(?:the\s+)?(?:longs?|shorts?))?|close\s+(?:the\s+)?(?:longs?|shorts?|trade|position)|buy|longs?|shorts?|sell)\b/g)];
  const order = conds.map((x) => ({ ...x, at: x.c.from ? src.indexOf(x.c.from) : locate(src, x.c.text) }));
  for (const x of order.sort((a, b) => a.at - b.at)) {
    const w = words.filter((k) => k.index <= x.at).at(-1)?.[0] ?? (words[0]?.[0] || "");
    if (/^(exit|close)/.test(w)) exits.push({ side: /short/.test(w) ? "short" : /long/.test(w) ? "long" : "both", c: x.c });
    else if (/buy|long/.test(w)) sides.long.push(x.c);
    else if (/sell|short/.test(w)) sides.short.push(x.c);
    else sides.both.push(x.c);
  }
  // "Buy when X" can never also need the exact opposite of X. When it does, the second one was meant for the other side.
  for (const [a, b] of [[sides.long, sides.short], [sides.short, sides.long]]) for (const c of [...a]) if (a.indexOf(c) > 0 && a.slice(0, a.indexOf(c)).some((x) => x.mirror === c.text)) { a.splice(a.indexOf(c), 1); b.push(c); }
  if (both) {
    if (!sides.short.length) sides.short = sides.long.map((c) => ({ text: c.mirror, mirror: c.text }));
    else if (!sides.long.length) sides.long = sides.short.map((c) => ({ text: c.mirror, mirror: c.text }));
  }
  if (sides.both.length) {
    if (!sides.long.length && !sides.short.length) {
      sides.long = [...sides.both]; sides.short = sides.both.map((c) => ({ text: c.mirror, mirror: c.text }));
      assumptions.push("No direction was given, so shorts mirror the long rules");
    } else for (const k of ["long", "short"] as const) if (sides[k].length) sides[k].push(...sides.both.map((c) => (k === "long" ? c : { text: c.mirror, mirror: c.text })));
  }

  // --- Fill the gaps with stated defaults ---
  if (!sides.long.length && !sides.short.length) {
    sides.long.push({ text: `${ma("ema", "20")} crosses above ${ma("ema", "50")}`, mirror: "" });
    assumptions.push("No entry rule could be read, so this starts from a 20/50 EMA cross. Replace it with yours");
  }
  if (!stop) { stop = `2 * ${atr()}`; assumptions.push("No stop was described, so it is set to 2 x ATR(14)"); }
  if (!risk) assumptions.push("Risk per trade is set to 1% of the account");
  if (!target && !targetAt && !rules.some((r) => r.startsWith("trail")) && !exits.length) assumptions.push("No target was described: trades run until the stop, and replay shows how far each one went in your favour");

  // Whatever is left and carries meaning was not understood.
  for (const part of text.split(/[\u0001,.;]|\band\b|\bthen\b/i)) {
    const rest = part.replace(/\b(i|want|to|a|an|the|when|if|is|it|on|at|in|with|my|for|of|go|buy|sell|long|short|longs|shorts|enter|entry|exit|close|only|trade|trades|strategy|use|using|and|or|opposite|vice|versa|mirror|both|ways|directions|price|chart|take|per|while|that|as|we|should|be|\d+|m|min|minute|h|hour|btc|bitcoin|eth|gold|eurusd|xauusd|btcusdt|nasdaq|nas100)\b/gi, "").replace(/[^a-z ]/gi, "").trim();
    // One word is enough when it is a trading idea this reader doesn't know.
    const known = /\b(support|resistance|fib\w*|order\s?blocks?|fvg|fair value|liquidity|trend\s?lines?|divergence|hammer|doji|pin\s?bars?|wicks?|supply|demand|ichimoku|pivots?|patterns?|triangle|flag|wedge|shoulders|double (?:top|bottom)|retest|pullback|stoch\w*|momentum)\b/i.test(part);
    if (known || rest.split(/\s+/).filter((w) => w.length > 2).length >= 2) unread.push(part.trim().replace(/\s+/g, " "));
  }

  // A side that was asked for but came out empty is never passed over in silence.
  if (!exits.length && !unread.length) for (const [k, re] of [["short", /\b(?:sell|short)\b(?!\s+(?:half|a third|\d))/i], ["long", /\b(?:buy|long)\b/i]] as const) if (!sides[k].length && re.test(input) && !/\b(?:long|buys?|short|sells?) only|only (?:long|buy|short|sell)\b/i.test(input)) { const part = input.split(/[,.;]|\band\b/i).find((x) => re.test(x))?.trim(); if (part) unread.push(part); }

  const name = title(sides.long.length ? sides.long : sides.short, lets, isRange);
  const uniq = (c: Cond[]) => [...new Set(c.map((x) => x.text))].join("\n  and ");
  const swing = /^SWING (\d+)/.exec(stop);
  // Drop definitions that only the unused side needed.
  const body = [uniq(sides.long), uniq(sides.short), ...exits.flatMap((e) => [e.c.text, ...(e.side === "both" ? [e.c.mirror] : [])]), stop, target, ...(stopAt ?? []), ...(targetAt ?? []), ...rules].join(" ");
  for (const k of [...lets.keys()]) if (!new RegExp(`\\b${k}\\b`).test(body)) lets.delete(k);
  const out: string[] = [`strategy "${name}"`, ""];
  if (lets.size) { const w = Math.max(...[...lets.keys()].map((k) => k.length)); for (const [k, v] of lets) out.push(`${k.padEnd(w)} = ${v}`); out.push(""); }
  if (sides.long.length) out.push(`long when ${uniq(sides.long)}`);
  if (sides.short.length) out.push(`short when ${uniq(sides.short)}`);
  for (const k of ["long", "short"] as const) {
    if (!sides[k].length) continue;
    const e = exits.filter((x) => x.side === k || x.side === "both");
    if (e.length) out.push(`exit ${k} when ${e.map((x) => (x.side === "both" && k === "short" ? x.c.mirror : x.c.text)).join(" or ")}`);
  }
  out.push("");
  if (swing) {
    if (sides.long.length) out.push(`stop long at lowest(low, ${swing[1]})`);
    if (sides.short.length) out.push(`stop short at highest(high, ${swing[1]})`);
  } else if (stopAt) { if (sides.long.length) out.push(`stop long at ${stopAt[0]}`); if (sides.short.length) out.push(`stop short at ${stopAt[1]}`); }
  else out.push(`stop ${stop}`);
  if (target) out.push(`target ${target}`);
  else if (targetAt) { if (sides.long.length) out.push(`target long at ${targetAt[0]}`); if (sides.short.length) out.push(`target short at ${targetAt[1]}`); }
  out.push(...rules, "", ...filters, `risk ${risk || 1}%`);
  const script = out.join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
  const check = compile(script);
  if (!check.ok) assumptions.push(`Line ${check.errors[0].line} needs a look: ${check.errors[0].message}`);
  return { script, assumptions: [...new Set(assumptions)], unread, by: "rules" };
}

/** Finds where in the description a generated condition came from, by its most telling word. */
function locate(src: string, cond: string): number {
  const nums = cond.match(/\d+/g) ?? [];
  const keys: string[] = [];
  if (/rsi/.test(cond)) keys.push("rsi");
  if (/macd/.test(cond)) keys.push("macd");
  if (/adx/.test(cond)) keys.push("adx");
  if (/vwap/.test(cond)) keys.push("vwap");
  if (/band_/.test(cond)) keys.push(/top/.test(cond) ? "upper" : "lower");
  if (/supertrend/.test(cond)) keys.push("supertrend");
  if (/volume/.test(cond)) keys.push("volume");
  if (/open\[1\]/.test(cond)) keys.push(/^close > open/.test(cond) ? "bullish" : "bearish", "engulf");
  if (/prev_day_high|recent_high|range_top/.test(cond)) keys.push("high", "range", "orb");
  if (/prev_day_low|recent_low/.test(cond)) keys.push("low");
  const all = (k: string) => [...src.matchAll(new RegExp(`\\b${k}`, "g"))].map((m) => m.index);
  for (const k of keys) {
    const hits = all(k);
    if (hits.length === 1) return hits[0];
    if (hits.length > 1) {
      // The same indicator used twice ("rsi below 30 ... rsi above 70"): match on its threshold.
      const n = nums.at(-1);
      const best = hits.find((h) => n && new RegExp(`^[^.;]{0,40}\\b${n}\\b`).test(src.slice(h)));
      // No number to go by ("macd crosses above ... macd crosses below"): match on the direction.
      const way = /above|>/.test(cond) ? /above|over|\bup|green|bull|long/ : /below|under|\bdown|red\b|bear|short/;
      return best ?? hits.find((h) => way.test(/^[^.;,]{0,45}/.exec(src.slice(h))![0])) ?? hits[0];
    }
  }
  const up = /above|>/.test(cond) ? "(above|over|>|cross)" : "(below|under|<)";
  const n = nums.at(-1);
  if (n) {
    const m = new RegExp(`${up}[^.;,]{0,30}\\b${n}\\b`).exec(src) ?? new RegExp(`\\b${n}\\b`).exec(src);
    if (m) return m.index;
  }
  return 0;
}

function title(cs: Cond[], lets: Map<string, string>, isRange: boolean): string {
  const k = cs.map((c) => c.text).join(" ");
  if (isRange) return lets.get("range_top")?.includes("09:30") ? "Opening range breakout" : "Asian range breakout";
  const t = k;
  const m = /(ema|sma|wma)(\d+)\w* crosses (?:above|below) [a-z]+(\d+)/.exec(t);
  if (m) return `${m[1].toUpperCase()} ${m[2]}/${m[3]} cross`;
  if (/recent_/.test(k)) return "Channel breakout";
  if (/michaels_/.test(k)) return "Michael's Bands";
  if (/band_/.test(k)) return "Bollinger band reversal";
  if (/macd/.test(k)) return "MACD momentum";
  if (/supertrend/.test(t)) return "Supertrend";
  if (/vwap/.test(t)) return "VWAP";
  if (/rsi/.test(k)) return "RSI strategy";
  return "New strategy";
}

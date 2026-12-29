/** The rules said back in plain words, so someone can check that their idea was understood. Built from the rules themselves, never from the original text. */
import { clock, show, type Distance, type Expr, type StrategyAst } from "./lang/ast";

export interface Explained { label: string; text: string }
const OP: Partial<Record<string, string>> = { ">": "is above", "<": "is below", ">=": "is at or above", "<=": "is at or below", "==": "equals", "!=": "is not", crossUp: "crosses above", crossDown: "crosses below", and: "and", or: "or" };
const SES: Record<string, string> = { london: "London", newyork: "New York", asia: "Asia" }, DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const list = (a: string[], word = "and") => (a.length > 1 ? `${a.slice(0, -1).join(", ")} ${word} ${a.at(-1)}` : a[0] ?? "");

function words(e: Expr, lets: Map<string, Expr>): string {
  const w = (x: Expr) => words(x, lets), n = (x: Expr | undefined, or: string) => (x ? show(x) : or);
  switch (e.k) {
    case "num": return String(e.v);
    case "name": { const x = lets.get(e.name); return x ? w(x) : e.name === "close" ? "price" : e.name === "volume" ? "volume" : `the bar's ${e.name}`; }
    case "neg": return `minus ${w(e.e)}`;
    case "not": return `not (${w(e.e)})`;
    case "prev": { const x = e.e.k === "name" ? lets.get(e.e.name) ?? e.e : e.e; return x.k === "call" && /^(highest|lowest)$/.test(x.fn) && e.n === 1 ? w(x) : `${w(e.e)} ${e.n === 1 ? "one bar" : `${e.n} bars`} earlier`; }
    case "on": return `${w(e.e)} on the ${e.tf} chart`;
    case "bin": {
      const o = OP[e.op];
      // Comparisons and logic read as words, arithmetic as a sum.
      if (!o) return `${w(e.l)} ${e.op} ${w(e.r)}`;
      const inner = (x: Expr) => (e.op === "and" && x.k === "bin" && x.op === "or" ? `(${w(x)})` : w(x));
      return `${inner(e.l)} ${o} ${inner(e.r)}`;
    }
    case "call": {
      const a = e.args, src = (x?: Expr) => (!x || (x.k === "name" && x.name === "close") || x.k === "num" ? "" : ` of ${w(x)}`), len = (i: number, or: string) => n(a.filter((x) => x.k === "num")[i], or);
      switch (e.fn) {
        case "ema": case "sma": case "wma": case "rma": return `the ${len(0, "")} ${e.fn.toUpperCase()}${src(a[0])}`;
        case "rsi": return `RSI(${len(0, "14")})`; case "adx": return `ADX(${len(0, "14")})`; case "atr": return `ATR(${len(0, "14")})`;
        case "highest": case "lowest": { const up = e.fn === "highest", f = a[0]?.k === "name" ? a[0].name : ""; return `the ${up ? "highest" : "lowest"} ${f === "high" || f === "low" || f === "close" ? f : w(a[0])} of the last ${n(a[1], "")} bars`; }
        case "macd": return "MACD"; case "macd_signal": return "its signal line"; case "macd_hist": return "the MACD histogram";
        case "bb_upper": return "the upper Bollinger band"; case "bb_lower": return "the lower Bollinger band";
        case "vwap": return "VWAP"; case "supertrend": return "the Supertrend line"; case "supertrend_dir": return "Supertrend direction";
        case "prev_day_high": return "yesterday's high"; case "prev_day_low": return "yesterday's low"; case "prev_day_close": return "yesterday's close"; case "day_open": return "today's open";
        case "range_high": case "range_low": return `the ${e.fn === "range_high" ? "high" : "low"} from ${a[0]?.k === "num" ? clock(a[0].v) : ""} to ${a[1]?.k === "num" ? clock(a[1].v) : ""} ${({ newyork: "New York", london: "London", tokyo: "Tokyo" } as Record<string, string>)[show(a[2] ?? { k: "name", name: "UTC", at: e.at })] ?? "UTC"} time`;
        default: return show(e);
      }
    }
  }
}
/** Four comparisons that together are a pattern with a name. */
const ENGULF = (["bullish", "bearish"] as const).map((n) => ({ n, parts: n === "bullish" ? ["close > open", "close[1] < open[1]", "close > open[1]", "open <= close[1]"] : ["close < open", "close[1] > open[1]", "close < open[1]", "open >= close[1]"] }));
function when(e: Expr, lets: Map<string, Expr>): string {
  const all: Expr[] = [], split = (x: Expr) => { if (x.k === "bin" && x.op === "and") { split(x.l); split(x.r); } else all.push(x); }; split(e);
  const code = all.map((x) => show(x)), hit = ENGULF.find((p) => p.parts.every((y) => code.includes(y))); if (!hit) return `when ${words(e, lets)}`;
  return `when ${[`a ${hit.n} engulfing candle closes`, ...all.filter((_, i) => !hit.parts.includes(code[i])).map((x) => (x.k === "bin" && x.op === "or" ? `(${words(x, lets)})` : words(x, lets)))].join(" and ")}`;
}
function away(d: Distance, lets: Map<string, Expr>, side?: "long" | "short"): string {
  const times = (e: Expr): string => (e.k === "bin" && e.op === "*" ? (e.l.k === "num" ? `${e.l.v} times ${words(e.r, lets)}` : e.r.k === "num" ? `${e.r.v} times ${words(e.l, lets)}` : words(e, lets)) : words(e, lets));
  switch (d.k) {
    case "price": return `${times(d.e)} away`;
    case "pct": return `${d.v}% away`;
    case "r": return `${d.v} times the stop distance`;
    case "level": { const e = side ? d[side] : undefined; return e ? `at ${words(e, lets)}` : list([d.long && `at ${words(d.long, lets)} for buys`, d.short && `at ${words(d.short, lets)} for sells`].filter((x): x is string => !!x)); }
  }
}
export function explain(a: StrategyAst): Explained[] {
  const lets = new Map(a.lets.map((l) => [l.name, l.e])), out: Explained[] = [], say = (label: string, text: string) => out.push({ label, text }), pct = (x: number) => `${Math.round(x * 100)}%`;
  if (a.long) say("Buy", when(a.long, lets));
  if (a.short) say("Sell", when(a.short, lets));
  if (a.exitLong) say("Close buys early", when(a.exitLong, lets));
  if (a.exitShort) say("Close sells early", when(a.exitShort, lets));
  if (a.stop) say("Stop loss", away(a.stop, lets));
  say("Take profit", a.target ? away(a.target, lets) : a.trail ? "none, the trailing stop decides" : "none");
  for (const l of a.legs) say(l.kind === "take" ? "Bank part" : "Add", `${pct(l.part)} of the trade at ${l.atR} times the stop distance ${l.atR < 0 ? "against you" : "in profit"}`);
  if (a.breakevenR) say("Move stop to entry", `once ${a.breakevenR} times the stop distance in profit`);
  if (a.trail) say("Trailing stop", `${away(a.trail.dist, lets).replace(/ away$/, " behind the best price")}${a.trail.afterR ? `, after ${a.trail.afterR} times the stop distance in profit` : ""}`);
  const hours = [a.sessions.length ? `in the ${list(a.sessions.map((s) => SES[s] ?? s))} session${a.sessions.length > 1 ? "s" : ""}` : "", a.window ? `from ${clock(a.window.from)} to ${clock(a.window.to)} ${({ newyork: "New York", london: "London", tokyo: "Tokyo" } as Record<string, string>)[a.window.zone] ?? "UTC"} time` : "", a.days.length ? `on ${list(a.days.map((d) => DAYS[d]))}` : ""].filter(Boolean);
  if (hours.length) say("Only trades", hours.join(", "));
  if (a.maxTradesPerDay) say("At most", `${a.maxTradesPerDay} ${a.maxTradesPerDay === 1 ? "trade" : "trades"} a day`);
  if (a.maxBars) say("Time limit", `closes after ${a.maxBars} bars`);
  if (a.closeAtSessionEnd) say("End of session", "closes any open trade");
  if (a.avoidNews) say("News", `no new trades within ${a.avoidNews} minutes of major news${a.closeBeforeNews ? ", and open trades close first" : ""}`);
  say("Risk", `${a.riskPct}% of the account per trade, fees and slippage included`);
  return out;
}

const COINS: Record<string, string> = { btc: "BTC", bitcoin: "BTC", eth: "ETH", ethereum: "ETH", ether: "ETH", sol: "SOL", solana: "SOL", xrp: "XRP", ripple: "XRP", bnb: "BNB", doge: "DOGE", dogecoin: "DOGE", ada: "ADA", cardano: "ADA", ltc: "LTC", litecoin: "LTC", avax: "AVAX", link: "LINK", chainlink: "LINK" };
/** The market and chart named in a description, and the text without the chart phrase. Only clear mentions count. */
export function readMarket(text: string): { coin: string | null; tf: "1m" | "5m" | "15m" | "30m" | "1h" | "4h" | "1d" | null; rest: string } {
  const c = /\b(btc|bitcoin|eth|ethereum|ether|solana|sol|xrp|ripple|bnb|dogecoin|doge|ada|cardano|litecoin|ltc|avax|chainlink)(?:[/-]?usdt?)?\b/i.exec(text);
  const t = /\b(?:on\s+|using\s+|use\s+|trade\s+)?(?:the\s+|an?\s+)?(?:(\d+)[\s-]?(m|min|mins|minutes?|h|hr|hours?|d|days?)|(hourly|daily))[\s-]*(?:chart|time\s?frame|tf|candles?\s+chart)\b/i.exec(text);
  let tf: string | null = null;
  // "above the 200 EMA on the 4h chart" is about that average, not about the chart being traded.
  const about = t && /(?:ema|sma|wma|ma|average|rsi|trend|macd|adx|vwap)\s*$/i.test(text.slice(0, t.index).replace(/\bon\s*$/i, ""));
  if (t && !about) tf = t[3] ? (/hour/i.test(t[3]) ? "1h" : "1d") : `${t[1]}${t[2][0].toLowerCase()}`;
  const ok = tf !== null && ["1m", "5m", "15m", "30m", "1h", "4h", "1d"].includes(tf);
  return { coin: c ? COINS[c[1].toLowerCase()] ?? null : null, tf: ok ? (tf as "1m") : null, rest: ok ? `${text.slice(0, t!.index)} ${text.slice(t!.index + t![0].length)}`.replace(/\s+/g, " ").trim() : text };
}

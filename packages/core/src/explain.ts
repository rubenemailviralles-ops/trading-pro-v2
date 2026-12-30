/** The rules said back in plain words, so someone can check that their idea was understood. Built from the rules themselves, never from the original text. */
import { FUNCTIONS } from "./lang/functions";
import { isSmart } from "./translate/smart";
import { clock, show, type Distance, type Expr, type StrategyAst } from "./lang/ast";

export interface Explained { label: string; text: string }
const OP: Partial<Record<string, string>> = { ">": "is above", "<": "is below", ">=": "is at or above", "<=": "is at or below", "==": "equals", "!=": "is not", crossUp: "crosses above", crossDown: "crosses below", and: "and", or: "or" };
const SES: Record<string, string> = { london: "London", newyork: "New York", asia: "Asia" }, DAYS = ["Sunday", "Monday", "Tuesday", "Wednesday", "Thursday", "Friday", "Saturday"];
const list = (a: string[], word = "and") => (a.length > 1 ? `${a.slice(0, -1).join(", ")} ${word} ${a.at(-1)}` : a[0] ?? "");

/** The name at the start of a function's description. */
const title = (doc: string) => { const t = doc.split(/[.,:(]/)[0].trim(); return /^[A-Z]{2}|^[A-Z][a-z]+'s|^[A-Z]\w* [%A-Z]/.test(t) ? t : t[0].toLowerCase() + t.slice(1); };
/** Is this "price is inside the zone", written as two comparisons with its edges? Then one phrase says it. */
function zoneOf(l: Expr, r: Expr, lets: Map<string, Expr>): string | null {
  const edge = (x: Expr): string => { let y = x; for (;;) { if (y.k === "name" && lets.has(y.name)) y = lets.get(y.name)!; else if (y.k === "on" || y.k === "prev") y = y.e; else break; } return y.k === "call" ? y.fn : ""; };
  if (l.k !== "bin" || r.k !== "bin") return null;
  const m = /^(bull|bear)_(fvg|ob)_/.exec(edge(l.r)), k = /^(bull|bear)_(fvg|ob)_/.exec(edge(r.r)); if (!m || !k || m[0] !== k[0]) return null;
  let t = l.r; while (t.k === "name" && lets.has(t.name)) t = lets.get(t.name)!;
  return `price comes back into the ${m[1]}ish ${m[2] === "ob" ? "order block" : "fair value gap"}${t.k === "on" ? ` on the ${t.tf} chart` : ""}`;
}
/** Touching a line and closing on the right side of it. */
function touchOf(l: Expr, r: Expr, w: (e: Expr) => string): string | null {
  if (l.k !== "bin" || r.k !== "bin" || l.l.k !== "name" || r.l.k !== "name" || r.l.name !== "close") return null;
  const up = l.op === "<=" && l.l.name === "low" && r.op === ">"; if (!up && !(l.op === ">=" && l.l.name === "high" && r.op === "<")) return null;
  const a = w(l.r), b = w(r.r); return `price touches ${a} and closes ${a === b ? `back ${up ? "above" : "below"} it` : `${up ? "above" : "below"} ${b}`}`;
}
function words(e: Expr, lets: Map<string, Expr>): string {
  const w = (x: Expr) => words(x, lets), n = (x: Expr | undefined, or: string) => (x ? show(x) : or);
  switch (e.k) {
    case "num": return String(e.v);
    case "name": { const x = lets.get(e.name); if (x && /^(long|short)_middle/.test(e.name)) return "the middle of the move (50%)"; return x ? w(x) : e.name === "close" ? "price" : e.name === "volume" ? "volume" : `the bar's ${e.name}`; }
    case "neg": return `minus ${w(e.e)}`;
    case "not": return `not (${w(e.e)})`;
    case "prev": { const x = e.e.k === "name" ? lets.get(e.e.name) ?? e.e : e.e; return x.k === "call" && /^(highest|lowest)$/.test(x.fn) && e.n === 1 ? w(x) : `${w(e.e)} ${e.n === 1 ? "one bar" : `${e.n} bars`} earlier`; }
    case "on": return `${w(e.e)} on the ${e.tf} chart`;
    case "bin": {
      const o = OP[e.op];
      // Comparisons and logic read as words, arithmetic as a sum.
      if (!o) return `${w(e.l)} ${e.op} ${w(e.r)}`;
      if (e.op === "and") {
        const parts: Expr[] = [], split = (x: Expr) => { if (x.k === "bin" && x.op === "and") { split(x.l); split(x.r); } else parts.push(x); }; split(e);
        const join = (x: Expr) => (x.k === "bin" && x.op === "or" ? `(${w(x)})` : w(x)), out: string[] = []; let joined = false;
        for (let i = 0; i < parts.length; i++) {
          const a = parts[i], b = parts[i + 1], pair = b && (zoneOf(a, b, lets) ?? touchOf(a, b, w));
          if (pair) { out.push(pair); i++; joined = true; }
          // "The gap formed after the sweep" is part of what the zone is, not a separate condition.
          else if (!(joined && a.k === "prev" && a.e.k === "call" && a.e.fn === "within")) out.push(join(a));
        }
        if (joined) return out.join(" and ");
      }
      { const x = e.l.k === "name" ? lets.get(e.l.name) ?? e.l : e.l; if (x.k === "call" && x.fn === "michaels_trend" && show(e.r) === "0") return `Michael's Bands ${/cross/.test(e.op) ? "turn" : "are"} ${/Up|>/.test(e.op) ? "green" : "red"}`; }
      // Several levels swept in the same way are one list.
      if (e.op === "or") {
        const parts: Expr[] = [], split = (x: Expr) => { if (x.k === "bin" && x.op === "or") { split(x.l); split(x.r); } else parts.push(x); }; split(e);
        const f = parts[0]; if (parts.length > 1 && f.k === "call" && /^sweep_/.test(f.fn) && parts.every((x) => x.k === "call" && x.fn === f.fn)) return `price sweeps ${list(parts.map((x) => w((x as typeof f).args[0])), "or")} and closes back ${f.fn === "sweep_low" ? "above" : "below"} it`;
      }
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
        case "range_high": case "range_low": if (show(e).endsWith("(00:00, 07:00, utc)")) return `the Asia ${e.fn.slice(6)}`; if (/08:00, 12:00, (london|newyork)/.test(show(e))) return `the ${show(e).includes("london") ? "London" : "New York"} ${e.fn.slice(6)}`; return `the ${e.fn === "range_high" ? "high" : "low"} from ${a[0]?.k === "num" ? clock(a[0].v) : ""} to ${a[1]?.k === "num" ? clock(a[1].v) : ""} ${({ newyork: "New York", london: "London", tokyo: "Tokyo" } as Record<string, string>)[show(a[2] ?? { k: "name", name: "UTC", at: e.at })] ?? "UTC"} time`;
        case "bb_mid": return "the middle Bollinger band";
        case "michaels_fast": case "michaels_slow": case "michaels_top": case "michaels_bottom": return `the ${{ fast: "fast line", slow: "slow line", top: "top", bottom: "bottom" }[e.fn.slice(9)]} of Michael's Bands`;
        case "michaels_trend": return "the colour of Michael's Bands (1 green, -1 red)";
        case "swing_high": case "swing_low": return `the last swing ${e.fn.slice(6)}`;
        case "line": return "the trend line you drew"; case "level": return `the level you drew at ${n(a[1], "")}`; case "avwap": return "the anchored VWAP you placed"; case "after": return `it is after ${show(e).slice(7, -2)}`;
        case "sweep_low": return `price sweeps ${w(a[0])} and closes back above it`; case "sweep_high": return `price sweeps ${w(a[0])} and closes back below it`;
        case "bos_up": return "structure breaks upward"; case "bos_down": return "structure breaks downward";
        case "inverse_fvg_up": return "a bearish fair value gap is closed above (inverse FVG)"; case "inverse_fvg_down": return "a bullish fair value gap is closed below (inverse FVG)";
        case "new_bull_fvg": return "a bullish fair value gap forms"; case "new_bear_fvg": return "a bearish fair value gap forms";
        case "in_bull_fvg": return "price comes back into a bullish fair value gap"; case "in_bear_fvg": return "price comes back into a bearish fair value gap"; case "in_bull_ob": return "price comes back into a bullish order block"; case "in_bear_ob": return "price comes back into a bearish order block";
        case "bull_fvg_top": case "bull_fvg_bottom": case "bear_fvg_top": case "bear_fvg_bottom": case "bull_ob_top": case "bull_ob_bottom": case "bear_ob_top": case "bear_ob_bottom": { const [d, z, p] = e.fn.split("_"); return `the ${p} of the ${d}ish ${z === "ob" ? "order block" : "fair value gap"}`; }
        case "followed": return `${w(a[0])}, then ${w(a[1])}`; case "first_since": return w(a[1]);
        case "lowest_since": return "the lowest point since the sweep"; case "highest_since": return "the highest point since the sweep";
        case "next_up": case "next_down": { const all: string[] = [], flat = (x: Expr) => { if (x.k === "call" && x.fn === e.fn) x.args.forEach(flat); else all.push(w(x)); }; flat(e); return `the nearest ${e.fn === "next_up" ? "above" : "below"} price of ${list([...new Set(all)])}`; }
        case "within": return `${w(a[0])} in the last ${n(a[1], "")} bars`; case "rising": case "falling": return `${w(a[0])} has been ${e.fn} for ${n(a[1], "1")} ${n(a[1], "1") === "1" ? "bar" : "bars"}`;
        default: { const d = FUNCTIONS[e.fn], nums = a.filter((x) => x.k === "num").map((x) => show(x)); return `${/^[A-Z]{2}|^[A-Z][a-z]+'s|^[A-Z]\w* [%A-Z]/.test(d.doc) ? "" : "the "}${title(d.doc)}${nums.length ? `(${nums.join(", ")})` : ""}`; }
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
    case "level": { const beyond = (e: Expr) => (e.k === "bin" && /[+-]/.test(e.op) && show(e.r) === "0.1 * atr(14)" ? `just beyond ${words(e.l, lets)}` : `at ${words(e, lets)}`), e = side ? d[side] : undefined; return e ? beyond(e) : list([d.long && `${beyond(d.long)} for buys`, d.short && `${beyond(d.short)} for sells`].filter((x): x is string => !!x)); }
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
  // Told in steps, the timeframes belong to the steps.
  if (isSmart(text)) return { coin: c ? COINS[c[1].toLowerCase()] ?? null : null, tf: null, rest: text };
  const t = /\b(?:on\s+|using\s+|use\s+|trade\s+)?(?:the\s+|an?\s+)?(?:(\d+)[\s-]?(m|min|mins|minutes?|h|hr|hours?|d|days?)|(hourly|daily))[\s-]*(?:chart|time\s?frame|tf|candles?\s+chart)\b/i.exec(text);
  let tf: string | null = null;
  // "above the 200 EMA on the 4h chart" is about that average, not about the chart being traded.
  const about = t && /(?:ema|sma|wma|ma|average|rsi|trend|macd|adx|vwap)\s*$/i.test(text.slice(0, t.index).replace(/\bon\s*$/i, ""));
  if (t && !about) tf = t[3] ? (/hour/i.test(t[3]) ? "1h" : "1d") : `${t[1]}${t[2][0].toLowerCase()}`;
  const ok = tf !== null && ["1m", "5m", "15m", "30m", "1h", "4h", "1d"].includes(tf);
  return { coin: c ? COINS[c[1].toLowerCase()] ?? null : null, tf: ok ? (tf as "1m") : null, rest: ok ? `${text.slice(0, t!.index)} ${text.slice(t!.index + t![0].length)}`.replace(/\s+/g, " ").trim() : text };
}

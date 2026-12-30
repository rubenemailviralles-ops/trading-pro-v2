/** Exports a strategy as a MetaTrader 5 Expert Advisor (MQL5 source). */
import { firstShare } from "../engine/position";
import { NEWS, NEWS_TO, type NewsRegion } from "../news";
import type { Session, Zone } from "../time";
import { tfToMs, type Timeframe } from "../types";
import { show, type BinOp, type Distance, type Expr, type StrategyAst } from "./ast";
import { expandAst } from "./expand";
import { FUNCTIONS } from "./functions";
import { LIB, TRADER } from "./mql5-lib";

const ZONE: Record<Zone, number> = { utc: 0, london: 1, newyork: 2, tokyo: 3 };
const HOURS: Record<Session, [Zone, number, number]> = { asia: ["tokyo", 540, 1080], london: ["london", 480, 1020], newyork: ["newyork", 480, 1020] };
const OPS: Record<BinOp, string> = { "+": "ADD", "-": "SUB", "*": "MUL", "/": "DIV", ">": "GT", "<": "LT", ">=": "GE", "<=": "LE", "==": "EQ", "!=": "NE", and: "AND", or: "OR", crossUp: "UP", crossDown: "DOWN" };
const PERIOD: Record<Timeframe, string> = { "1m": "PERIOD_M1", "5m": "PERIOD_M5", "15m": "PERIOD_M15", "30m": "PERIOD_M30", "1h": "PERIOD_H1", "4h": "PERIOD_H1", "1d": "PERIOD_H1" };
const num = (v: number) => (Number.isInteger(v) ? `${v}.0` : String(v).includes("e") ? v.toFixed(12) : String(v));

export function toMql5(rules: StrategyAst, tf: Timeframe, warmup: number): string {
  const ast = expandAst(rules);
  const lets = new Map(ast.lets.map((l) => [l.name, l.e])), body: string[] = [], known = new Map<string, string>(), series = new Map<string, string>([["", "s"]]), globals: string[] = [];
  let count = 0;
  const base = tfToMs(tf) / 1000;
  /** Emits the statements that fill an array with this expression, once, and returns the array's name. */
  function arr(e: Expr, ctx = ""): string {
    if (e.k === "name" && lets.has(e.name)) return arr(lets.get(e.name)!, ctx);
    const key = `${ctx}|${expand(e)}`, old = known.get(key), s = series.get(ctx)!;
    if (old) return old;
    if (e.k === "name") { const own: Record<string, string> = { open: "o", high: "h", low: "l", close: "c", volume: "v" }; if (own[e.name]) return `${s}.${own[e.name]}`; }
    const line = (make: (out: string) => string) => { const n = `a${++count}`; known.set(key, n); body.push(`double ${n}[];`, make(n)); return n; };
    switch (e.k) {
      case "num": return line((o) => `Const(${num(e.v)}, ${s}.n, ${o});`);
      case "name": return line((o) => `Mean(${s}, ${e.name === "hlc3"}, ${o});`);
      case "neg": { const a = arr(e.e, ctx); return line((o) => `Neg(${a}, ${s}.n, ${o});`); }
      case "not": { const a = arr(e.e, ctx); return line((o) => `Not(${a}, ${s}.n, ${o});`); }
      case "prev": { const a = arr(e.e, ctx); return line((o) => `Prev(${a}, ${s}.n, ${e.n}, ${o});`); }
      case "bin": { const a = arr(e.l, ctx), b = arr(e.r, ctx); return line((o) => `Bin(OP_${OPS[e.op]}, ${a}, ${b}, ${s}.n, ${o});`); }
      case "on": {
        const sec = tfToMs(e.tf) / 1000;
        if (sec === (ctx ? tfToMs(ctx) / 1000 : base)) return arr(e.e, ctx);
        const into = e.tf;
        if (!series.has(into)) { series.set(into, `s${sec}`); body.push(`Series s${sec};`, `int i${sec}[];`, `Resample(s, ${sec}, s${sec}, i${sec});`); }
        const a = arr(e.e, into);
        return line((o) => `Pull(${a}, i${sec}, ${s}.n, ${o});`);
      }
      case "call": return call(e.fn, e.args, ctx, s, line);
    }
  }
  const expand = (e: Expr): string => show(sub(e));
  const sub = (e: Expr): Expr => { switch (e.k) { case "num": return e; case "name": return lets.has(e.name) ? sub(lets.get(e.name)!) : e; case "call": return { ...e, args: e.args.map(sub) }; case "bin": return { ...e, l: sub(e.l), r: sub(e.r) }; default: return { ...e, e: sub(e.e) }; } };
  function call(fn: string, args: Expr[], ctx: string, s: string, line: (make: (out: string) => string) => string): string {
    const kinds = FUNCTIONS[fn].args, a = args.map((x, i) => (kinds[i] === "src" || kinds[i] === "cond" ? arr(x, ctx) : x.k === "num" ? (kinds[i] === "num" || kinds[i] === "val" ? num(x.v) : kinds[i] === "time" ? String(Math.round(x.v / 1000)) : String(x.v)) : String(ZONE[(x as { name: Zone }).name])));
    const src = (name: string, ...rest: string[]) => line((o) => `${name}(${[a[0], `${s}.n`, ...a.slice(1), ...rest].join(", ")}, ${o});`), bars = (name: string, ...rest: string[]) => line((o) => `${name}(${[s, ...rest].join(", ")}, ${o});`);
    switch (fn) {
      case "sma": case "ema": case "wma": case "rma": case "rsi": case "stdev": case "highest": case "lowest": case "change": case "roc": case "within": return src(fn[0].toUpperCase() + fn.slice(1));
      case "atr": return bars("Atr", a[0]);
      case "macd": return src("MacdLine"); case "macd_signal": return src("MacdSignal"); case "macd_hist": return src("MacdHist");
      case "bb_upper": return src("Band"); case "bb_lower": return line((o) => `Band(${a[0]}, ${s}.n, ${a[1]}, -${a[2]}, ${o});`);
      case "stoch_k": return bars("StochK", ...a); case "stoch_d": return bars("StochD", ...a);
      case "adx": return bars("Dmi", a[0], "0"); case "plus_di": return bars("Dmi", a[0], "1"); case "minus_di": return bars("Dmi", a[0], "2");
      case "supertrend": return bars("Supertrend", ...a, "false"); case "supertrend_dir": return bars("Supertrend", ...a, "true");
      case "vwap": return bars("Vwap");
      case "prev_day_high": return bars("DayLevel", "0"); case "prev_day_low": return bars("DayLevel", "1"); case "prev_day_close": return bars("DayLevel", "2"); case "day_open": return bars("DayLevel", "3");
      case "range_high": return bars("WindowRange", ...a, "true"); case "range_low": return bars("WindowRange", ...a, "false");
      case "abs": return src("Abs");
      case "min": case "max": return line((o) => `Pick(${a[0]}, ${a[1]}, ${s}.n, ${fn === "max"}, ${o});`);
      case "rising": return line((o) => `Streak(${a[0]}, ${s}.n, ${a[1]}, 1, ${o});`); case "falling": return line((o) => `Streak(${a[0]}, ${s}.n, ${a[1]}, -1, ${o});`);
      case "iff": return line((o) => `Iff(${a[0]}, ${a[1]}, ${a[2]}, ${s}.n, ${o});`);
      case "cum": return src("Cum"); case "sqrt": return src("Curve", "0"); case "log": return src("Curve", "1"); case "exp": return src("Curve", "2"); case "atan": return src("Curve", "3");
      case "day_sum": return bars("DaySum", ...a); case "same_time_avg": return bars("SameTime", ...a); case "bar_number": return line((o) => `BarNumber(${s}.n, ${o});`);
      case "meandev": return src("MeanDev"); case "linreg": return src("LinReg"); case "percentrank": return src("PercentRank"); case "percentile": return src("Percentile"); case "updown": return src("UpDown"); case "rci": return src("Rci"); case "kama": return src("Kama"); case "mcginley": return src("McGinley");
      case "correlation": return line((o) => `Correl(${a[0]}, ${a[1]}, ${s}.n, ${a[2]}, ${o});`);
      case "high_age": return src("Age", "1"); case "low_age": return src("Age", "-1");
      case "alma": return line((o) => `Weighted(${a[0]}, ${s}.n, ${a[1]}, 0, ${a[2]}, ${a[3]}, ${o});`); case "hamming": return src("Weighted", "1", "0.0", "1.0");
      case "fisher": return bars("Fisher", ...a); case "psar": return bars("Psar", ...a); case "volatility_stop": return bars("VolStop", ...a);
      case "swing_high": case "swing_low": case "auto_resistance": case "auto_support": { const up = /high|resistance/.test(fn); return line((o) => `${fn.startsWith("swing") ? "Swing" : "TrendLine"}(${s}.${up ? "h" : "l"}, ${s}.n, ${a[0]}, ${a[1]}, ${up ? 1 : -1}, ${o});`); }
      case "bull_divergence": return bars("Diverge", ...a, "-1"); case "bear_divergence": return bars("Diverge", ...a, "1");
      case "zigzag_high": return bars("ZigZag", a[0], "1"); case "zigzag_low": return bars("ZigZag", a[0], "-1"); case "zigzag_dir": return bars("ZigZag", a[0], "0");
      case "bull_fvg_top": return bars("Gaps", a[0], "0"); case "bull_fvg_bottom": return bars("Gaps", a[0], "1"); case "bear_fvg_top": return bars("Gaps", a[0], "2"); case "bear_fvg_bottom": return bars("Gaps", a[0], "3"); case "new_bull_fvg": return bars("Gaps", a[0], "4"); case "new_bear_fvg": return bars("Gaps", a[0], "5"); case "inverse_fvg_up": return bars("Gaps", a[0], "6"); case "inverse_fvg_down": return bars("Gaps", a[0], "7");
      case "bull_ob_top": return bars("Blocks", ...a, "0"); case "bull_ob_bottom": return bars("Blocks", ...a, "1"); case "bear_ob_top": return bars("Blocks", ...a, "2"); case "bear_ob_bottom": return bars("Blocks", ...a, "3");
      case "value_when": return line((o) => `ValueWhen(${a[0]}, ${a[1]}, ${s}.n, ${o});`); case "first_since": return line((o) => `FirstSince(${a[0]}, ${a[1]}, ${s}.n, ${o});`);
      case "lowest_since": case "highest_since": return line((o) => `Since(${a[0]}, ${a[1]}, ${s}.n, ${fn === "highest_since" ? 1 : -1}, ${o});`);
      case "next_up": return bars("NextLevel", ...a, "1"); case "next_down": return bars("NextLevel", ...a, "-1");
      case "line": return bars("Drawn", ...a); case "level": return bars("Drawn", a[0], a[1], a[0], a[1], "0"); case "after": return bars("After", a[0]); case "avwap": return bars("AnchoredVwap", a[0]);
      // A new function in the language must be ported before it can be exported.
      default: throw new Error(`"${fn}" can't be exported to MetaTrader yet`);
    }
  }
  // Each rule ends up in a global array, read at the last finished bar.
  const keep = (name: string, e: Expr | undefined) => { if (!e) return false; globals.push(`double ${name}[];`); const a = arr(e); body.push(`ArrayResize(${name}, s.n);`, `for(int i = 0; i < s.n; i++) ${name}[i] = ${a}[i];`); return true; };
  const rule = (name: string, e: Expr | undefined) => (keep(name, e) ? `${name}[i] == 1` : "false");
  const long = rule("r_long", ast.long), short = rule("r_short", ast.short), exitLong = rule("r_exitLong", ast.exitLong), exitShort = rule("r_exitShort", ast.exitShort);
  const dist = (name: string, d: Distance | undefined, favourable: boolean): string => {
    if (!d) return "return NA;";
    switch (d.k) {
      case "price": keep(name, d.e); return `return ${name}[i];`;
      case "pct": return `return entry * ${num(d.v)} / 100;`;
      case "r": return `return risk * ${num(d.v)};`;
      case "level": {
        const l = keep(`${name}L`, d.long), s = keep(`${name}S`, d.short), f = (n: string, sign: string) => `return Ok(${n}[i]) ? ${sign}(${n}[i] - entry) : NA;`;
        return `if(side > 0) { ${l ? f(`${name}L`, favourable ? "" : "-") : "return NA;"} } ${s ? f(`${name}S`, favourable ? "-" : "") : "return NA;"}`;
      }
    }
  };
  const stop = dist("d_stop", ast.stop, false), target = dist("d_target", ast.target, true), trail = dist("d_trail", ast.trail?.dist, true);
  const hours: string[] = [];
  if (ast.sessions.length) hours.push(`(${ast.sessions.map((s) => { const [z, f, t] = HOURS[s]; return `InSession(${ZONE[z]}, ${f}, ${t}, t)`; }).join(" || ")})`);
  if (ast.window) hours.push(`InWindow(MinuteOfDay(${ZONE[ast.window.zone]}, t), ${ast.window.from}, ${ast.window.to})`);
  if (ast.days.length) { const z = ZONE[ast.window?.zone ?? "utc"]; hours.push(`(${ast.days.map((d) => `Weekday(t + ZoneOffset(${z}, t)) == ${d}`).join(" || ")})`); }

  const wantsNews = !!ast.avoidNews || ast.closeBeforeNews, legs = [...ast.legs].sort((a, b) => Math.abs(a.atR) - Math.abs(b.atR));
  const code = (r: NewsRegion) => ({ us: 1, eu: 2, uk: 4, jp: 8 })[r];
  const chunks = (xs: string[], n: number) => Array.from({ length: Math.ceil(xs.length / n) }, (_, i) => `   ${xs.slice(i * n, (i + 1) * n).join(", ")}`).join(",\n");
  const news = wantsNews ? [
    "//--- News times in UTC, from the central banks and statistics offices. The app's own list, so the tester has it too.",
    `long g_newsAt[] =\n  {\n${chunks(NEWS.map((e) => String(e.t / 1000)), 10)}\n  };`,
    "// Whose news: 1 US, 2 euro area, 4 UK, 8 Japan. Bank of Japan decisions have a three-hour window instead of a time.",
    `int g_newsOf[] =\n  {\n${chunks(NEWS.map((e) => String(code(e.region))), 40)}\n  };`,
    "int NewsMask()", "  {", "   string s = _Symbol;", "   StringToUpper(s);", "   int m = 1;",
    ...([[2, ["EUR", "DE30", "DE40", "GER30", "GER40", "DAX", "EU50", "STOXX", "FRA40", "FR40", "ESP35", "IT40"]], [4, ["GBP", "UK100", "FTSE"]], [8, ["JPY", "JP225", "JPN225", "NIKKEI", "NI225"]]] as const).map(([bit, names]) => `   if(${names.map((n) => `StringFind(s, "${n}") >= 0`).join(" || ")}) m += ${bit};`),
    "   return m;", "  }",
    "bool NearNews(long t, long pad)", "  {", "   int m = NewsMask();", "   for(int i = 0; i < ArraySize(g_newsAt); i++)", "      if((g_newsOf[i] & m) != 0 && t >= g_newsAt[i] - pad && t <= g_newsAt[i] + (g_newsOf[i] == 8 ? 10800 : 0) + pad) return true;", "   return false;", "  }",
    "bool NewsAhead(long t, long within)", "  {", "   int m = NewsMask();", "   for(int i = 0; i < ArraySize(g_newsAt); i++)", "      if((g_newsOf[i] & m) != 0 && g_newsAt[i] > t && g_newsAt[i] <= t + within) return true;", "   return false;", "  }",
  ] : ["bool NearNews(long t, long pad) { return false; }", "bool NewsAhead(long t, long within) { return false; }"];

  const title = ast.name.replace(/[^\x20-\x7e]/g, "?").replace(/["\\]/g, "'").slice(0, 60);
  // A stable number per strategy, so two EAs on one account never manage each other's trades.
  let magic = 7; for (const ch of ast.name + tf) magic = (magic * 31 + ch.charCodeAt(0)) % 900_000_000;
  const defs: [string, string][] = [["BASE_SEC", String(base)], ["SOURCE_SEC", String(Math.min(base, 3600))], ["SOURCE_TF", PERIOD[tf]], ["FIRST_SHARE", num(+firstShare(ast.legs).toFixed(8))], ["LEGS", String(legs.length)], ["HAS_TARGET", String(!!ast.target)], ["HAS_TRAIL", String(!!ast.trail)], ["TRAIL_AFTER_R", num(ast.trail?.afterR ?? 0)], ["BREAKEVEN_R", num(ast.breakevenR ?? 0)], ["MAX_BARS", String(ast.maxBars ?? 0)], ["MAX_TRADES", String(ast.maxTradesPerDay ?? 0)], ["CLOSE_AT_SESSION_END", String(ast.closeAtSessionEnd)], ["CLOSE_BEFORE_NEWS", String(ast.closeBeforeNews)], ["NEWS_PAD", String((ast.avoidNews ?? 0) * 60)]];
  return [
    "//+------------------------------------------------------------------+", `//| ${title}`, "//| Exported from Trading Pro for MetaTrader 5", "//+------------------------------------------------------------------+",
    `// Attach it to the market you tested. It always works on ${tf} bars, whatever the chart shows.`,
    "// It uses the broker's own prices and spread, so expect results close to the app's, not identical.",
    "// Run it in the Strategy Tester first, then on a demo account.",
    ...(wantsNews ? [`// The news list ends on 31 December ${new Date(NEWS_TO - 1).getUTCFullYear()}. Export again after that.`] : []),
    '#property copyright "Exported from Trading Pro"', '#property version   "1.00"', "#include <Trade/Trade.mqh>", "",
    "enum BROKER_CLOCK", "  {", "   CLOCK_NEWYORK = 0, // UTC+2, +3 in US summer (most forex brokers)", "   CLOCK_EUROPE = 1,  // UTC+2, +3 in European summer", "   CLOCK_FIXED = 2    // Always the same: use FixedOffsetHours", "  };",
    `input double RiskPercent = ${num(ast.riskPct)};         // Risk per trade, % of equity`, "input double DailyLossPercent = 0.0;    // Stop for the day after losing this %, 0 = off", "input BROKER_CLOCK BrokerClock = CLOCK_NEWYORK; // The broker's server clock",
    "input double FixedOffsetHours = 0.0;    // Hours ahead of UTC, for a fixed clock", `input long MagicNumber = ${100_000 + magic};       // Marks this EA's trades`, `input int HistoryBars = ${Math.max(500, Math.ceil(warmup * 1.3) + 60)};          // Bars read for the indicators`, "",
    ...defs.map(([k, v]) => `#define ${k} ${v}`),
    `double LEG_R[] = {${legs.length ? legs.map((l) => num(l.atR)).join(", ") : "0.0"}};`, `double LEG_PART[] = {${legs.length ? legs.map((l) => num(l.part)).join(", ") : "0.0"}};`, `bool LEG_ADD[] = {${legs.length ? legs.map((l) => String(l.kind === "add")).join(", ") : "false"}};`,
    LIB, "//--- The strategy", ...globals, "bool Rules(const Series &s)", "  {", ...body.map((l) => `   ${l}`), "   return true;", "  }",
    `bool LongRule(int i) { return ${long}; }`, `bool ShortRule(int i) { return ${short}; }`, `bool ExitRule(int side, int i) { return side > 0 ? ${exitLong} : ${exitShort}; }`,
    `double StopDistance(int side, int i, double entry) { double risk = 0; ${stop} }`, `double TargetDistance(int side, int i, double entry, double risk) { ${target} }`, `double TrailDistance(int side, int i, double entry, double risk) { ${trail} }`,
    `bool HoursOk(long t) { return ${hours.length ? hours.join(" && ") : "true"}; }`, ...news, TRADER,
  ].join("\n");
}

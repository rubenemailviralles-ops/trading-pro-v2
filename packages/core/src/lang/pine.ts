/** Exports a strategy as TradingView Pine Script v6. */
import type { Distance, Expr, StrategyAst } from "./ast";
import { firstShare } from "../engine/position";
import type { Session, Zone } from "../time";

const TZ: Record<Zone, string> = { utc: "Etc/UTC", london: "Europe/London", newyork: "America/New_York", tokyo: "Asia/Tokyo" };
const SES: Record<Session, [string, string]> = {
  asia: ["0900-1800:23456", TZ.tokyo], london: ["0800-1700:23456", TZ.london], newyork: ["0800-1700:23456", TZ.newyork],
};
const htf = (tf: string) => { const n = parseInt(tf), u = tf.at(-1); return u === "m" ? `${n}` : u === "h" ? `${n * 60}` : `${n}${u!.toUpperCase()}`; };
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}${String(m % 60).padStart(2, "0")}`;

export function toPine(ast: StrategyAst): string {
  const helpers = new Map<string, string>();
  const pre: string[] = [];
  // Pine wants some calls evaluated on every bar, so multi-output functions become their own lines.
  const tuple = (key: string, decl: string) => { if (!helpers.has(key)) { helpers.set(key, key); pre.push(decl); } };
  const names = new Set(ast.lets.map((l) => l.name));
  // Script variables may shadow Pine built-ins (atr, hour, time...), so every one gets a prefix.
  const v = (n: string) => (names.has(n) ? `v_${n}` : n);

  function px(e: Expr): string {
    switch (e.k) {
      case "num": return String(e.v);
      case "name": return v(e.name);
      case "neg": return `-(${px(e.e)})`;
      case "not": return `not (${px(e.e)})`;
      case "prev": return e.e.k === "name" ? `${px(e.e)}[${e.n}]` : `(${px(e.e)})[${e.n}]`;
      case "on": return `request.security(syminfo.tickerid, "${htf(e.tf)}", (${px(e.e)})[1], lookahead = barmerge.lookahead_on)`;
      case "bin":
        if (e.op === "crossUp") return `ta.crossover(${px(e.l)}, ${px(e.r)})`;
        if (e.op === "crossDown") return `ta.crossunder(${px(e.l)}, ${px(e.r)})`;
        return `(${px(e.l)} ${e.op} ${px(e.r)})`;
      case "call": return call(e.fn, e.args);
    }
  }
  function call(fn: string, args: Expr[]): string {
    const a = args.map(px);
    switch (fn) {
      case "macd": return `(ta.ema(${a[0]}, ${a[1]}) - ta.ema(${a[0]}, ${a[2]}))`;
      case "macd_signal": return `ta.ema(ta.ema(${a[0]}, ${a[1]}) - ta.ema(${a[0]}, ${a[2]}), ${a[3]})`;
      case "macd_hist": return `(${call("macd", args)} - ${call("macd_signal", args)})`;
      case "bb_upper": return `(ta.sma(${a[0]}, ${a[1]}) + ${a[2]} * ta.stdev(${a[0]}, ${a[1]}))`;
      case "bb_lower": return `(ta.sma(${a[0]}, ${a[1]}) - ${a[2]} * ta.stdev(${a[0]}, ${a[1]}))`;
      case "stoch_k": return `ta.sma(ta.stoch(close, high, low, ${a[0]}), ${a[1]})`;
      case "stoch_d": return `ta.sma(ta.sma(ta.stoch(close, high, low, ${a[0]}), ${a[1]}), ${a[2]})`;
      case "adx": case "plus_di": case "minus_di": {
        const id = `dmi${a[0]}`; tuple(id, `[${id}_plus, ${id}_minus, ${id}_adx] = ta.dmi(${a[0]}, ${a[0]})`);
        return `${id}_${fn === "adx" ? "adx" : fn === "plus_di" ? "plus" : "minus"}`;
      }
      case "supertrend": case "supertrend_dir": {
        const id = `st_${a.join("_").replace(/\./g, "p")}`; tuple(id, `[${id}_line, ${id}_dir] = ta.supertrend(${a[0]}, ${a[1]})`);
        // Pine reports a downtrend as +1, the opposite of this app.
        return fn === "supertrend" ? `${id}_line` : `(-${id}_dir)`;
      }
      case "vwap": return `ta.vwap(hlc3, timeframe.change("1D"))`;
      case "prev_day_high": case "prev_day_low": case "prev_day_close":
        return `request.security(syminfo.tickerid, "D", ${fn.slice(9)}[1], lookahead = barmerge.lookahead_on)`;
      case "day_open": return `request.security(syminfo.tickerid, "D", open, lookahead = barmerge.lookahead_on)`;
      case "range_high": case "range_low": {
        const [f, t, z] = args as unknown as [{ v: number }, { v: number }, { name: Zone }];
        const id = `rng_${hhmm(f.v)}_${hhmm(t.v)}_${z.name}`;
        if (!helpers.has(id)) {
          helpers.set(id, id);
          pre.push(
            `${id}_in = not na(time(timeframe.period, "${hhmm(f.v)}-${hhmm(t.v)}:1234567", "${TZ[z.name]}"))`,
            `var float ${id}_h = na`, `var float ${id}_l = na`,
            `if ${id}_in`,
            `    ${id}_h := ${id}_in[1] ? math.max(${id}_h, high) : high`,
            `    ${id}_l := ${id}_in[1] ? math.min(${id}_l, low) : low`,
          );
        }
        return `(${id}_in ? na : ${id}_${fn === "range_high" ? "h" : "l"})`;
      }
      case "abs": return `math.abs(${a[0]})`;
      case "min": case "max": return `math.${fn}(${a.join(", ")})`;
      case "rising": case "falling": return `ta.${fn}(${a.join(", ")})`;
      case "within": return `(nz(ta.barssince(${a[0]}), 1000000) < ${a[1]})`;
      default: return `ta.${fn}(${a.join(", ")})`;
    }
  }
  const dist = (d: Distance, side: "long" | "short"): string => {
    switch (d.k) {
      case "price": return px(d.e);
      case "pct": return `close * ${d.v} / 100`;
      case "r": return `risk * ${d.v}`;
      case "level": { const e = side === "long" ? d.long : d.short; return e ? `math.abs(close - ${px(e)})` : "na"; }
    }
  };

  const body: string[] = [];
  for (const l of ast.lets) body.push(`v_${l.name} = ${px(l.e)}`);
  const filters: string[] = [];
  if (ast.sessions.length) filters.push(`(${ast.sessions.map((s) => `not na(time_close(timeframe.period, "${SES[s][0]}", "${SES[s][1]}"))`).join(" or ")})`);
  if (ast.window) filters.push(`not na(time_close(timeframe.period, "${hhmm(ast.window.from)}-${hhmm(ast.window.to)}:1234567", "${TZ[ast.window.zone]}"))`);
  if (ast.days.length) filters.push(`(${ast.days.map((d) => `dayofweek(time_close, "${TZ[ast.window?.zone ?? "utc"]}") == ${d + 1}`).join(" or ")})`);
  body.push("", `inSession = ${filters.length ? filters.join(" and ") : "true"}`);
  body.push(`goLong = ${ast.long ? px(ast.long) : "false"}`, `goShort = ${ast.short ? px(ast.short) : "false"}`);
  if (ast.exitLong) body.push(`exitLong = ${px(ast.exitLong)}`);
  if (ast.exitShort) body.push(`exitShort = ${px(ast.exitShort)}`);
  const sides = (["long", "short"] as const).filter((s) => ast[s]);
  for (const s of sides) body.push(`${s}StopDist = ${dist(ast.stop!, s)}`);
  if (ast.trail) body.push(`trailDist = ${dist(ast.trail.dist, "long")}`);

  const takes = ast.legs.filter((l) => l.kind === "take"), adds = ast.legs.filter((l) => l.kind === "add"), w0 = firstShare(ast.legs);
  body.push("", "var float risk = na", "var float stopPx = na", "var float targetPx = na", "var float best = na", "var int tradesToday = 0", ...(ast.legs.length ? ["var float firstPx = na", "var float firstQty = na"] : []), ...adds.map((_, i) => `var bool added${i + 1} = false`),
    'if timeframe.change("1D")', "    tradesToday := 0",
    `canEnter = strategy.position_size == 0 and inSession${ast.maxTradesPerDay ? ` and tradesToday < ${ast.maxTradesPerDay}` : ""}`);
  for (const s of sides) {
    const S = s === "long" ? "Long" : "Short", up = s === "long" ? "+" : "-", dn = s === "long" ? "-" : "+";
    body.push("", `if canEnter and go${S} and not go${s === "long" ? "Short" : "Long"} and ${s}StopDist > 0`,
      `    risk := ${s}StopDist`, `    stopPx := close ${dn} risk`,
      `    targetPx := ${ast.target ? `close ${up} (${dist(ast.target, s)})` : "na"}`,
      "    best := close", "    tradesToday += 1",
      ...(ast.legs.length ? ["    firstPx := close", `    firstQty := strategy.equity * ${ast.riskPct} / 100 / risk / syminfo.pointvalue * ${+w0.toFixed(6)}`, ...adds.map((_, i) => `    added${i + 1} := false`), `    strategy.entry("${S}", strategy.${s}, qty = firstQty)`]
        : [`    strategy.entry("${S}", strategy.${s}, qty = strategy.equity * ${ast.riskPct} / 100 / risk / syminfo.pointvalue)`]));
  }
  for (const s of sides) {
    const S = s === "long" ? "Long" : "Short", long = s === "long";
    body.push("", `if strategy.position_size ${long ? ">" : "<"} 0`, `    entryPx = strategy.position_avg_price`,
      `    best := math.${long ? "max(best, high)" : "min(best, low)"}`, `    bestR = ${long ? "(best - entryPx)" : "(entryPx - best)"} / risk`);
    const tight = long ? "max" : "min";
    if (ast.breakevenR !== undefined) body.push(`    if bestR >= ${ast.breakevenR}`, `        stopPx := math.${tight}(stopPx, entryPx)`);
    if (ast.trail) body.push(`    if bestR >= ${ast.trail.afterR}`, `        stopPx := math.${tight}(stopPx, best ${long ? "-" : "+"} trailDist)`);
    adds.forEach((l, i) => body.push(`    if not added${i + 1}`, `        added${i + 1} := true`, `        strategy.entry("${S} add ${i + 1}", strategy.${s}, qty = firstQty * ${l.part}, ${l.atR > 0 ? "stop" : "limit"} = firstPx ${long ? "+" : "-"} risk * ${l.atR})`));
    const ex = ast[`exit${S}`] ? [`exit${S}`] : [];
    if (ast.maxBars) ex.push(`bar_index - strategy.opentrades.entry_bar_index(strategy.opentrades - 1) >= ${ast.maxBars - 1}`);
    if (ast.closeAtSessionEnd) ex.push("not inSession");
    if (ex.length) body.push(`    if ${ex.join(" or ")}`, adds.length ? "        strategy.close_all()" : `        strategy.close("${S}")`);
  }
  body.push("");
  for (const s of sides) { const S = s === "long" ? "Long" : "Short"; takes.forEach((l, i) => body.push(`strategy.exit("${S} take ${i + 1}", "${S}", qty = firstQty * ${l.part}, stop = stopPx, limit = firstPx ${s === "long" ? "+" : "-"} risk * ${l.atR})`));
    body.push(`strategy.exit("${S} exit", "${S}", stop = stopPx, limit = targetPx)`); adds.forEach((_, i) => body.push(`strategy.exit("${S} add ${i + 1} exit", "${S} add ${i + 1}", stop = stopPx, limit = targetPx)`)); }
  if (adds.length) body.push("if strategy.position_size == 0 and strategy.position_size[1] != 0", ...sides.flatMap((s) => adds.map((_, i) => `    strategy.cancel("${s === "long" ? "Long" : "Short"} add ${i + 1}")`)));

  return [
    "//@version=6",
    "// Exported from Trading Pro. TradingView fills and sizes orders with its own rules and its own data,",
    "// so expect results close to, not identical to, the backtest in the app.",
    ...(ast.avoidNews ? ["// NOT EXPORTED: the news filter. TradingView scripts have no news calendar, so this version also trades around news."] : []),
    `strategy(${JSON.stringify(ast.name)}, overlay = true, initial_capital = 10000, commission_type = strategy.commission.percent, commission_value = 0.02${adds.length ? `, pyramiding = ${adds.length + 1}` : ""})`,
    "", ...pre, ...(pre.length ? [""] : []), ...body, "",
  ].join("\n");
}

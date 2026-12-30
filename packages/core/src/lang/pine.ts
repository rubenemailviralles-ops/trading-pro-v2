/** Exports a strategy as TradingView Pine Script v6. */
import type { Distance, Expr, StrategyAst } from "./ast";
import { expandAst } from "./expand";
import { firstShare } from "../engine/position";
import type { Session, Zone } from "../time";

const TZ: Record<Zone, string> = { utc: "Etc/UTC", london: "Europe/London", newyork: "America/New_York", tokyo: "Asia/Tokyo" };
const SES: Record<Session, [string, string]> = {
  asia: ["0900-1800:23456", TZ.tokyo], london: ["0800-1700:23456", TZ.london], newyork: ["0800-1700:23456", TZ.newyork],
};
const htf = (tf: string) => { const n = parseInt(tf), u = tf.at(-1); return u === "m" ? `${n}` : u === "h" ? `${n * 60}` : `${n}${u!.toUpperCase()}`; };
const hhmm = (m: number) => `${String(Math.floor(m / 60) % 24).padStart(2, "0")}${String(m % 60).padStart(2, "0")}`;

/** Indicators Pine has no ready-made function for, or where its own differs from this app's. */
const PINE_FNS: Record<string, string> = {
  day_sum: `f_day_sum(float x) =>
    var float s = 0.0
    if timeframe.change("1D")
        s := 0.0
    s += nz(x)
    s`,
  same_time_avg: `f_same_time_avg(float x, int n) =>
    int step = int(86400 / timeframe.in_seconds())
    float s = 0.0
    for k = 1 to n
        s += x[step * k]
    s / n`,
  updown: `f_updown(float x) =>
    var int r = 0
    r := na(x[1]) or x == x[1] ? 0 : x > x[1] ? (r <= 0 ? 1 : r + 1) : (r >= 0 ? -1 : r - 1)
    float(r)`,
  hamming: `f_hamming(float x, int n) =>
    float s = 0.0
    float w = 0.0
    for k = 0 to n - 1
        float q = n == 1 ? 1.0 : 0.54 - 0.46 * math.cos(2 * math.pi * k / (n - 1))
        s += x[n - 1 - k] * q
        w += q
    s / w`,
  rci: `f_rci(float x, int n) =>
    float d2 = 0.0
    for k = 0 to n - 1
        int above = 0
        int same = 0
        for j = 0 to n - 1
            if x[j] > x[k]
                above += 1
            else if x[j] == x[k]
                same += 1
        d2 += math.pow(k - (above + (same - 1) / 2.0), 2)
    na(x[n - 1]) ? na : 100 * (1 - 6 * d2 / (float(n) * (n * n - 1)))`,
  kama: `f_kama(float x, int n, int fast, int slow) =>
    float v = math.sum(math.abs(x - x[1]), n)
    float er = v > 0 ? math.abs(x - x[n]) / v : 0.0
    float a = math.pow(er * (2.0 / (fast + 1) - 2.0 / (slow + 1)) + 2.0 / (slow + 1), 2)
    var float k = na
    if not na(v)
        k := a * x + (1 - a) * nz(k, x)
    k`,
  mcginley: `f_mcginley(float x, int n) =>
    float e = ta.ema(x, n)
    var float m = na
    m := na(m) ? e : m + (x - m) / (n * math.pow(x / m, 4))
    m`,
  fisher: `f_fisher(int n) =>
    float hi = ta.highest(hl2, n)
    float lo = ta.lowest(hl2, n)
    var float v = 0.0
    var float f = 0.0
    if not na(hi)
        v := 0.66 * ((hi == lo ? 0.5 : (hl2 - lo) / (hi - lo)) - 0.5) + 0.67 * v
        v := v > 0.99 ? 0.999 : v < -0.99 ? -0.999 : v
        f := 0.5 * math.log((1 + v) / (1 - v)) + 0.5 * f
    na(hi) ? na : f`,
  volatility_stop: `f_volatility_stop(int n, float mult) =>
    float a = ta.atr(n)
    float w = na(a) ? ta.tr(true) : a * mult
    var bool up = true
    var float hi = close
    var float lo = close
    var float stop = close
    hi := math.max(hi, close)
    lo := math.min(lo, close)
    stop := bar_index == 0 ? close : up ? math.max(stop, hi - w) : math.min(stop, lo + w)
    bool now = close >= stop
    if now != up
        hi := close
        lo := close
        stop := now ? close - w : close + w
    up := now
    na(a) ? na : stop`,
  swing_high: `f_swing_high(int l, int r) =>
    float p = ta.pivothigh(high, l, r)
    var float v = na
    if not na(p)
        v := p
    v`,
  swing_low: `f_swing_low(int l, int r) =>
    float p = ta.pivotlow(low, l, r)
    var float v = na
    if not na(p)
        v := p
    v`,
  auto_resistance: `f_auto_resistance(int l, int r) =>
    float p = ta.pivothigh(high, l, r)
    var float y1 = na
    var float y2 = na
    var int x1 = na
    var int x2 = na
    if not na(p)
        y1 := y2
        x1 := x2
        y2 := p
        x2 := bar_index - r
    y2 + (y2 - y1) / (x2 - x1) * (bar_index - x2)`,
  auto_support: `f_auto_support(int l, int r) =>
    float p = ta.pivotlow(low, l, r)
    var float y1 = na
    var float y2 = na
    var int x1 = na
    var int x2 = na
    if not na(p)
        y1 := y2
        x1 := x2
        y2 := p
        x2 := bar_index - r
    y2 + (y2 - y1) / (x2 - x1) * (bar_index - x2)`,
  bull_divergence: `f_bull_divergence(float x, int l, int r) =>
    float p = ta.pivotlow(x, l, r)
    var float x1 = na
    var float y1 = na
    var int b1 = na
    bool hit = false
    if not na(p)
        int gap = bar_index - r - b1
        hit := not na(b1) and gap >= 5 and gap <= 60 and low[r] < y1 and p > x1
        x1 := p
        y1 := low[r]
        b1 := bar_index - r
    hit`,
  bear_divergence: `f_bear_divergence(float x, int l, int r) =>
    float p = ta.pivothigh(x, l, r)
    var float x1 = na
    var float y1 = na
    var int b1 = na
    bool hit = false
    if not na(p)
        int gap = bar_index - r - b1
        hit := not na(b1) and gap >= 5 and gap <= 60 and high[r] > y1 and p < x1
        x1 := p
        y1 := high[r]
        b1 := bar_index - r
    hit`,
  gaps: `f_gaps(float least) =>
    float a = ta.atr(14)
    float w = least * (na(a) ? ta.tr(true) : a)
    var float bt = na
    var float bb = na
    var float st = na
    var float sb = na
    bool up = not na(st) and close > st
    bool down = not na(bb) and close < bb
    if down
        bt := na
        bb := na
    if up
        st := na
        sb := na
    bool nb = not na(high[2]) and low - high[2] > w
    bool ns = not na(low[2]) and low[2] - high > w
    if nb
        bt := low
        bb := high[2]
    if ns
        st := low[2]
        sb := high
    [bt, bb, st, sb, nb, ns, up, down]`,
  blocks: `f_blocks(int l, int r, bool up) =>
    float ph = ta.pivothigh(high, l, r)
    float pl = ta.pivotlow(low, l, r)
    var float lv = na
    float before = lv
    if up and not na(ph)
        lv := ph
    if not up and not na(pl)
        lv := pl
    var float top = na
    var float bottom = na
    if not na(top) and (up ? close < bottom : close > top)
        top := na
        bottom := na
    if up ? close > lv and close[1] <= before : close < lv and close[1] >= before
        for k = 1 to 50
            if up ? close[k] < open[k] : close[k] > open[k]
                top := high[k]
                bottom := low[k]
                break
    [top, bottom]`,
  lowest_since: `f_lowest_since(bool c, float x) =>
    var float v = na
    if c and not (bar_index > 0 and c[1])
        v := x
    else if not na(v) and not na(x)
        v := math.min(v, x)
    v`,
  highest_since: `f_highest_since(bool c, float x) =>
    var float v = na
    if c and not (bar_index > 0 and c[1])
        v := x
    else if not na(v) and not na(x)
        v := math.max(v, x)
    v`,
  first_since: `f_first_since(bool start, bool c) =>
    var bool armed = false
    if start and not (bar_index > 0 and start[1])
        armed := true
    bool hit = armed and c
    if hit
        armed := false
    hit`,
  next_up: `f_next_up(float a, float b) =>
    float p = a > close ? a : na
    float q = b > close ? b : na
    na(p) ? q : na(q) ? p : math.min(p, q)`,
  next_down: `f_next_down(float a, float b) =>
    float p = a < close ? a : na
    float q = b < close ? b : na
    na(p) ? q : na(q) ? p : math.max(p, q)`,
  zigzag: `f_zigzag(float dev) =>
    var float hi = high
    var float lo = low
    var int dir = 0
    if bar_index > 0
        if dir == 0
            hi := math.max(hi, high)
            lo := math.min(lo, low)
            if hi >= lo * (1 + dev / 100)
                dir := high == hi ? 1 : -1
        else if dir > 0
            if high > hi
                hi := high
            else if low <= hi * (1 - dev / 100)
                dir := -1
                lo := low
        else
            if low < lo
                lo := low
            else if high >= lo * (1 + dev / 100)
                dir := 1
                hi := high
    [dir == 0 ? na : hi, dir == 0 ? na : lo, dir == 0 ? na : dir]`,
  avwap: `f_avwap(int from) =>
    var float pv = 0.0
    var float vol = 0.0
    if time >= from
        pv += hlc3 * volume
        vol += volume
    vol > 0 ? pv / vol : na`,
};

export function toPine(rules: StrategyAst): string {
  const ast = expandAst(rules);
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
      case "iff": return `(${a[0]} ? ${a[1]} : ${a[2]})`;
      case "sqrt": case "log": case "exp": case "atan": return `math.${fn}(${a[0]})`;
      case "bar_number": return "bar_index";
      case "meandev": return `ta.dev(${a.join(", ")})`;
      case "psar": return `ta.sar(${a.join(", ")})`;
      case "percentile": return `ta.percentile_nearest_rank(${a.join(", ")})`;
      case "high_age": return `(-ta.highestbars(${a.join(", ")}))`; case "low_age": return `(-ta.lowestbars(${a.join(", ")}))`;
      case "zigzag_high": case "zigzag_low": case "zigzag_dir": { tuple("f_zigzag", PINE_FNS.zigzag); const id = `zz_${a[0].replace(".", "p")}`; tuple(id, `[${id}_high, ${id}_low, ${id}_dir] = f_zigzag(${a[0]})`); return `${id}_${fn.slice(7)}`; }
      case "bull_fvg_top": case "bull_fvg_bottom": case "bear_fvg_top": case "bear_fvg_bottom": case "new_bull_fvg": case "new_bear_fvg": case "inverse_fvg_up": case "inverse_fvg_down": {
        tuple("f_gaps", PINE_FNS.gaps); const id = `gap_${a[0].replace(".", "p")}`, all = ["bull_fvg_top", "bull_fvg_bottom", "bear_fvg_top", "bear_fvg_bottom", "new_bull_fvg", "new_bear_fvg", "inverse_fvg_up", "inverse_fvg_down"];
        tuple(id, `[${all.map((x) => `${id}_${x}`).join(", ")}] = f_gaps(${a[0]})`); return `${id}_${fn}`;
      }
      case "bull_ob_top": case "bull_ob_bottom": case "bear_ob_top": case "bear_ob_bottom": { tuple("f_blocks", PINE_FNS.blocks); const f = `f_${fn}`; tuple(f, `${f}(int l, int r) =>\n    [top, bottom] = f_blocks(l, r, ${fn.startsWith("bull")})\n    ${fn.endsWith("top") ? "top" : "bottom"}`); return `${f}(${a.join(", ")})`; }
      case "value_when": return `ta.valuewhen(${a[0]}, ${a[1]}, 0)`;
      case "line": { const [t1, p1, t2, p2, from] = args.map((x) => (x as { v: number }).v), start = Math.max(t1, t2, from); return `(time >= ${start} ? ${a[1]} + ${t2 === t1 ? 0 : (p2 - p1) / (t2 - t1)} * (time - ${t1}) : na)`; }
      case "level": return `(time >= ${a[0]} ? ${a[1]} : na)`;
      case "after": return `(time >= ${a[0]})`;
      case "abs": return `math.abs(${a[0]})`;
      case "min": case "max": return `math.${fn}(${a.join(", ")})`;
      case "rising": case "falling": return `ta.${fn}(${a.join(", ")})`;
      case "within": return `(nz(ta.barssince(${a[0]}), 1000000) < ${a[1]})`;
      default: if (PINE_FNS[fn]) { tuple(`f_${fn}`, PINE_FNS[fn]); return `f_${fn}(${a.join(", ")})`; } return `ta.${fn}(${a.join(", ")})`;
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

/**
 * Strategy script parser. One statement per line; a line starting with `and`/`or` continues the previous one.
 * Reports every faulty line rather than stopping at the first.
 */
import { SESSIONS, ZONES, type Session, type Zone } from "../time";
import { tfToMs } from "../types";
import { walk, type BinOp, type Distance, type Expr, type ScriptError, type Span, type StrategyAst } from "./ast";
import { FUNCTIONS, SOURCES, type Scale } from "./functions";

type Tok = Span & { t: "num" | "id" | "str" | "op" | "tf" | "clock" | "eol"; s: string; n: number };
class ParseError extends Error { constructor(message: string, readonly at: Span) { super(message); } }

const RE = /(\s+)|(#.*)|("[^"]*"|“[^”]*”)|(\d{1,2}:\d{2})|(\d+[mhdw]\b)|(\d+(?:\.\d+)?|\.\d+)|([A-Za-z_]\w*)|(>=|<=|==|!=|[-+*/><=(),[\]%])/y;

function lexLine(text: string, line: number): Tok[] {
  const out: Tok[] = [];
  RE.lastIndex = 0;
  let pos = 0;
  while (pos < text.length) {
    RE.lastIndex = pos;
    const m = RE.exec(text);
    if (!m) throw new ParseError(`Unexpected character "${text[pos]}"`, { line, col: pos + 1, endCol: pos + 2 });
    const at = { line, col: pos + 1, endCol: pos + 1 + m[0].length };
    pos += m[0].length;
    if (m[1] || m[2]) continue;
    if (m[3]) out.push({ ...at, t: "str", s: m[3].slice(1, -1), n: 0 });
    else if (m[4]) {
      const [h, mi] = m[4].split(":").map(Number);
      if (h > 24 || mi > 59) throw new ParseError(`"${m[4]}" is not a valid time`, at);
      out.push({ ...at, t: "clock", s: m[4], n: h * 60 + mi });
    } else if (m[5]) out.push({ ...at, t: "tf", s: m[5], n: 0 });
    else if (m[6]) out.push({ ...at, t: "num", s: m[6], n: Number(m[6]) });
    else if (m[7]) out.push({ ...at, t: "id", s: m[7], n: 0 });
    else out.push({ ...at, t: "op", s: m[8], n: 0 });
  }
  return out;
}

const DAYS = ["sun", "mon", "tue", "wed", "thu", "fri", "sat"];
// Only the first functions are off limits as names. Later ones give way to a name in the script, so that a strategy
// someone saved before they existed keeps working and means what it did.
const FIRST = "sma ema wma rma rsi atr highest lowest stdev change roc macd macd_signal macd_hist bb_upper bb_lower stoch_k stoch_d adx plus_di minus_di supertrend supertrend_dir vwap prev_day_high prev_day_low prev_day_close day_open range_high range_low abs min max rising falling within".split(" ");
const RESERVED = new Set([
  "open", "high", "low", "volume", "hl2", "hlc3", "ohlc4", "hlcc4", ...FIRST, ...ZONES, ...SESSIONS,
  "strategy", "long", "short", "exit", "stop", "target", "trail", "breakeven", "close", "session", "days", "between",
  "max", "risk", "when", "and", "or", "not", "crosses", "above", "below", "on", "at", "after", "r",
]);

class Line {
  i = 0;
  constructor(readonly toks: Tok[], readonly vars: Map<string, Scale>) {}
  get end(): Span { const l = this.toks[this.toks.length - 1]; return { line: l.line, col: l.endCol, endCol: l.endCol + 1 }; }
  peek(o = 0): Tok | undefined { return this.toks[this.i + o]; }
  is(s: string, o = 0): boolean { const t = this.peek(o); return !!t && t.t !== "str" && t.s.toLowerCase() === s; }
  eat(...words: string[]): boolean {
    if (!words.every((w, k) => this.is(w, k))) return false;
    this.i += words.length;
    return true;
  }
  need(s: string, hint = `Expected "${s}"`): void { if (!this.eat(s)) throw new ParseError(hint, this.peek() ?? this.end); }
  number(what: string): number {
    const t = this.peek();
    if (t?.t !== "num") throw new ParseError(`Expected ${what}`, t ?? this.end);
    this.i++;
    return t.n;
  }
  whole(what: string): number {
    const t = this.peek();
    const n = this.number(what);
    if (!Number.isInteger(n) || n < 1) throw new ParseError(`${what} must be a whole number of 1 or more`, t!);
    return n;
  }
  done(): void { const t = this.peek(); if (t) throw new ParseError(`Didn't expect "${t.s}" here`, t); }

  // Expressions, lowest precedence first.
  expr(): Expr { return this.chain(["or"], () => this.chain(["and"], () => this.not())); }
  private chain(ops: string[], next: () => Expr): Expr {
    let l = next();
    for (;;) {
      const op = ops.find((o) => this.is(o));
      if (!op) return l;
      this.i++;
      const r = next();
      l = { k: "bin", op: op as BinOp, l, r, at: join(l.at, r.at) };
    }
  }
  private not(): Expr {
    const t = this.peek();
    if (this.eat("not")) { const e = this.not(); return { k: "not", e, at: join(t!, e.at) }; }
    return this.compare();
  }
  private cmpOp(): BinOp | null {
    for (const o of [">=", "<=", "==", "!=", ">", "<"] as BinOp[]) if (this.eat(o)) return o;
    if (this.is("crosses")) {
      if (this.eat("crosses", "above") || this.eat("crosses", "over")) return "crossUp";
      if (this.eat("crosses", "below") || this.eat("crosses", "under")) return "crossDown";
      throw new ParseError('Write "crosses above" or "crosses below"', this.peek()!);
    }
    return null;
  }
  /** Chained comparisons read the way traders write them: close > ema9 > ema21. */
  private compare(): Expr {
    let left = this.sum();
    let out: Expr | null = null;
    for (;;) {
      const op = this.cmpOp();
      if (!op) return out ?? left;
      const right = this.sum();
      const c: Expr = { k: "bin", op, l: left, r: right, at: join(left.at, right.at) };
      out = out ? { k: "bin", op: "and", l: out, r: c, at: join(out.at, c.at) } : c;
      left = right;
    }
  }
  sum(): Expr { return this.chain(["+", "-"], () => this.chain(["*", "/"], () => this.unary())); }
  private unary(): Expr {
    const t = this.peek();
    if (this.eat("-")) {
      const e = this.unary();
      return e.k === "num" ? { ...e, v: -e.v, at: join(t!, e.at) } : { k: "neg", e, at: join(t!, e.at) };
    }
    return this.postfix();
  }
  private postfix(): Expr {
    let e = this.primary();
    for (;;) {
      if (this.eat("[")) {
        const t = this.peek();
        const n = this.number("a number of bars");
        if (!Number.isInteger(n)) throw new ParseError("Look-back must be a whole number of bars", t!);
        this.need("]");
        e = { k: "prev", e, n, at: join(e.at, this.toks[this.i - 1]) };
      } else if (this.is("on") && this.peek(1)?.t === "tf") {
        const t = this.peek(1)!;
        try { tfToMs(t.s); } catch (x) { throw new ParseError((x as Error).message, t); }
        walk(e, (x) => {
          if (x.k === "on") throw new ParseError("One timeframe is enough here: \"on\" can't be nested", t);
          if (x.k === "call" && FUNCTIONS[x.fn].noOn) throw new ParseError(`${x.fn} follows the clock already, so it can't be combined with "on"`, t);
        });
        this.i += 2;
        e = { k: "on", e, tf: t.s, at: join(e.at, t) };
      } else return e;
    }
  }
  private primary(): Expr {
    const t = this.peek();
    if (!t) throw new ParseError("The line ends too early: a value is missing", this.end);
    if (t.t === "num") { this.i++; return { k: "num", v: t.n, at: t }; }
    if (this.eat("(")) { const e = this.expr(); this.need(")", 'Missing closing ")"'); return e; }
    if (t.t === "id") {
      this.i++;
      const name = t.s;
      if (this.eat("(")) return this.call(name.toLowerCase(), t);
      const lower = name.toLowerCase();
      if (this.vars.has(name)) return { k: "name", name, at: t };
      if (SOURCES[lower]) return { k: "name", name: lower, at: t };
      const fn = FUNCTIONS[lower];
      if (fn && fn.args.length === 0) return { k: "call", fn: lower, args: [], at: t };
      if (fn) throw new ParseError(`${lower} needs its settings, for example ${example(lower)}`, t);
      throw new ParseError(`"${name}" isn't defined. Define it above, for example: ${name} = ema(close, 20)`, t);
    }
    throw new ParseError(`Didn't expect "${t.s}" here`, t);
  }
  private call(fn: string, at: Tok): Expr {
    const def = Object.hasOwn(FUNCTIONS, fn) ? FUNCTIONS[fn] : undefined;
    if (!def) throw new ParseError(`There is no function called "${fn}"`, at);
    const args: Expr[] = [];
    if (!this.is(")")) do { args.push(this.arg()); } while (this.eat(","));
    this.need(")", 'Missing closing ")"');
    const span = join(at, this.toks[this.i - 1]);
    // ema(20) means ema(close, 20).
    const first = args[0];
    if (def.args[0] === "src" && def.args.length > 1 && (!first || (first.k === "num" && args.length < def.args.length)))
      args.unshift({ k: "name", name: "close", at });
    const defaults = def.defaults ?? [];
    while (args.length < def.args.length) {
      const d = defaults[args.length - (def.args.length - defaults.length)];
      if (d === undefined) throw new ParseError(`${fn} needs more settings, for example ${example(fn)}`, span);
      args.push(typeof d === "number" ? { k: "num", v: d, at } : { k: "name", name: d, at });
    }
    if (args.length > def.args.length) throw new ParseError(`${fn} takes at most ${def.args.length} settings`, span);
    def.args.forEach((kind, i) => {
      const a = args[i];
      if (kind === "len" && !(a.k === "num" && Number.isInteger(a.v) && a.v >= 1 && a.v <= 5000))
        throw new ParseError(`${fn}: length must be a whole number from 1 to 5000`, a.at);
      if (kind === "num" && !(a.k === "num" && a.v > 0)) throw new ParseError(`${fn}: this setting must be a positive number`, a.at);
      if (kind === "back" && !(a.k === "num" && Number.isInteger(a.v) && a.v >= 0 && a.v <= 5000)) throw new ParseError(`${fn}: use a whole number of bars, 0 or more`, a.at);
      if (kind === "val" && !(a.k === "num" && Number.isFinite(a.v))) throw new ParseError(`${fn} needs a price here`, a.at);
      if (kind === "time" && !(a.k === "num" && a.v >= 0)) throw new ParseError(`${fn} needs a time like "2026-01-31 14:30"`, a.at);
      if (kind === "clock" && !(a.k === "num" && a.v >= 0 && a.v <= 1440)) throw new ParseError(`${fn} needs times like 09:30`, a.at);
      if (kind === "zone" && !(a.k === "name" && (ZONES as readonly string[]).includes(a.name))) throw new ParseError(`Time zone must be one of ${ZONES.join(", ")}`, a.at);
      if (kind === "src") this.wantNumber(a);
      if (kind === "cond") this.wantCond(a);
    });
    return { k: "call", fn, args, at: span };
  }
  private arg(): Expr {
    const t = this.peek();
    if (t?.t === "clock") { this.i++; return { k: "num", v: t.n, at: t }; }
    if (t?.t === "str") {
      const m = /^(\d{4})-(\d{2})-(\d{2})(?:[ T](\d{2}):(\d{2}))?$/.exec(t.s.trim()), v = m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0)) : NaN;
      if (!Number.isFinite(v)) throw new ParseError('Write times as "2026-01-31 14:30"', t);
      this.i++; return { k: "num", v, at: t };
    }
    if (t?.t === "id" && (ZONES as readonly string[]).includes(t.s.toLowerCase())) { this.i++; return { k: "name", name: t.s.toLowerCase(), at: t }; }
    return this.expr();
  }

  scale(e: Expr): Scale { return scaleOf(e, this.vars); }
  /** Checks operand types all the way down, so "ema9 and 5" is caught here and not at run time. */
  check(e: Expr): void {
    if (e.k === "bin") {
      this.check(e.l); this.check(e.r);
      if (e.op === "and" || e.op === "or") { this.wantCond(e.l); this.wantCond(e.r); } else { this.wantNumber(e.l); this.wantNumber(e.r); }
    } else if (e.k === "not") { this.check(e.e); this.wantCond(e.e); }
    else if (e.k === "neg") { this.check(e.e); this.wantNumber(e.e); }
    else if (e.k === "prev" || e.k === "on") this.check(e.e);
    else if (e.k === "call") e.args.forEach((a, i) => { const k = FUNCTIONS[e.fn].args[i]; if (k === "src" || k === "cond") this.check(a); });
  }
  wantCond(e: Expr): Expr {
    if (this.scale(e) !== "cond") throw new ParseError("This is a value, not a condition. Compare it with something, for example: close > ema20", e.at);
    return e;
  }
  wantNumber(e: Expr): Expr {
    if (this.scale(e) === "cond") throw new ParseError("This is a condition, but a value is needed here", e.at);
    return e;
  }
  cond(): Expr { const e = this.expr(); this.check(e); return this.wantCond(e); }
  value(): Expr { const e = this.expr(); this.check(e); return this.wantNumber(e); }

  distance(what: string, allowR: boolean, allowLevel: boolean): Distance {
    if (allowLevel) {
      if (this.eat("at")) { const e = this.value(); return { k: "level", long: e, short: e }; }
      if (this.eat("long", "at")) return { k: "level", long: this.value() };
      if (this.eat("short", "at")) return { k: "level", short: this.value() };
    }
    const t = this.peek();
    if (t?.t === "num" && (this.is("%", 1) || this.is("r", 1))) {
      const pct = this.is("%", 1);
      this.i += 2;
      if (t.n <= 0) throw new ParseError(`${what} must be greater than zero`, t);
      if (!pct && !allowR) throw new ParseError("The stop defines what 1R is, so it can't be set in R. Use a price distance or a percentage", t);
      return pct ? { k: "pct", v: t.n } : { k: "r", v: t.n };
    }
    return { k: "price", e: this.value() };
  }
}

export function scaleOf(e: Expr, vars: Map<string, Scale>): Scale {
  switch (e.k) {
    case "num": return "range";
    case "name": return vars.get(e.name) ?? SOURCES[e.name]?.scale ?? "range";
    case "not": return "cond";
    case "neg": case "prev": case "on": return scaleOf(e.e, vars);
    case "call": { const d = FUNCTIONS[e.fn]; return d.scale === "same" ? scaleOf(e.args[d.args.indexOf("src")], vars) : d.scale; }
    case "bin": {
      if (!["+", "-", "*", "/"].includes(e.op)) return "cond";
      const l = scaleOf(e.l, vars), r = scaleOf(e.r, vars);
      if (e.op === "/" && l === "price" && r === "price") return "range";
      if (e.op === "-" && l === "price" && r === "price") return "range";
      if (l === "cond" || r === "cond") return "range";
      return l !== "range" ? l : r;
    }
  }
}

function example(fn: string): string {
  const d = FUNCTIONS[fn];
  const base = d.args.length - (d.defaults?.length ?? 0);
  const v = d.args.map((a, i) => (i >= base ? d.defaults![i - base] : a === "src" ? "close" : a === "clock" ? (i ? "10:00" : "09:30") : a === "cond" ? "close > open" : a === "time" ? `"2026-01-31 ${i ? 18 : 14}:30"` : 20));
  return `${fn}(${v.join(", ")})`;
}
const join = (a: Span, b: Span): Span => (a.line === b.line ? { line: a.line, col: a.col, endCol: Math.max(a.endCol, b.endCol) } : a);

/** One expression with extra names allowed, for the indicators written in the language itself. */
export function parseExpr(text: string, names: Record<string, Scale>): Expr { const p = new Line(lexLine(text, 1), new Map(Object.entries(names))), e = p.expr(); p.done(); return e; }

export interface ParseResult { ast: StrategyAst; vars: Map<string, Scale>; errors: ScriptError[] }

export function parse(source: string): ParseResult {
  const errors: ScriptError[] = [];
  const vars = new Map<string, Scale>();
  const ast: StrategyAst = { name: "Untitled strategy", lets: [], legs: [], closeAtSessionEnd: false, closeBeforeNews: false, sessions: [], days: [], riskPct: 1 };
  const fail = (e: unknown) => {
    if (!(e instanceof ParseError)) throw e;
    errors.push({ line: e.at.line, col: e.at.col, endCol: e.at.endCol, message: e.message });
  };

  // Group physical lines into statements.
  const statements: Tok[][] = [];
  let depth = 0;
  source.split(/\r?\n/).forEach((text, i) => {
    let toks: Tok[];
    try { toks = lexLine(text, i + 1); } catch (e) { fail(e); return; }
    if (!toks.length) return;
    const cont = statements.length > 0 && (depth > 0 || ["and", "or"].includes(toks[0].s.toLowerCase()));
    if (cont) statements[statements.length - 1].push(...toks);
    else { statements.push(toks); depth = 0; }
    for (const t of toks) if (t.t === "op") depth += t.s === "(" ? 1 : t.s === ")" ? -1 : 0;
  });

  const seen = new Set<string>();
  const once = (key: string, at: Span) => {
    if (seen.has(key)) throw new ParseError(`"${key}" is already set above`, at);
    seen.add(key);
  };

  for (const toks of statements) {
    const p = new Line(toks, vars);
    const head = toks[0];
    try {
      if (head.t === "id" && p.is("=", 1)) {
        if (RESERVED.has(head.s.toLowerCase())) throw new ParseError(`"${head.s}" is a built-in word. Pick another name`, head);
        if (vars.has(head.s)) throw new ParseError(`"${head.s}" is already defined`, head);
        p.i = 2;
        const e = p.expr();
        p.check(e); p.done();
        vars.set(head.s, p.scale(e));
        ast.lets.push({ name: head.s, e, at: head });
      } else if (p.eat("strategy")) {
        once("strategy", head);
        const t = p.peek();
        if (t?.t !== "str") throw new ParseError('Put the name in quotes: strategy "My strategy"', t ?? p.end);
        ast.name = t.s.trim() || ast.name; p.i++; p.done();
      } else if (p.eat("long", "when")) { once("long when", head); ast.long = p.cond(); p.done(); }
      else if (p.eat("short", "when")) { once("short when", head); ast.short = p.cond(); p.done(); }
      else if (p.eat("exit", "long", "when")) { once("exit long when", head); ast.exitLong = p.cond(); p.done(); }
      else if (p.eat("exit", "short", "when")) { once("exit short when", head); ast.exitShort = p.cond(); p.done(); }
      else if (p.eat("exit", "after")) {
        once("exit after", head);
        ast.maxBars = p.whole("Number of bars");
        if (!p.eat("bars")) p.need("bar", 'Write it as "exit after 20 bars"');
        p.done();
      } else if (p.is("stop") || p.is("target")) {
        const key = head.s.toLowerCase() as "stop" | "target";
        p.i++;
        const d = p.distance(key === "stop" ? "Stop" : "Target", key === "target", true);
        p.done();
        const prev = ast[key];
        // "stop long at" and "stop short at" are two halves of one rule.
        if (prev?.k === "level" && d.k === "level" && !(prev.long && d.long) && !(prev.short && d.short)) ast[key] = { ...prev, ...d };
        else { once(key, head); ast[key] = d; }
      } else if (p.eat("trail")) {
        once("trail", head);
        const dist = p.distance("Trail", true, false);
        let afterR = 0;
        if (p.eat("after")) { afterR = p.number("a number like 1R"); p.need("r", "Write the trigger in R, for example: after 1R"); }
        p.done();
        ast.trail = { dist, afterR };
      } else if (p.eat("breakeven")) {
        once("breakeven", head);
        p.need("at", 'Write it as "breakeven at 1R"');
        const t = p.peek();
        ast.breakevenR = p.number("a number like 1R");
        if (ast.breakevenR <= 0) throw new ParseError("Break-even must trigger above 0R", t!);
        p.need("r", "Write the trigger in R, for example: 1R"); p.done();
      } else if (p.is("take") || p.is("add")) {
        const kind = head.s.toLowerCase() as "take" | "add", how = `Write it as "${kind} 50% at 1R"`;
        p.i++;
        const t = p.peek(), part = p.number("a percentage like 50%") / 100;
        p.need("%", how); p.need("at", how);
        const neg = p.eat("-"), r = p.peek(), atR = p.number("a level like 1R") * (neg ? -1 : 1);
        p.need("r", `Write the level in R, for example: ${kind} 50% at 1R`); p.done();
        if (!(part > 0) || part > (kind === "take" ? 1 : 2)) throw new ParseError(kind === "take" ? "Take between 1% and 100% of the position" : "Add between 1% and 200% of the first entry", t!);
        if (kind === "take" && atR <= 0) throw new ParseError("Profit is taken above 0R. The stop handles losses", r!);
        if (kind === "add" && (atR === 0 || atR <= -1)) throw new ParseError("Add above 0R, or between -1R (the stop) and 0R", r!);
        if (ast.legs.filter((l) => l.kind === kind).length >= 4) throw new ParseError(`At most four "${kind}" lines`, head);
        if (ast.legs.some((l) => l.kind === kind && l.atR === atR)) throw new ParseError(`There is already a "${kind}" at ${atR}R`, r!);
        ast.legs.push({ kind, part, atR });
      } else if (p.eat("avoid")) {
        once("avoid news", head);
        const how = 'Write it as "avoid news 30 minutes"';
        p.need("news", how);
        const t = p.peek();
        ast.avoidNews = 30;
        if (t?.t === "tf") { ast.avoidNews = tfToMs(t.s) / 60_000; p.i++; }
        else if (t) { ast.avoidNews = p.whole("Number of minutes"); if (!p.eat("minutes") && !p.eat("minute")) p.need("min", how); }
        p.done();
        if (ast.avoidNews > 1440) throw new ParseError("Use at most 1440 minutes, one day", t!);
      } else if (p.eat("close", "before", "news")) { p.done(); ast.closeBeforeNews = true; }
      else if (p.eat("close", "at", "session", "end")) { p.done(); ast.closeAtSessionEnd = true; }
      else if (p.eat("session")) {
        once("session", head);
        do {
          const t = p.peek();
          const s = t?.s.toLowerCase() as Session;
          if (!SESSIONS.includes(s)) throw new ParseError(`Session must be one of ${SESSIONS.join(", ")}`, t ?? p.end);
          ast.sessions.push(s); p.i++;
        } while (p.eat(",") || p.eat("and"));
        p.done();
      } else if (p.eat("days")) {
        once("days", head);
        do {
          const t = p.peek();
          const d = DAYS.indexOf(t?.s.toLowerCase().slice(0, 3) ?? "");
          if (d < 0) throw new ParseError("Use day names: mon, tue, wed, thu, fri, sat, sun", t ?? p.end);
          ast.days.push(d); p.i++;
        } while (p.eat(",") || p.eat("and"));
        p.done();
      } else if (p.eat("between")) {
        once("between", head);
        const a = p.peek(), b = p.peek(2);
        if (a?.t !== "clock" || !p.is("and", 1) || b?.t !== "clock") throw new ParseError('Write it as "between 09:30 and 16:00 newyork"', a ?? p.end);
        p.i += 3;
        const z = p.peek();
        let zone: Zone = "utc";
        if (z) { zone = z.s.toLowerCase() as Zone; if (!ZONES.includes(zone)) throw new ParseError(`Time zone must be one of ${ZONES.join(", ")}`, z); p.i++; }
        if (a.n === b.n) throw new ParseError("Start and end can't be the same time", b);
        p.done();
        ast.window = { from: a.n, to: b.n, zone };
      } else if (p.eat("max")) {
        once("max", head);
        ast.maxTradesPerDay = p.whole("Number of trades");
        if (!p.eat("trades")) p.need("trade", 'Write it as "max 3 trades per day"');
        if (!p.eat("per", "day")) throw new ParseError('Write it as "max 3 trades per day"', p.peek() ?? p.end);
        p.done();
      } else if (p.eat("risk")) {
        once("risk", head);
        const t = p.peek();
        ast.riskPct = p.number("a percentage like 1%");
        p.need("%", "Write risk as a percentage of the account, for example: risk 1%"); p.done();
        if (ast.riskPct <= 0 || ast.riskPct > 10) throw new ParseError("Risk per trade must be above 0% and at most 10%", t!);
      } else throw new ParseError(`Can't read this line. Lines start with a name ("ema20 = ..."), or a rule such as "long when", "stop" or "target"`, head);
    } catch (e) { fail(e); }
  }

  // Rules that only make sense once everything has been read.
  const whole = (message: string) => errors.push({ line: 1, col: 1, endCol: 2, message });
  if (!errors.length) {
    if (!ast.long && !ast.short) whole('Add an entry rule: "long when ..." or "short when ..."');
    if (!ast.stop) whole('Add a stop, for example "stop 2 * atr(14)". Every result is measured in R, and the stop defines 1R');
    for (const key of ["stop", "target"] as const) {
      const d = ast[key];
      if (d?.k !== "level") continue;
      if (ast.long && !d.long) whole(`Long trades have no ${key}. Add "${key} long at ..."`);
      if (ast.short && !d.short) whole(`Short trades have no ${key}. Add "${key} short at ..."`);
    }
    const sum = (k: "take" | "add") => ast.legs.filter((l) => l.kind === k).reduce((a, l) => a + l.part, 0);
    if (sum("take") > 1 + sum("add") + 1e-9) whole(`The "take" lines add up to ${Math.round(sum("take") * 100)}%, which is more than the position holds`);
    if (ast.closeBeforeNews && !ast.avoidNews) whole('"close before news" needs an "avoid news 30 minutes" line to know how early to close');
    if (ast.closeAtSessionEnd && !ast.sessions.length && !ast.window)
      whole('"close at session end" needs a "session" or "between" line to know when the session ends');
  }
  return { ast, vars, errors };
}

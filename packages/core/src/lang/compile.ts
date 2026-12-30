/** Turns script text into something the engine can run: arrays of signals and exit rules, one value per bar. */
import { nearNews, newsFor, nextNews } from "../news";
import { inSession, inWindow, minuteOfDay, zoneOffset } from "../time";
import { tfToMs, type BarSeries } from "../types";
import { resample } from "../indicators";
import { show, walk, type Distance, type Expr, type LegRule, type ScriptError, type StrategyAst } from "./ast";
import { unfold } from "./expand";
import { DRAWN, FUNCTIONS, SOURCES, type Scale, type Val } from "./functions";
import { parse, scaleOf } from "./parser";

export type DistRule =
  | { k: "price"; v: Val } | { k: "pct"; v: number } | { k: "r"; v: number }
  | { k: "level"; long?: Val; short?: Val };

export interface Evaluated {
  long: Float64Array | null;
  short: Float64Array | null;
  exitLong: Float64Array | null;
  exitShort: Float64Array | null;
  /** 1 where a trade may open on the bar AFTER i. */
  allow: Uint8Array;
  stop: DistRule;
  target: DistRule | null;
  trail: { dist: DistRule; afterR: number } | null;
  legs?: LegRule[];
  /** 1 where news is too close to open a trade. */
  quiet?: Uint8Array | null;
  /** 1 where this close is the last chance to be out before news. */
  newsExit?: Uint8Array | null;
}

export interface PlotDef { id: string; label: string; pane: string | null; levels: number[]; style: "line" | "histogram"; e: Expr }

export interface CompiledStrategy {
  source: string;
  ast: StrategyAst;
  plots: PlotDef[];
  /** Bars needed before results stop depending on where history starts. */
  warmup(tf: string): number;
  evaluate(s: BarSeries): Evaluated;
  plot(s: BarSeries): { def: PlotDef; values: Float64Array }[];
}
export type CompileResult = { ok: true; strategy: CompiledStrategy } | { ok: false; errors: ScriptError[] };

/**
 * Everything computed for a price series is kept with that series and shared by every script that
 * runs on it. Changing a stop from 2 to 2.5 ATR reuses all indicators, which is what makes typing
 * feel instant and sweeps fast. Entries belong to the series object, so they vanish with it.
 */
interface Store { vals: Map<string, Val>; max: number; htf: Map<string, { series: BarSeries; index: Int32Array }>; allow: Map<string, Uint8Array> }
const stores = new WeakMap<BarSeries, Store>();
const CACHE_BYTES = 64_000_000;
function storeOf(s: BarSeries): Store {
  let st = stores.get(s);
  if (!st) stores.set(s, (st = { vals: new Map(), max: Math.max(24, Math.floor(CACHE_BYTES / (8 * Math.max(1, s.length)))), htf: new Map(), allow: new Map() }));
  return st;
}

class Evaluator {
  private store: Store;
  private keys = new WeakMap<Expr, string>();
  private htf = new Map<string, { ev: Evaluator; index: Int32Array }>();
  constructor(private s: BarSeries, private lets: Map<string, Expr>, private barMs = tfToMs(s.tf), store?: Store) { this.store = store ?? storeOf(s); }

  /** Cache key with the script's own names expanded, so it means the same thing in any script. */
  private key(e: Expr): string {
    let k = this.keys.get(e);
    if (k !== undefined) return k;
    switch (e.k) {
      case "num": k = String(e.v); break;
      case "name": { const d = this.lets.get(e.name); k = d ? this.key(d) : e.name; break; }
      case "call": k = `${e.fn}(${e.args.map((a) => this.key(a)).join()})`; break;
      case "bin": k = `(${this.key(e.l)}${e.op}${this.key(e.r)})`; break;
      case "not": k = `!(${this.key(e.e)})`; break;
      case "neg": k = `-(${this.key(e.e)})`; break;
      case "prev": k = `(${this.key(e.e)})[${e.n}]`; break;
      case "on": k = `(${this.key(e.e)})@${e.tf}`; break;
    }
    this.keys.set(e, k);
    return k;
  }
  val(e: Expr): Val {
    if (e.k === "num") return e.v;
    const key = this.key(e), { vals, max } = this.store;
    let v = vals.get(key);
    // Re-inserting on a hit keeps the map in least-recently-used order.
    if (v !== undefined) { vals.delete(key); vals.set(key, v); return v; }
    v = this.compute(e);
    vals.set(key, v);
    if (vals.size > max) vals.delete(vals.keys().next().value!);
    return v;
  }
  arr(e: Expr): Float64Array {
    const v = this.val(e);
    return typeof v === "number" ? new Float64Array(this.s.length).fill(v) : v;
  }
  private compute(e: Expr): Val {
    const { s } = this;
    switch (e.k) {
      case "num": return e.v;
      case "name": { const d = this.lets.get(e.name); return d ? this.val(d) : SOURCES[e.name].run(s); }
      case "neg": { const v = this.val(e.e); return typeof v === "number" ? -v : v.map((x) => -x); }
      case "not": return this.arr(e.e).map((x) => (x === 1 ? 0 : 1));
      case "prev": {
        const v = this.val(e.e);
        if (typeof v === "number") return v;
        const out = new Float64Array(s.length).fill(NaN);
        if (e.n < s.length) out.set(v.subarray(0, s.length - e.n), e.n);
        return out;
      }
      case "on": {
        const ms = tfToMs(e.tf);
        if (ms < this.barMs) throw new Error(`"on ${e.tf}" is a lower timeframe than the chart. Use a chart of ${e.tf} or below`);
        if (ms === this.barMs) return this.val(e.e);
        let h = this.htf.get(e.tf);
        if (!h) {
          let r = this.store.htf.get(e.tf);
          if (!r) this.store.htf.set(e.tf, (r = resample(s, this.barMs, ms)));
          h = { ev: new Evaluator(r.series, this.lets, ms), index: r.index };
          this.htf.set(e.tf, h);
        }
        const v = h.ev.arr(e.e), { index } = h;
        const out = new Float64Array(s.length);
        for (let i = 0; i < out.length; i++) out[i] = index[i] < 0 ? NaN : v[index[i]];
        return out;
      }
      case "call": {
        const def = FUNCTIONS[e.fn], inside = unfold(e);
        if (inside) {
          // The steps in between are only needed here, so they don't push finished indicators out of the store.
          const vals = new Map<string, Val>(); e.args.forEach((a, i) => { if (def.args[i] === "src" || def.args[i] === "cond") vals.set(this.key(a), this.val(a)); });
          return new Evaluator(s, this.lets, this.barMs, { ...this.store, vals }).val(inside);
        }
        const args = e.args.map((a, i) => {
          const kind = def.args[i];
          return kind === "src" || kind === "cond" ? this.arr(a) : a.k === "num" ? a.v : a.k === "name" ? a.name : NaN;
        });
        return def.run!(s, args);
      }
      case "bin": return this.bin(e);
    }
  }
  private bin(e: Extract<Expr, { k: "bin" }>): Val {
    const l = this.val(e.l), r = this.val(e.r);
    const n = this.s.length;
    if (typeof l === "number" && typeof r === "number" && "+-*/".includes(e.op))
      return e.op === "+" ? l + r : e.op === "-" ? l - r : e.op === "*" ? l * r : l / r;
    const a = typeof l === "number" ? new Float64Array(n).fill(l) : l;
    const b = typeof r === "number" ? new Float64Array(n).fill(r) : r;
    const out = new Float64Array(n);
    // One loop per operator keeps each one monomorphic for the JIT. Comparisons with NaN are false.
    switch (e.op) {
      case "+": for (let i = 0; i < n; i++) out[i] = a[i] + b[i]; break;
      case "-": for (let i = 0; i < n; i++) out[i] = a[i] - b[i]; break;
      case "*": for (let i = 0; i < n; i++) out[i] = a[i] * b[i]; break;
      case "/": for (let i = 0; i < n; i++) out[i] = b[i] === 0 ? NaN : a[i] / b[i]; break;
      case ">": for (let i = 0; i < n; i++) out[i] = a[i] > b[i] ? 1 : 0; break;
      case "<": for (let i = 0; i < n; i++) out[i] = a[i] < b[i] ? 1 : 0; break;
      case ">=": for (let i = 0; i < n; i++) out[i] = a[i] >= b[i] ? 1 : 0; break;
      case "<=": for (let i = 0; i < n; i++) out[i] = a[i] <= b[i] ? 1 : 0; break;
      case "==": for (let i = 0; i < n; i++) out[i] = a[i] === b[i] ? 1 : 0; break;
      case "!=": for (let i = 0; i < n; i++) out[i] = a[i] === a[i] && b[i] === b[i] && a[i] !== b[i] ? 1 : 0; break;
      case "and": for (let i = 0; i < n; i++) out[i] = a[i] === 1 && b[i] === 1 ? 1 : 0; break;
      case "or": for (let i = 0; i < n; i++) out[i] = a[i] === 1 || b[i] === 1 ? 1 : 0; break;
      case "crossUp": for (let i = 1; i < n; i++) out[i] = a[i] > b[i] && a[i - 1] <= b[i - 1] ? 1 : 0; break;
      case "crossDown": for (let i = 1; i < n; i++) out[i] = a[i] < b[i] && a[i - 1] >= b[i - 1] ? 1 : 0; break;
    }
    return out;
  }
}

/** Is a trade allowed to be open at this instant? */
export function tradingAllowed(ast: StrategyAst, t: number): boolean {
  if (ast.sessions.length && !ast.sessions.some((s) => inSession(s, t))) return false;
  if (ast.window && !inWindow(minuteOfDay(ast.window.zone, t), ast.window.from, ast.window.to)) return false;
  if (ast.days.length) {
    const zone = ast.window?.zone ?? "utc";
    if (!ast.days.includes(new Date(t + zoneOffset(zone, t)).getUTCDay())) return false;
  }
  return true;
}

const PANE_FNS = new Set(["macd_hist"]);

function buildPlots(ast: StrategyAst, vars: Map<string, Scale>): PlotDef[] {
  const plots: PlotDef[] = [];
  const seen = new Set<string>();
  const lets = new Map(ast.lets.map((l) => [l.name, l.e]));
  const add = (e: Expr, label: string) => {
    const scale = scaleOf(e, vars);
    if (scale === "cond" || scale === "volume") return;
    const body = e.k === "name" ? lets.get(e.name) ?? e : e;
    const key = show(body);
    if (seen.has(key) || body.k === "num" || (body.k === "name" && SOURCES[body.name])) return;
    seen.add(key);
    const pane = scale === "price" ? null : scale === "range" ? label : scale.pane;
    plots.push({
      id: key, label, pane, levels: typeof scale === "object" ? scale.levels ?? [] : [],
      style: body.k === "call" && PANE_FNS.has(body.fn) ? "histogram" : "line", e,
    });
  };
  for (const l of ast.lets) add({ k: "name", name: l.name, at: l.at }, l.name);
  // Indicators written inline inside a rule are plotted too.
  const dist = (d?: Distance) => (d?.k === "price" ? [d.e] : d?.k === "level" ? [d.long, d.short] : []);
  const roots = [ast.long, ast.short, ast.exitLong, ast.exitShort, ...dist(ast.stop), ...dist(ast.target), ...dist(ast.trail?.dist)];
  for (const r of roots) if (r) visit(r);
  function visit(e: Expr): void {
    if (e.k === "call" && FUNCTIONS[e.fn].scale !== "cond") add(e, show(e));
    else if (e.k === "on" || e.k === "prev") { if (scaleOf(e, vars) === "cond") visit(e.e); else add(e.k === "prev" ? e.e : e, show(e.k === "prev" ? e.e : e)); }
    else if (e.k === "bin") { visit(e.l); visit(e.r); }
    else if (e.k === "not" || e.k === "neg") visit(e.e);
    else if (e.k === "call") e.args.forEach(visit);
  }
  return plots;
}

export function compile(source: string): CompileResult {
  const { ast, vars, errors } = parse(source);
  if (errors.length) return { ok: false, errors };
  const lets = new Map(ast.lets.map((l) => [l.name, l.e]));
  const plots = buildPlots(ast, vars);
  const rule = (ev: Evaluator, d: Distance): DistRule =>
    d.k === "price" ? { k: "price", v: ev.val(d.e) }
      : d.k === "level" ? { k: "level", long: d.long && ev.val(d.long), short: d.short && ev.val(d.short) } : d;

  let cached: { s: BarSeries; ev: Evaluator } | null = null;
  const evaluator = (s: BarSeries) => (cached?.s === s ? cached : (cached = { s, ev: new Evaluator(s, lets) })).ev;

  return {
    ok: true,
    strategy: {
      source, ast, plots,
      warmup(tf) {
        const base = tfToMs(tf);
        const need = (e: Expr, ms: number): number => {
          switch (e.k) {
            case "num": return 0;
            case "name": { const d = lets.get(e.name); return d ? need(d, ms) : 0; }
            case "neg": case "not": return need(e.e, ms);
            case "prev": return need(e.e, ms) + (e.n * ms) / base;
            case "on": return need(e.e, tfToMs(e.tf));
            case "bin": return Math.max(need(e.l, ms), need(e.r, ms)) + 1;
            case "call": {
              const d = FUNCTIONS[e.fn], inside = unfold(e);
              if (inside) return need(inside, ms);
              if (e.fn === "avwap") return Math.max(0, (Date.now() - (e.args[0] as { v: number }).v) / base) + 50;
              if (e.fn === "same_time_avg") return ((e.args[1] as { v: number }).v + 5) * 86_400_000 / base * 1.5 + need(e.args[0], ms);
              // Recursive averages keep a fading memory; 8 lengths leaves well under 0.1% for EMA and Wilder alike.
              const lens = d.args.flatMap((k, i) => (k === "len" ? [(e.args[i] as { v: number }).v] : [])), len = d.mem ? d.mem(lens) : lens.reduce((a, v) => a + v, 0) * 8;
              const day = /day|^vwap|range_/.test(e.fn) ? (5 * 86_400_000) / ms : 0;
              const inner = e.args.reduce((a, x, i) => (d.args[i] === "src" || d.args[i] === "cond" ? Math.max(a, need(x, ms)) : a), 0);
              return ((len + day) * ms) / base + inner;
            }
          }
        };
        let max = 100;
        const see = (e?: Expr) => { if (e) max = Math.max(max, need(e, base)); };
        ast.lets.forEach((l) => see(l.e));
        [ast.long, ast.short, ast.exitLong, ast.exitShort].forEach(see);
        for (const d of [ast.stop, ast.target, ast.trail?.dist]) {
          if (d?.k === "price") see(d.e);
          if (d?.k === "level") { see(d.long); see(d.short); }
        }
        return Math.ceil(max);
      },
      evaluate(s) {
        const ev = evaluator(s), ms = tfToMs(s.tf);
        const { allow: known } = storeOf(s), hours = JSON.stringify([ast.sessions, ast.window, ast.days]);
        let allow = known.get(hours);
        if (!allow) {
          allow = new Uint8Array(s.length);
          const filtered = ast.sessions.length > 0 || !!ast.window || ast.days.length > 0;
          // The entry fills when this bar closes, so that is the moment to test.
          for (let i = 0; i < s.length; i++) allow[i] = !filtered || tradingAllowed(ast, s.t[i] + ms) ? 1 : 0;
          known.set(hours, allow);
        }
        const flags = (key: string, f: (t: number) => boolean) => {
          let a = known.get(key);
          if (!a) { a = new Uint8Array(s.length); for (let i = 0; i < s.length; i++) a[i] = f(s.t[i] + ms) ? 1 : 0; known.set(key, a); }
          return a;
        };
        const pad = (ast.avoidNews ?? 0) * 60_000, news = newsFor(s.symbol);
        return {
          legs: ast.legs,
          quiet: pad ? flags(`news ${pad}`, (t) => nearNews(t, pad, pad, news)) : null,
          // On long bars the next close may already be too late, so look at least one bar ahead.
          newsExit: ast.closeBeforeNews ? flags(`news exit ${pad}`, (t) => { const e = nextNews(t + 1, news); return e !== null && e.t <= t + Math.max(pad, ms); }) : null,
          long: ast.long ? ev.arr(ast.long) : null, short: ast.short ? ev.arr(ast.short) : null,
          exitLong: ast.exitLong ? ev.arr(ast.exitLong) : null, exitShort: ast.exitShort ? ev.arr(ast.exitShort) : null,
          allow,
          stop: rule(ev, ast.stop!), target: ast.target ? rule(ev, ast.target) : null,
          trail: ast.trail ? { dist: rule(ev, ast.trail.dist), afterR: ast.trail.afterR } : null,
        };
      },
      plot(s) { const ev = evaluator(s); return plots.map((def) => ({ def, values: ev.arr(def.e) })); },
    },
  };
}

/** True when the rules use points someone drew. Those belong to one market, so they mean nothing on another. */
export function usesDrawings(ast: StrategyAst): boolean {
  let hit = false; const see = (e?: Expr) => { if (e) walk(e, (x) => { if (x.k === "call" && DRAWN.has(x.fn)) hit = true; }); }, dist = (d?: Distance) => { if (d?.k === "price") see(d.e); if (d?.k === "level") { see(d.long); see(d.short); } };
  const used = new Set<string>(), lets = new Map(ast.lets.map((l) => [l.name, l.e])), names = (e?: Expr) => { if (e) walk(e, (x) => { if (x.k === "name" && lets.has(x.name) && !used.has(x.name)) { used.add(x.name); names(lets.get(x.name)); } }); };
  for (const e of [ast.long, ast.short, ast.exitLong, ast.exitShort]) { see(e); names(e); }
  for (const d of [ast.stop, ast.target, ast.trail?.dist]) { dist(d); if (d?.k === "price") names(d.e); if (d?.k === "level") { names(d.long); names(d.short); } }
  for (const n of used) see(lets.get(n));
  return hit;
}

/** Names used by an expression, for documentation views. */
export function functionsUsed(ast: StrategyAst): string[] {
  const out = new Set<string>();
  for (const l of ast.lets) walk(l.e, (e) => { if (e.k === "call") out.add(e.fn); });
  for (const r of [ast.long, ast.short]) if (r) walk(r, (e) => { if (e.k === "call") out.add(e.fn); });
  return [...out];
}

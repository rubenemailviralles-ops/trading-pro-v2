/**
 * Indicators. Pure functions: Float64Array in, Float64Array out. NaN means "not enough data yet".
 * Value i depends only on inputs 0..i; the no-lookahead test checks this for every function.
 */
import type { BarSeries } from "../types";
import { inWindow, minuteOfDay, type Zone } from "../time";

type F = Float64Array;
const nan = (n: number): F => new Float64Array(n).fill(NaN);
const firstValid = (x: F): number => { let i = 0; while (i < x.length && x[i] !== x[i]) i++; return i; };

export function sma(x: F, len: number): F {
  const out = nan(x.length), s = firstValid(x);
  let sum = 0;
  for (let i = s; i < x.length; i++) {
    sum += x[i];
    if (i - s >= len) sum -= x[i - len];
    if (i - s >= len - 1) out[i] = sum / len;
  }
  return out;
}

/** Recursive smoothing seeded with the SMA of the first `len` values. */
function smooth(x: F, len: number, alpha: number): F {
  const out = nan(x.length), s = firstValid(x);
  let sum = 0, prev = NaN;
  for (let i = s; i < x.length; i++) {
    const k = i - s;
    if (k < len - 1) sum += x[i];
    else if (k === len - 1) out[i] = prev = (sum + x[i]) / len;
    else out[i] = prev = prev + alpha * (x[i] - prev);
  }
  return out;
}
export const ema = (x: F, len: number): F => smooth(x, len, 2 / (len + 1));
/** Wilder's smoothing, used by RSI, ATR and ADX. */
export const rma = (x: F, len: number): F => smooth(x, len, 1 / len);

export function wma(x: F, len: number): F {
  const out = nan(x.length), s = firstValid(x), den = (len * (len + 1)) / 2;
  for (let i = s + len - 1; i < x.length; i++) {
    let sum = 0;
    for (let k = 0; k < len; k++) sum += x[i - k] * (len - k);
    out[i] = sum / den;
  }
  return out;
}

export function stdev(x: F, len: number): F {
  const out = nan(x.length), m = sma(x, len);
  for (let i = firstValid(m); i < x.length; i++) {
    const a = m[i];
    let s = 0;
    for (let k = i - len + 1; k <= i; k++) { const d = x[k] - a; s += d * d; }
    out[i] = Math.sqrt(s / len);
  }
  return out;
}

export function rsi(x: F, len: number): F {
  const n = x.length, up = nan(n), dn = nan(n);
  for (let i = 1; i < n; i++) { const d = x[i] - x[i - 1]; if (d === d) { up[i] = d > 0 ? d : 0; dn[i] = d < 0 ? -d : 0; } }
  const u = rma(up, len), d = rma(dn, len), out = nan(n);
  for (let i = 0; i < n; i++) if (u[i] === u[i]) out[i] = d[i] === 0 ? (u[i] === 0 ? 50 : 100) : 100 - 100 / (1 + u[i] / d[i]);
  return out;
}

export function tr(s: BarSeries): F {
  const n = s.length, { h, l, c } = s, out = new Float64Array(n);
  if (n) out[0] = h[0] - l[0];
  // The true range is the bar's range stretched to include the previous close.
  for (let i = 1; i < n; i++) { const p = c[i - 1]; out[i] = (h[i] > p ? h[i] : p) - (l[i] < p ? l[i] : p); }
  return out;
}
export const atr = (s: BarSeries, len: number): F => rma(tr(s), len);

/** Rolling extreme in O(n) with a monotonic queue. sign = 1 for max, -1 for min. */
function extreme(x: F, len: number, sign: 1 | -1): F {
  const n = x.length, out = nan(n), q = new Int32Array(n), s = firstValid(x);
  let head = 0, tail = 0;
  for (let i = s; i < n; i++) {
    while (tail > head && sign * x[q[tail - 1]] <= sign * x[i]) tail--;
    q[tail++] = i;
    if (q[head] <= i - len) head++;
    if (i - s >= len - 1) out[i] = x[q[head]];
  }
  return out;
}
export const highest = (x: F, len: number): F => extreme(x, len, 1);
export const lowest = (x: F, len: number): F => extreme(x, len, -1);

export function change(x: F, len: number): F {
  const out = nan(x.length);
  for (let i = len; i < x.length; i++) out[i] = x[i] - x[i - len];
  return out;
}
export function roc(x: F, len: number): F {
  const out = nan(x.length);
  for (let i = len; i < x.length; i++) out[i] = (x[i] / x[i - len] - 1) * 100;
  return out;
}

export function macd(x: F, fast: number, slow: number, signal: number): { line: F; signal: F; hist: F } {
  const a = ema(x, fast), b = ema(x, slow);
  const line = a.map((v, i) => v - b[i]);
  const sig = ema(line, signal);
  return { line, signal: sig, hist: line.map((v, i) => v - sig[i]) };
}

export function bollinger(x: F, len: number, mult: number): { upper: F; lower: F } {
  const m = sma(x, len), d = stdev(x, len);
  return { upper: m.map((v, i) => v + mult * d[i]), lower: m.map((v, i) => v - mult * d[i]) };
}

export function stochK(s: BarSeries, len: number, smoothing: number): F {
  const hh = highest(s.h, len), ll = lowest(s.l, len);
  const raw = s.c.map((c, i) => (hh[i] === ll[i] ? 50 : ((c - ll[i]) / (hh[i] - ll[i])) * 100));
  return sma(raw, smoothing);
}

export function dmi(s: BarSeries, len: number): { plus: F; minus: F; adx: F } {
  const n = s.length, p = nan(n), m = nan(n), range = tr(s);
  if (n) range[0] = NaN;
  for (let i = 1; i < n; i++) {
    const up = s.h[i] - s.h[i - 1], dn = s.l[i - 1] - s.l[i];
    p[i] = up > dn && up > 0 ? up : 0;
    m[i] = dn > up && dn > 0 ? dn : 0;
  }
  const a = rma(range, len), ps = rma(p, len), ms = rma(m, len);
  const plus = new Float64Array(n), minus = new Float64Array(n), dx = new Float64Array(n);
  for (let i = 0; i < n; i++) {
    const u = a[i] === 0 ? 0 : (100 * ps[i]) / a[i], d = a[i] === 0 ? 0 : (100 * ms[i]) / a[i], t = u + d;
    plus[i] = u; minus[i] = d; dx[i] = t === 0 ? 0 : (100 * Math.abs(u - d)) / t;
  }
  return { plus, minus, adx: rma(dx, len) };
}

export function supertrend(s: BarSeries, mult: number, len: number): { line: F; dir: F } {
  const n = s.length, a = atr(s, len), line = nan(n), dir = nan(n);
  let up = NaN, lo = NaN, d = 1;
  for (let i = 0; i < n; i++) {
    if (a[i] !== a[i]) continue;
    const mid = (s.h[i] + s.l[i]) / 2, bu = mid + mult * a[i], bl = mid - mult * a[i], pc = i ? s.c[i - 1] : s.c[i];
    const nu = up !== up || bu < up || pc > up ? bu : up;
    const nl = lo !== lo || bl > lo || pc < lo ? bl : lo;
    if (up === up) d = d === 1 ? (s.c[i] < nl ? -1 : 1) : s.c[i] > nu ? 1 : -1;
    up = nu; lo = nl; dir[i] = d; line[i] = d === 1 ? lo : up;
  }
  return { line, dir };
}

const DAY = 86_400_000;

/** Volume-weighted average price, reset at 00:00 UTC. Falls back to equal weights when a feed has no volume. */
export function vwap(s: BarSeries): F {
  const out = nan(s.length);
  let day = -1, pv = 0, vol = 0;
  for (let i = 0; i < s.length; i++) {
    const d = Math.floor(s.t[i] / DAY);
    if (d !== day) { day = d; pv = 0; vol = 0; }
    const w = s.v[i] > 0 ? s.v[i] : 1e-9;
    pv += ((s.h[i] + s.l[i] + s.c[i]) / 3) * w; vol += w;
    out[i] = pv / vol;
  }
  return out;
}

/** High, low and close of the previous UTC day that has data, plus today's open. */
export function dayLevels(s: BarSeries): { high: F; low: F; close: F; open: F } {
  const n = s.length, high = nan(n), low = nan(n), close = nan(n), open = nan(n);
  let day = -1, h = NaN, l = NaN, ph = NaN, pl = NaN, pc = NaN, o = NaN;
  for (let i = 0; i < n; i++) {
    const d = Math.floor(s.t[i] / DAY);
    if (d !== day) {
      if (day !== -1) { ph = h; pl = l; pc = s.c[i - 1]; }
      day = d; h = s.h[i]; l = s.l[i]; o = s.o[i];
    } else { h = Math.max(h, s.h[i]); l = Math.min(l, s.l[i]); }
    high[i] = ph; low[i] = pl; close[i] = pc; open[i] = o;
  }
  return { high, low, close, open };
}

/**
 * High/low of a daily clock window (opening range, Asian range). Undefined while the window is
 * forming, then holds until the next one starts, so a half-built range can never trigger a trade.
 */
export function windowRange(s: BarSeries, tfMs: number, from: number, to: number, zone: Zone): { high: F; low: F } {
  const n = s.length, high = nan(n), low = nan(n);
  let h = NaN, l = NaN, building = false, dh = NaN, dl = NaN;
  for (let i = 0; i < n; i++) {
    if (inWindow(minuteOfDay(zone, s.t[i]), from, to)) {
      if (!building) { building = true; h = -Infinity; l = Infinity; }
      h = Math.max(h, s.h[i]); l = Math.min(l, s.l[i]);
      dh = dl = NaN;
      // The bar whose close is the end of the window completes the range.
      if (!inWindow(minuteOfDay(zone, s.t[i] + tfMs), from, to)) { dh = h; dl = l; building = false; }
    } else if (building) { dh = h; dl = l; building = false; }
    high[i] = dh; low[i] = dl;
  }
  return { high, low };
}

/**
 * Aggregates to a higher timeframe and records, for each base bar, the last higher bar that had
 * already CLOSED by the time the base bar closed (-1 if none).
 */
export function resample(s: BarSeries, baseMs: number, htfMs: number): { series: BarSeries; index: Int32Array } {
  const n = s.length, index = new Int32Array(n).fill(-1);
  // Weeks start on Monday; the epoch was a Thursday.
  const anchor = htfMs % 604_800_000 === 0 ? 4 * DAY : 0;
  const bucket = (t: number) => Math.floor((t - anchor) / htfMs);
  const t: number[] = [], o: number[] = [], h: number[] = [], l: number[] = [], c: number[] = [], v: number[] = [];
  let cur = NaN;
  for (let i = 0; i < n; i++) {
    const b = bucket(s.t[i]);
    if (b !== cur) {
      cur = b;
      t.push(b * htfMs + anchor); o.push(s.o[i]); h.push(s.h[i]); l.push(s.l[i]); c.push(s.c[i]); v.push(s.v[i]);
    } else {
      const k = t.length - 1;
      h[k] = Math.max(h[k], s.h[i]); l[k] = Math.min(l[k], s.l[i]); c[k] = s.c[i]; v[k] += s.v[i];
    }
    const k = t.length - 1;
    index[i] = t[k] + htfMs <= s.t[i] + baseMs ? k : k - 1;
  }
  const f = (a: number[]) => Float64Array.from(a);
  return { series: { symbol: s.symbol, tf: s.tf, length: t.length, t: f(t), o: f(o), h: f(h), l: f(l), c: f(c), v: f(v) }, index };
}

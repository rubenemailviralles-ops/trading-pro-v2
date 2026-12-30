/**
 * Building blocks for the wider indicator set. Same rules as index.ts: NaN means "no value yet", and value i depends
 * only on bars 0..i. Everything that can be written with these is written in the rule language itself (lang/macros.ts),
 * so the backtest, live trading and every export share one definition.
 */
import type { BarSeries } from "../types";
import { ema, highest, lowest, atr, tr } from "./index";

type F = Float64Array;
const nan = (n: number): F => new Float64Array(n).fill(NaN), ok = (x: number) => x === x, DAY = 86_400_000;
const firstValid = (x: F): number => { let i = 0; while (i < x.length && !ok(x[i])) i++; return i; };
/** Runs f on every full window of len values that starts after the first valid one. */
function windows(x: F, len: number, f: (i: number) => number): F { const out = nan(x.length); for (let i = firstValid(x) + len - 1; i < x.length; i++) out[i] = f(i); return out; }

export function cum(x: F): F { const out = nan(x.length); let sum = 0; for (let i = firstValid(x); i < x.length; i++) { if (ok(x[i])) sum += x[i]; out[i] = sum; } return out; }
export function daySum(s: BarSeries, x: F): F { let day = -1, sum = 0; return x.map((v, i) => { const d = Math.floor(s.t[i] / DAY); if (d !== day) { day = d; sum = 0; } if (ok(v)) sum += v; return sum; }); }
export function meandev(x: F, len: number): F { return windows(x, len, (i) => { let m = 0, d = 0; for (let k = i - len + 1; k <= i; k++) m += x[k]; m /= len; for (let k = i - len + 1; k <= i; k++) d += Math.abs(x[k] - m); return d / len; }); }
/** The straight line of best fit through the last len values, read `back` bars before the newest. */
export function linreg(x: F, len: number, back: number): F {
  const mx = (len - 1) / 2, sxx = (len * (len * len - 1)) / 12;
  return windows(x, len, (i) => { let my = 0, sxy = 0; for (let k = 0; k < len; k++) my += x[i - len + 1 + k]; my /= len; for (let k = 0; k < len; k++) sxy += (k - mx) * (x[i - len + 1 + k] - my); return my + (sxx ? sxy / sxx : 0) * (len - 1 - back - mx); });
}
export function correlation(x: F, y: F, len: number): F {
  const out = nan(x.length);
  for (let i = Math.max(firstValid(x), firstValid(y)) + len - 1; i < x.length; i++) {
    let mx = 0, my = 0, a = 0, b = 0, c = 0; for (let k = i - len + 1; k <= i; k++) { mx += x[k]; my += y[k]; } mx /= len; my /= len;
    for (let k = i - len + 1; k <= i; k++) { const p = x[k] - mx, q = y[k] - my; a += p * q; b += p * p; c += q * q; }
    out[i] = b > 0 && c > 0 ? a / Math.sqrt(b * c) : NaN;
  }
  return out;
}
export function percentrank(x: F, len: number): F { return windows(x, len + 1, (i) => { let c = 0; for (let k = 1; k <= len; k++) if (x[i - k] <= x[i]) c++; return (c / len) * 100; }); }
export function percentile(x: F, len: number, pct: number): F { return windows(x, len, (i) => x.slice(i - len + 1, i + 1).sort()[Math.min(len, Math.max(1, Math.ceil((pct / 100) * len))) - 1]); }
/** Length of the current run of rises (positive) or falls (negative). */
export function updown(x: F): F { const out = nan(x.length); let r = 0; for (let i = firstValid(x); i < x.length; i++) { const d = x[i] - x[i - 1]; r = d > 0 ? (r <= 0 ? 1 : r + 1) : d < 0 ? (r >= 0 ? -1 : r - 1) : 0; out[i] = r; } return out; }
function weighted(x: F, w: number[]): F { const len = w.length, sum = w.reduce((a, b) => a + b, 0); return windows(x, len, (i) => { let s = 0; for (let k = 0; k < len; k++) s += x[i - len + 1 + k] * w[k]; return s / sum; }); }
export function alma(x: F, len: number, offset: number, sigma: number): F { const m = offset * (len - 1), s = len / sigma; return weighted(x, Array.from({ length: len }, (_, k) => Math.exp(-((k - m) ** 2) / (2 * s * s)))); }
export function hamming(x: F, len: number): F { return weighted(x, Array.from({ length: len }, (_, k) => (len === 1 ? 1 : 0.54 - 0.46 * Math.cos((2 * Math.PI * k) / (len - 1))))); }
/** Rank correlation between time and price, -100 to 100. Equal values share the average rank. */
export function rci(x: F, len: number): F {
  return windows(x, len, (i) => { let d2 = 0; for (let k = 0; k < len; k++) { const v = x[i - k]; let above = 0, same = 0; for (let j = 0; j < len; j++) { if (x[i - j] > v) above++; else if (x[i - j] === v) same++; } const d = k - (above + (same - 1) / 2); d2 += d * d; } return len > 1 ? 100 * (1 - (6 * d2) / (len * (len * len - 1))) : 0; });
}
export function kama(x: F, len: number, fast: number, slow: number): F {
  const out = nan(x.length), f = 2 / (fast + 1), s = 2 / (slow + 1), a0 = firstValid(x); let prev = NaN;
  for (let i = a0 + len; i < x.length; i++) { let v = 0; for (let k = i - len + 1; k <= i; k++) v += Math.abs(x[k] - x[k - 1]); const er = v ? Math.abs(x[i] - x[i - len]) / v : 0, a = (er * (f - s) + s) ** 2; if (!ok(prev)) prev = x[i]; out[i] = prev = a * x[i] + (1 - a) * prev; }
  return out;
}
export function mcginley(x: F, len: number): F { const e = ema(x, len), out = nan(x.length); let p = NaN; for (let i = 0; i < x.length; i++) { if (!ok(e[i])) continue; p = ok(p) ? p + (x[i] - p) / (len * (x[i] / p) ** 4) : e[i]; out[i] = p; } return out; }
export function fisher(s: BarSeries, len: number): F {
  const m = s.h.map((h, i) => (h + s.l[i]) / 2), hi = highest(m, len), lo = lowest(m, len), out = nan(s.length); let v = 0, f = 0;
  for (let i = len - 1; i < s.length; i++) { const w = hi[i] - lo[i]; v = 0.66 * ((w ? (m[i] - lo[i]) / w : 0.5) - 0.5) + 0.67 * v; v = v > 0.99 ? 0.999 : v < -0.99 ? -0.999 : v; out[i] = f = 0.5 * Math.log((1 + v) / (1 - v)) + 0.5 * f; }
  return out;
}
export function psar(s: BarSeries, start: number, step: number, max: number): F {
  const n = s.length, out = nan(n); if (n < 2) return out;
  let up = s.c[1] > s.c[0], ep = up ? s.h[1] : s.l[1], sar = up ? s.l[0] : s.h[0], af = start;
  for (let i = 1; i < n; i++) {
    sar += af * (ep - sar);
    let turned = i === 1;
    if (up ? sar > s.l[i] : sar < s.h[i]) { turned = true; up = !up; sar = up ? Math.min(s.l[i], ep) : Math.max(s.h[i], ep); ep = up ? s.h[i] : s.l[i]; af = start; }
    if (!turned && (up ? s.h[i] > ep : s.l[i] < ep)) { ep = up ? s.h[i] : s.l[i]; af = Math.min(af + step, max); }
    // Never inside the two bars before.
    const j = Math.max(0, i - 2); sar = up ? Math.min(sar, s.l[i - 1], s.l[j]) : Math.max(sar, s.h[i - 1], s.h[j]);
    out[i] = sar;
  }
  return out;
}
export function vstop(s: BarSeries, len: number, mult: number): F {
  const a = atr(s, len), r = tr(s), out = nan(s.length); let up = true, hi = NaN, lo = NaN, stop = NaN;
  for (let i = 0; i < s.length; i++) {
    const c = s.c[i], w = ok(a[i]) ? a[i] * mult : r[i];
    hi = ok(hi) ? Math.max(hi, c) : c; lo = ok(lo) ? Math.min(lo, c) : c;
    stop = !ok(stop) ? c : up ? Math.max(stop, hi - w) : Math.min(stop, lo + w);
    const now = c >= stop; if (now !== up) { hi = lo = c; stop = now ? c - w : c + w; } up = now;
    if (ok(a[i])) out[i] = stop;
  }
  return out;
}
/** Is bar p the highest (sign 1) or lowest of the `left` bars before it and the `right` after it? */
function isPivot(x: F, p: number, left: number, right: number, sign: number): boolean {
  if (p - left < 0 || !ok(x[p - left])) return false;
  for (let k = p - left; k < p; k++) if (sign * x[k] > sign * x[p]) return false;
  for (let k = p + 1; k <= p + right; k++) if (sign * x[k] >= sign * x[p]) return false;
  return true;
}
/** Price of the last swing point. It is known only once `right` more bars have closed, so it appears then. */
export function pivot(x: F, left: number, right: number, sign: 1 | -1): F { let v = NaN; return x.map((_, i) => { if (i >= right && isPivot(x, i - right, left, right, sign)) v = x[i - right]; return v; }); }
/** The straight line through the last two swing points, carried on to the right. */
export function trendline(x: F, left: number, right: number, sign: 1 | -1): F { let a = -1, b = -1; return x.map((_, i) => { if (i >= right && isPivot(x, i - right, left, right, sign)) { a = b; b = i - right; } return a < 0 ? NaN : x[b] + ((x[b] - x[a]) / (b - a)) * (i - b); }); }
/** 1 on the bar where price made a further low (or high) at a swing but the oscillator did not. */
export function divergence(s: BarSeries, x: F, left: number, right: number, sign: 1 | -1): F {
  const p = sign > 0 ? s.h : s.l; let a = -1;
  return x.map((_, i) => { const b = i - right; if (b < 0 || !isPivot(x, b, left, right, sign)) return 0; const hit = a >= 0 && b - a >= 5 && b - a <= 60 && sign * p[b] > sign * p[a] && sign * x[b] < sign * x[a]; a = b; return hit ? 1 : 0; });
}
/** Swings of at least dev percent. which: 1 the latest swing high, -1 the latest swing low, 0 the direction of the current swing. */
export function zigzag(s: BarSeries, dev: number, which: 1 | 0 | -1): F {
  let hi = NaN, lo = NaN, dir = 0; const k = dev / 100;
  return s.c.map((_, i) => {
    const h = s.h[i], l = s.l[i];
    if (!i) { hi = h; lo = l; }
    else if (dir === 0) { hi = Math.max(hi, h); lo = Math.min(lo, l); if (hi >= lo * (1 + k)) dir = h === hi ? 1 : -1; }
    else if (dir > 0) { if (h > hi) hi = h; else if (l <= hi * (1 - k)) { dir = -1; lo = l; } }
    else if (l < lo) lo = l; else if (h >= lo * (1 + k)) { dir = 1; hi = h; }
    return dir === 0 ? NaN : which > 0 ? hi : which < 0 ? lo : dir;
  });
}
/** How many bars ago the highest (or lowest) of the last len values was. */
export function age(x: F, len: number, sign: 1 | -1): F { const e = sign > 0 ? highest(x, len) : lowest(x, len); return x.map((_, i) => { if (!ok(e[i])) return NaN; let k = 0; while (x[i - k] !== e[i]) k++; return k; }); }
/** Average of the values at this time of day on the last `days` days that have one. */
export function sameTime(s: BarSeries, x: F, days: number): F {
  const past = new Map<number, number[]>();
  return x.map((v, i) => { const k = ((s.t[i] % DAY) + DAY) % DAY; let a = past.get(k); if (!a) past.set(k, (a = [])); const out = a.length === days ? a.reduce((p, q) => p + q, 0) / days : NaN; a.push(v); if (a.length > days) a.shift(); return out; });
}

// ---------- Things a person drew. Each one counts from the bar of its last point, never before.
export function line(s: BarSeries, t1: number, p1: number, t2: number, p2: number, from: number): F { const start = Math.max(t1, t2, from), m = t2 === t1 ? 0 : (p2 - p1) / (t2 - t1); return s.t.map((t) => (t >= start ? p1 + m * (t - t1) : NaN)); }
export const level = (s: BarSeries, from: number, p: number): F => s.t.map((t) => (t >= from ? p : NaN));
export const after = (s: BarSeries, from: number): F => s.t.map((t) => (t >= from ? 1 : 0));
/** VWAP from one bar on. Without the bars back to that point there is no right answer, so there is none. */
export function avwap(s: BarSeries, from: number): F {
  if (!s.length || s.t[0] > from) return nan(s.length);
  let pv = 0, vol = 0; return s.t.map((t, i) => { if (t < from) return NaN; const w = s.v[i] > 0 ? s.v[i] : 1e-9; pv += ((s.h[i] + s.l[i] + s.c[i]) / 3) * w; vol += w; return pv / vol; });
}

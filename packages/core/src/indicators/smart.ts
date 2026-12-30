/**
 * Price action building blocks that "smart money" strategies are described with: fair value gaps, order blocks,
 * and memory of what happened earlier (a sweep, a break) so that steps can follow each other.
 * As everywhere, value i depends only on bars 0..i.
 */
import type { BarSeries } from "../types";
import { atr, tr } from "./index";
import { pivot } from "./more";

type F = Float64Array;
const nan = (n: number): F => new Float64Array(n).fill(NaN), ok = (x: number) => x === x;

/**
 * Fair value gaps: three candles where the third leaves a gap to the first. `min` is the smallest gap that counts, as a
 * share of the average range. The newest gap is kept until a candle closes through it, which turns it into an inverse gap.
 * which: 0/1 top and bottom of the bullish gap, 2/3 of the bearish one, 4/5 a new one formed on this bar, 6/7 inverse gap up/down on this bar.
 */
export function gaps(s: BarSeries, min: number, which: number): F {
  const n = s.length, out = nan(n), a = atr(s, 14), r = tr(s); let bt = NaN, bb = NaN, st = NaN, sb = NaN;
  for (let i = 0; i < n; i++) {
    const c = s.c[i], up = ok(st) && c > st, down = ok(bb) && c < bb;
    if (down) bt = bb = NaN; if (up) st = sb = NaN;
    let nb = false, ns = false;
    if (i >= 2) {
      const least = min * (ok(a[i]) ? a[i] : r[i]);
      if (s.l[i] - s.h[i - 2] > least) { bt = s.l[i]; bb = s.h[i - 2]; nb = true; }
      if (s.l[i - 2] - s.h[i] > least) { st = s.l[i - 2]; sb = s.h[i]; ns = true; }
    }
    out[i] = which === 0 ? bt : which === 1 ? bb : which === 2 ? st : which === 3 ? sb : +(which === 4 ? nb : which === 5 ? ns : which === 6 ? up : down);
  }
  return out;
}
/** Order block: the last opposite candle before price broke the last swing point. Kept until a candle closes through it. which: 0/1 top and bottom of the bullish one, 2/3 of the bearish one. */
export function blocks(s: BarSeries, left: number, right: number, which: number): F {
  const n = s.length, out = nan(n), up = which < 2, lv = up ? pivot(s.h, left, right, 1) : pivot(s.l, left, right, -1); let top = NaN, bottom = NaN;
  for (let i = 1; i < n; i++) {
    if (up ? s.c[i] < bottom : s.c[i] > top) top = bottom = NaN;
    if (up ? s.c[i] > lv[i] && s.c[i - 1] <= lv[i - 1] : s.c[i] < lv[i] && s.c[i - 1] >= lv[i - 1]) for (let k = i - 1; k >= Math.max(0, i - 50); k--) if (up ? s.c[k] < s.o[k] : s.c[k] > s.o[k]) { top = s.h[k]; bottom = s.l[k]; break; }
    out[i] = which % 2 ? bottom : top;
  }
  return out;
}
/** The value on the last bar where the condition held. */
export function valueWhen(c: F, x: F): F { let v = NaN; return x.map((y, i) => { if (c[i] === 1) v = y; return v; }); }
/** Lowest (or highest) value since the condition last became true. */
export function since(c: F, x: F, sign: 1 | -1): F { let v = NaN; return x.map((y, i) => { if (c[i] === 1 && (i === 0 || c[i - 1] !== 1)) v = y; else if (ok(v) && ok(y)) v = sign > 0 ? Math.max(v, y) : Math.min(v, y); return v; }); }
/** 1 only the first time the condition holds after the start last became true, so one setup gives one signal. */
export function firstSince(start: F, c: F): F { let armed = false; return c.map((y, i) => { if (start[i] === 1 && (i === 0 || start[i - 1] !== 1)) armed = true; if (armed && y === 1) { armed = false; return 1; } return 0; }); }
/** The nearer of two levels on that side of the close. None when neither is on that side. */
export function nextLevel(s: BarSeries, a: F, b: F, sign: 1 | -1): F { return s.c.map((c, i) => { const p = sign * (a[i] - c) > 0 ? a[i] : NaN, q = sign * (b[i] - c) > 0 ? b[i] : NaN; return !ok(p) ? q : !ok(q) ? p : sign > 0 ? Math.min(p, q) : Math.max(p, q); }); }

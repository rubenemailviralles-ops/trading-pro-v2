/**
 * Looks for strategies automatically, and works hard at not being fooled by them.
 *
 * Try a thousand ideas on one price history and some will look brilliant by accident. So every idea
 * has to pass four checks, in this order:
 *   1. Enough trades to mean anything, on the first 70% of history. Only this part guides the search.
 *   2. Better than luck. The same trades are reshuffled hundreds of times with any edge removed, and each
 *      time the BEST of all the ideas tried is noted. A real idea has to beat what the best of that many
 *      useless ideas usually reaches (White's reality check, on weekly results).
 *   3. Still works on the last 30%, which the search never looked at.
 *   4. Still works when its numbers are nudged.
 * No prices are invented anywhere: only results of real trades are reshuffled.
 */
import { DEFS, FILTERS, TRIGGERS } from "../learn";
import { tunables, withValues } from "../robust";
import { compile } from "../lang/compile";
import { tfToMs, type Timeframe } from "../types";

export const BUILD_SHARE = 0.7, MIN_TRADES = 40;
const WEEK = 7 * 86_400_000;
type Rnd = () => number;
export interface Idea { trigger: number; filters: number[]; stop: number; exit: { k: "target" | "trail"; x: number }; breakeven: boolean; partial: boolean; session: string; side: "both" | "long" | "short" }

export const seeded = (seed: number): Rnd => { let s = seed | 0; return () => { s = (s + 0x6d2b79f5) | 0; let x = Math.imul(s ^ (s >>> 15), 1 | s); x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x; return ((x ^ (x >>> 14)) >>> 0) / 4294967296; }; };
const pick = <T,>(r: Rnd, a: readonly T[]) => a[Math.floor(r() * a.length)];
const fits = (tf: Timeframe) => { const m = tfToMs(tf) / 60_000, ok = (a: typeof TRIGGERS) => a.flatMap((x, i) => (x.minutes === undefined || m <= x.minutes ? [i] : [])); return { triggers: ok(TRIGGERS), filters: ok(FILTERS), sessions: m <= 60 ? ["", "", "london", "newyork", "london, newyork"] : [""] }; };
const STOPS = [1, 1.5, 2, 3], TARGETS = [1.5, 2, 3, 4], TRAILS = [2, 3, 4];
const exitOf = (r: Rnd): Idea["exit"] => (r() < 0.65 ? { k: "target", x: pick(r, TARGETS) } : { k: "trail", x: pick(r, TRAILS) });
const some = (r: Rnd, from: number[]) => { const n = pick(r, [0, 1, 1, 2]), out = new Set<number>(); for (let k = 0; k < n; k++) out.add(pick(r, from)); return [...out].sort((a, b) => a - b); };

export function randomIdea(r: Rnd, tf: Timeframe): Idea {
  const f = fits(tf);
  return { trigger: pick(r, f.triggers), filters: some(r, f.filters), stop: pick(r, STOPS), exit: exitOf(r), breakeven: r() < 0.25, partial: r() < 0.2, session: pick(r, f.sessions), side: pick(r, ["both", "both", "both", "long", "short"]) };
}
/** Changes one or two things about an idea that did well on the build part. */
export function mutate(x: Idea, r: Rnd, tf: Timeframe): Idea {
  const n: Idea = { ...x }, fresh = randomIdea(r, tf);
  for (let k = r() < 0.5 ? 1 : 2; k > 0; k--) { const key = pick(r, ["trigger", "filters", "filters", "stop", "exit", "breakeven", "partial", "session", "side"] as const); (n as unknown as Record<string, unknown>)[key] = fresh[key]; }
  return n;
}
export const ideaKey = (x: Idea) => JSON.stringify([x.trigger, x.filters, x.stop, x.exit, x.breakeven, x.partial, x.session, x.side]);
export const ideaName = (x: Idea) => TRIGGERS[x.trigger].say;
export function describeIdea(x: Idea): string {
  return [...x.filters.map((i) => FILTERS[i].say.toLowerCase().replace(/\b(ema|rsi|adx|macd|vwap)\b/g, (m) => m.toUpperCase())), x.side === "both" ? "both directions" : `${x.side}s only`, x.session ? `${x.session.replace("newyork", "New York").replace("london", "London").replace(",", " and")} hours` : "", `stop ${x.stop} x ATR`, x.exit.k === "target" ? `target ${x.exit.x}R` : `trailing ${x.exit.x} x ATR`, x.breakeven ? "break-even at 1R" : "", x.partial ? "half off at 1R" : ""].filter(Boolean).join(", ");
}
export function ideaScript(x: Idea, risk = 1): string {
  const parts = [TRIGGERS[x.trigger], ...x.filters.map((i) => FILTERS[i])], defs = [...new Set([...parts.flatMap((p) => p.defs), "atr14"])], w = Math.max(...defs.map((d) => d.length));
  const rule = (s: "long" | "short") => `${s} when ${parts.map((p) => p[s]).join("\n  and ")}`;
  return [`strategy "${ideaName(x).replace(/"/g, "'").slice(0, 70)}"`, "", "# Found by the strategy search", ...defs.map((d) => `${d.padEnd(w)} = ${DEFS[d]}`), "", ...(x.side !== "short" ? [rule("long")] : []), ...(x.side !== "long" ? [rule("short")] : []), "", `stop ${x.stop} * atr14`, x.exit.k === "target" ? `target ${x.exit.x}R` : `trail ${x.exit.x} * atr14`, ...(x.partial ? ["take 50% at 1R"] : []), ...(x.breakeven ? ["breakeven at 1R"] : []), ...(x.session ? [`session ${x.session}`] : []), `risk ${risk}%`, ""].join("\n");
}

export interface Tried { idea: Idea; t: Float64Array; r: Float64Array }
export interface Part { trades: number; avgR: number; totalR: number }
const part = (x: Tried, from: number, to: number): Part => { let n = 0, s = 0; for (let i = 0; i < x.t.length; i++) if (x.t[i] >= from && x.t[i] < to) { n++; s += x.r[i]; } return { trades: n, avgR: n ? s / n : 0, totalR: s }; };
/** Results added up per week, so trades that overlap or cluster count as one piece of evidence. */
export function weekly(x: { t: Float64Array; r: Float64Array }, from: number, to: number): Float64Array {
  const out = new Float64Array(Math.max(1, Math.ceil((to - from) / WEEK)));
  for (let i = 0; i < x.t.length; i++) if (x.t[i] >= from && x.t[i] < to) out[Math.floor((x.t[i] - from) / WEEK)] += x.r[i];
  return out;
}
export const correlation = (a: Float64Array, b: Float64Array) => {
  const n = Math.min(a.length, b.length); let ma = 0, mb = 0; for (let i = 0; i < n; i++) { ma += a[i] / n; mb += b[i] / n; }
  let c = 0, va = 0, vb = 0; for (let i = 0; i < n; i++) { c += (a[i] - ma) * (b[i] - mb); va += (a[i] - ma) ** 2; vb += (b[i] - mb) ** 2; }
  return va && vb ? c / Math.sqrt(va * vb) : 0;
};
interface Weekly { w: Float64Array; mean: number; sd: number; score: number }
const summary = (w: Float64Array): Weekly => { let m = 0, q = 0; for (const x of w) m += x; m /= w.length; for (const x of w) q += (x - m) ** 2; const sd = Math.sqrt(q / Math.max(1, w.length - 1)); return { w, mean: m, sd, score: sd > 0 ? (m / sd) * Math.sqrt(w.length) : 0 }; };
/** How strong the evidence is on the build part. This alone steers the search. */
export const buildScore = (x: Tried, from: number, split: number) => (part(x, from, split).trades >= MIN_TRADES ? summary(weekly(x, from, split)).score : -Infinity);

/**
 * The best score that pure luck reaches among all these ideas, for each of many reshuffles. Weeks are
 * drawn in blocks of four, so runs of good or bad weeks survive. `rest` lets a page stay responsive.
 */
export async function luckyBest(all: Weekly[], rnd: Rnd, rounds = 500, rest: () => Promise<void> = async () => {}): Promise<number[]> {
  const n = all[0]?.w.length ?? 0, count = new Float64Array(n), out: number[] = [], use = all.filter((x) => x.sd > 0);
  for (let b = 0; b < rounds; b++) {
    count.fill(0);
    for (let k = 0; k < n; ) { let i = Math.floor(rnd() * n); for (let j = 0; j < 4 && k < n; j++, k++) { count[i]++; i = i + 1 === n ? 0 : i + 1; } }
    let best = -Infinity;
    for (const { w, mean, sd } of use) { let s = 0; for (let i = 0; i < n; i++) s += w[i] * count[i]; const z = ((s / n - mean) / sd) * Math.sqrt(n); if (z > best) best = z; }
    out.push(best);
    if (b % 10 === 9) await rest();
  }
  return out.sort((a, b) => a - b);
}

export type Verdict = "few" | "luck" | "unseen" | "fragile" | "passed";
export interface Judged { idea: Idea; script: string; verdict: Verdict; score: number; build: Part; unseen: Part; /** Share of nudged versions that also made money on the build part. */ nearby: number | null; /** Chance that the best of this many useless ideas would score this well. */ luck: number }
export interface SearchResult { tried: number; enough: number; bar: number; judged: Judged[]; split: number; counts: Record<Verdict, number> }

/** @param searches how many searches this market has had, this one included. Each one is another chance to be lucky, so the bar rises. */
export async function judge(tried: Tried[], from: number, to: number, opt: { searches?: number; risk?: number; seed?: number; rest?: () => Promise<void> } = {}): Promise<SearchResult> {
  const split = from + (to - from) * BUILD_SHARE, counts: Record<Verdict, number> = { few: 0, luck: 0, unseen: 0, fragile: 0, passed: 0 };
  const able = tried.map((x) => ({ x, build: part(x, from, split) })).filter((a) => { if (a.build.trades >= MIN_TRADES) return true; counts.few++; return false; }).map((a) => ({ ...a, s: summary(weekly(a.x, from, split)) }));
  const best = await luckyBest(able.map((a) => a.s), seeded(opt.seed ?? 1), 500, opt.rest);
  const bar = best.length && able.length ? best[Math.min(best.length - 1, Math.floor(best.length * (1 - 0.05 / Math.max(1, opt.searches ?? 1))))] : Infinity;
  const judged = able.map(({ x, build, s }): Judged => {
    const unseen = part(x, split, to + 1), above = best.filter((b) => b >= s.score).length;
    const holds = unseen.trades >= 10 && unseen.avgR > 0 && unseen.avgR >= build.avgR * 0.4;
    return { idea: x.idea, script: ideaScript(x.idea, opt.risk), verdict: s.score <= bar || build.avgR <= 0 ? "luck" : holds ? "passed" : "unseen", score: s.score, build, unseen, nearby: null, luck: best.length ? above / best.length : 1 };
  }).sort((a, b) => b.score - a.score);
  // Near-copies of one idea are one discovery. Keep the strongest of each entry.
  const seen = new Set<number>(), kept = judged.filter((j) => { if (j.verdict !== "passed") { counts[j.verdict]++; return true; } counts.passed++; if (seen.has(j.idea.trigger)) return false; seen.add(j.idea.trigger); return true; });
  return { tried: tried.length, enough: able.length, bar, judged: kept, split, counts };
}
/** Versions of a script with each number moved a fifth either way, one at a time. */
export function nudged(script: string): string[] {
  const p = tunables(script);
  return p.flatMap((x) => [0.8, 1.2].map((k) => { const v = x.whole ? Math.max(1, Math.round(x.value * k) === x.value ? x.value + Math.sign(k - 1) : Math.round(x.value * k)) : Math.round(x.value * k * 100) / 100; return withValues(script, [x], [v]); })).filter((s) => s !== script && compile(s).ok);
}

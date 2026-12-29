/**
 * Robustness: does an edge survive different settings, unseen data and different luck?
 * Everything here works on finished runs, so one pass over a grid of settings feeds the sweep,
 * the out-of-sample split and the walk-forward test alike.
 */
import { quantile } from "../analytics";
import type { Trade } from "../engine/backtest";
import { localClock } from "../time";

/** A number in the script that can be varied. */
export interface Tunable { id: string; line: number; start: number; end: number; value: number; text: string; whole: boolean }

export function tunables(source: string): Tunable[] {
  const out: Tunable[] = [];
  source.split(/\r?\n/).forEach((raw, i) => {
    const code = raw.replace(/#.*/, "").replace(/"[^"]*"/g, (s) => " ".repeat(s.length));
    if (/^\s*(strategy|risk|max|session|days|between|avoid)\b/.test(code)) return;
    // Skip clock times, timeframes, digits inside names, and look-back indexes such as [1].
    for (const m of code.matchAll(/(?<![\w.:[])(\d+(?:\.\d+)?)(?![\w.:]*:)(?!\d*[mhdw]\b)(?=\s*(?:R\b|%|[^\w.]|$))/g)) {
      const value = Number(m[1]);
      if (value <= 0) continue;
      const before = code.slice(0, m.index), depth = (before.match(/\(/g)?.length ?? 0) - (before.match(/\)/g)?.length ?? 0);
      const multiplier = /(bb_upper|bb_lower)\([^()]*,[^()]*,\s*$/.test(before) || /supertrend(_dir)?\(\s*$/.test(before);
      out.push({ id: `${i + 1}:${m.index}`, line: i + 1, start: m.index, end: m.index + m[1].length, value, text: raw, whole: (depth > 0 && !multiplier && !m[1].includes(".")) || /exit after\s*$/.test(before) });
    }
  });
  return out;
}
export function withValues(source: string, params: Tunable[], values: number[]): string {
  const lines = source.split(/\r?\n/);
  // Right to left, so earlier positions on a line stay valid.
  params.map((p, i) => ({ p, v: values[i] })).sort((a, b) => b.p.start - a.p.start).forEach(({ p, v }) => {
    lines[p.line - 1] = lines[p.line - 1].slice(0, p.start) + String(v) + lines[p.line - 1].slice(p.end);
  });
  return lines.join("\n");
}
/** Evenly spaced values around the current one, always including it. */
export function suggestRange(p: Tunable, steps = 9): number[] {
  const side = Math.floor(steps / 2), raw = (p.value * 0.6) / side;
  const nice = p.whole ? Math.max(1, Math.round(raw)) : [0.05, 0.1, 0.25, 0.5, 1, 2, 5, 10].reduce((a, b) => (Math.abs(b - raw) < Math.abs(a - raw) ? b : a));
  const out = new Set<number>();
  for (let k = -side; k <= side; k++) { const v = Math.round((p.value + k * nice) * 100) / 100; if (v >= (p.whole ? 1 : 0.05)) out.add(v); }
  return [...out];
}

/** One backtest reduced to what the statistics need. */
export interface GridRun { values: number[]; t: Float64Array; r: Float64Array }
export interface GridStats { trades: number; totalR: number; avgR: number; profitFactor: number; maxDrawdownR: number; score: number }
export function gridStats(run: GridRun, from = -Infinity, to = Infinity): GridStats {
  let n = 0, sum = 0, sq = 0, win = 0, loss = 0, peak = 0, dd = 0;
  for (let i = 0; i < run.t.length; i++) {
    if (run.t[i] < from || run.t[i] >= to) continue;
    const r = run.r[i];
    n++; sum += r; sq += r * r;
    if (r > 0) win += r; else loss -= r;
    if (sum > peak) peak = sum; else if (peak - sum > dd) dd = peak - sum;
  }
  const avg = n ? sum / n : 0, sd = n > 1 ? Math.sqrt(Math.max(0, (sq - n * avg * avg) / (n - 1))) : 0;
  return { trades: n, totalR: sum, avgR: avg, profitFactor: loss > 0 ? win / loss : win > 0 ? Infinity : 0, maxDrawdownR: dd, score: sd > 0 ? (avg / sd) * Math.sqrt(Math.min(100, n)) : 0 };
}

export interface Fold { trainFrom: number; testFrom: number; testTo: number; values: number[] | null; train: GridStats | null; test: GridStats | null }
export interface WalkForward { folds: Fold[]; t: number[]; r: number[]; trainAvgR: number; testAvgR: number; /** Unseen average as a share of the fitted average. */ efficiency: number | null }
/**
 * Rolling walk-forward. In each window the best settings are chosen on past data only, then judged
 * on the stretch that follows. The stitched result is what a trader re-tuning on this schedule would have got.
 */
export function walkForward(runs: GridRun[], from: number, to: number, folds = 5, trainPerTest = 3, minTrades = 10): WalkForward {
  const len = (to - from) / (folds + trainPerTest), out: Fold[] = [], t: number[] = [], r: number[] = [];
  let ins = 0, inN = 0;
  for (let k = 0; k < folds; k++) {
    const trainFrom = from + k * len, testFrom = trainFrom + trainPerTest * len, testTo = k === folds - 1 ? to + 1 : testFrom + len;
    let best: GridRun | null = null, train: GridStats | null = null;
    for (const run of runs) { const s = gridStats(run, trainFrom, testFrom); if (s.trades >= minTrades && (!train || s.score > train.score)) { best = run; train = s; } }
    // With nothing profitable to pick, a sensible trader stands aside.
    if (!best || !train || train.totalR <= 0) { out.push({ trainFrom, testFrom, testTo, values: null, train, test: null }); continue; }
    const test = gridStats(best, testFrom, testTo);
    for (let i = 0; i < best.t.length; i++) if (best.t[i] >= testFrom && best.t[i] < testTo) { t.push(best.t[i]); r.push(best.r[i]); }
    ins += train.totalR; inN += train.trades;
    out.push({ trainFrom, testFrom, testTo, values: best.values, train, test });
  }
  const trainAvgR = inN ? ins / inN : 0, testAvgR = r.length ? r.reduce((a, b) => a + b, 0) / r.length : 0;
  return { folds: out, t, r, trainAvgR, testAvgR, efficiency: trainAvgR > 0 && r.length ? testAvgR / trainAvgR : null };
}

export interface ChallengeRules {
  /** Profit target of each phase, % of the starting balance. */
  targets: number[];
  dailyLossPct: number; maxLossPct: number;
  /** static: measured from the starting balance. trailing: from the highest end-of-day balance. */
  drawdown: "static" | "trailing"; minDays: number;
}
/** Published rules, late 2026. Firms change them, so every number is editable in the app. */
export const CHALLENGES: Record<string, { label: string; rules: ChallengeRules }> = {
  twoStep: { label: "FTMO 2-step", rules: { targets: [10, 5], dailyLossPct: 5, maxLossPct: 10, drawdown: "static", minDays: 4 } },
  oneStep: { label: "FTMO 1-step", rules: { targets: [10], dailyLossPct: 3, maxLossPct: 10, drawdown: "trailing", minDays: 0 } },
};
export type ChallengeOutcome = "passed" | "daily" | "max" | "unfinished";
export interface ChallengeResult { attempts: number; passed: number; daily: number; max: number; unfinished: number; /** Of attempts that finished one way or the other. */ passRate: number | null; medianDays: number | null }

/** Attempts the challenge from every trade in history. Open losses count, because firms measure equity. */
export function simulateChallenge(trades: Trade[], rules: ChallengeRules, riskPct: number, tz = "Europe/Prague", maxStarts = 400): ChallengeResult {
  const clock = localClock(tz), day = trades.map((t) => clock(t.exitTime).day), entryDay = trades.map((t) => clock(t.entryTime).day);
  const res = { attempts: 0, passed: 0, daily: 0, max: 0, unfinished: 0 }, took: number[] = [], step = Math.max(1, Math.ceil(trades.length / maxStarts));
  for (let s = 0; s < trades.length; s += step) {
    let end: ChallengeOutcome = "unfinished", i = s;
    phases: for (let ph = 0; ph < rules.targets.length; ph++) {
      // Balances are in % of the starting account, and risk is a fixed share of it.
      let bal = 100, dayStart = 100, cur = "", high = 100, passed = false;
      const days = new Set<string>();
      for (; i < trades.length; i++) {
        if (day[i] !== cur) { if (cur) high = Math.max(high, bal); cur = day[i]; dayStart = bal; }
        const floor = (rules.drawdown === "static" ? 100 : high) - rules.maxLossPct, low = bal + Math.min(trades[i].maeR, trades[i].r) * riskPct;
        days.add(entryDay[i]);
        if (low <= floor) { end = "max"; break phases; }
        if (low <= dayStart - rules.dailyLossPct) { end = "daily"; break phases; }
        bal += trades[i].r * riskPct;
        if (bal >= 100 + rules.targets[ph] && days.size >= rules.minDays) { passed = true; i++; break; }
      }
      if (!passed) break;
      if (ph === rules.targets.length - 1) end = "passed";
    }
    res.attempts++; res[end]++;
    if (end === "passed") took.push((trades[i - 1].exitTime - trades[s].entryTime) / 86_400_000);
  }
  const done = res.attempts - res.unfinished;
  return { ...res, passRate: done >= 10 ? res.passed / done : null, medianDays: took.length ? quantile(took.sort((a, b) => a - b), 0.5) : null };
}

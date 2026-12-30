/**
 * Tests a strategy on a number of trades instead of a number of days. It reaches further back until it has enough,
 * then moves on to other markets from the same source. Every trade comes from real price history: when there isn't
 * enough of it, the answer is fewer trades, never invented ones.
 */
import { compile, computeMetrics, defaultCosts, equityCurve, usesDrawings, type BarSeries, type Costs, type Timeframe, type Trade } from "@tp/core";
import { api, type SavedTest } from "./api";
import { csvStore } from "./idb";
import { runFull } from "./pool";
import { PERIOD_LABEL, periodAllowed, type Period } from "./store";

export interface TestTrade extends Trade { symbol: string; costs: Costs }
export interface TestRun { saved: SavedTest; trades: TestTrade[]; perMarket: { symbol: string; trades: number; from: number }[]; failed: string[] }
export interface TestInput { script: string; source: string; symbol: string; tf: Timeframe; costs: Costs; want: number; balance: number; /** Use other markets when one has too few. */ spread: boolean }
export const MOST = 50_000;
const DAY = 86_400_000;

export async function runTest(x: TestInput, progress: (text: string, found: number) => void, signal: AbortSignal): Promise<TestRun> {
  // Lines someone drew on one market mean nothing on another.
  const rules = compile(x.script), others = x.spread && !(rules.ok && usesDrawings(rules.strategy.ast)) && x.source !== "csv" ? ((await api.sources()).find((s) => s.id === x.source)?.symbols ?? []).map((s) => s.id).filter((s) => s !== x.symbol) : [];
  const all: TestTrade[] = [], perMarket: TestRun["perMarket"] = [], failed: string[] = [], ladder = (Object.keys(PERIOD_LABEL) as Period[]).map(Number).sort((a, b) => a - b).filter((d) => periodAllowed(x.tf, String(d) as Period, x.source));
  let riskPct = 1;
  const test = async (symbol: string, costs: Costs, bars: BarSeries) => { const r = await runFull(x.script, bars, { costs, startEquity: x.balance }, signal); riskPct = r.riskPct; return r.trades.filter((t) => t.reason !== "end").map((t): TestTrade => ({ ...t, symbol, costs })); };
  for (const symbol of [x.symbol, ...others]) {
    const need = x.want - all.length; if (need <= 0) break;
    const costs = symbol === x.symbol ? x.costs : defaultCosts(x.source, symbol); let got: TestTrade[] = [], from = 0;
    try {
      if (x.source === "csv") { const s = await csvStore.get(symbol); if (!s) throw new Error("That file isn't on this device any more"); got = await test(symbol, costs, s); from = s.t[0]; }
      else for (let k = Math.max(0, ladder.findIndex((d) => d >= (x.tf === "1m" ? 30 : 180))); ; ) {
        const days = ladder[k], to = Date.now(); progress(`${symbol}, ${PERIOD_LABEL[String(days) as Period].toLowerCase()} of prices`, all.length);
        const s = await api.bars(x.source, symbol, x.tf, to - days * DAY, to, signal); signal.throwIfAborted();
        if (s.length < 50) throw new Error("no prices");
        got = await test(symbol, costs, s); from = s.t[0]; progress(`${symbol}, ${got.length} trades found`, all.length + got.length);
        // Nothing older exists, or enough has been found.
        if (got.length >= need || k === ladder.length - 1 || from > to - (days - 20) * DAY) break;
        // Jump to the period that should be long enough, instead of stepping through every one.
        const guess = got.length ? (days * need * 1.15) / got.length : Infinity, j = ladder.findIndex((d) => d >= guess); k = Math.max(k + 1, j < 0 ? ladder.length - 1 : j);
      }
    } catch (e) {
      signal.throwIfAborted(); if (symbol === x.symbol) throw e;
      failed.push(symbol); if (failed.length >= 3 && failed.length > perMarket.length) break; continue;
    }
    // Only as many as are still needed, newest first.
    const take = got.slice(-need); if (take.length) { all.push(...take); perMarket.push({ symbol, trades: take.length, from: take[0].entryTime || from }); }
  }
  all.sort((a, b) => a.exitTime - b.exitTime); all.forEach((t, i) => (t.id = i + 1));
  const m = computeMetrics(all, riskPct, x.balance), c = equityCurve(all, riskPct, x.balance), step = Math.max(1, Math.ceil(c.length / 100));
  let fees = 0, eq = x.balance; for (let i = 0; i < all.length; i++) { fees += (eq * riskPct * all[i].feesR) / 100; eq = c[i].equity; }
  return { trades: all, perMarket, failed, saved: {
    id: crypto.randomUUID(), at: Date.now(), asked: x.want, trades: all.length, source: x.source, markets: perMarket.map((p) => p.symbol), tf: x.tf, riskPct, costs: x.costs, balance: x.balance, end: m.endEquity, fees, winRate: m.winRate, profitFactor: Number.isFinite(m.profitFactor) ? m.profitFactor : null,
    totalR: m.totalR, avgR: m.avgR, stdR: m.stdR, tradesPerWeek: m.tradesPerWeek, maxDrawdownPct: m.maxDrawdownPct, from: all[0]?.entryTime ?? 0, to: all.at(-1)?.exitTime ?? 0, curve: c.filter((_, i) => i % step === 0 || i === c.length - 1).map((p) => +p.equity.toFixed(2)), script: x.script,
  } };
}

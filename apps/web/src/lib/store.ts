import { compile, type DrawnTrade, type Shape, type BacktestResult, type BarSeries, type Costs, type ScriptError, type Timeframe, computeMetrics, equityCurve } from "@tp/core";
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { api, type SavedTest, type Strategy } from "./api";
import type { PlotData, WorkerIn, WorkerOut } from "./backtest.worker";
import { localTz } from "./format";
import { csvStore } from "./idb";

export const usePrefs = create<{ tz: string; setTz: (tz: string) => void }>()(persist((set) => ({ tz: "UTC", setTz: (tz) => set({ tz }) }), { name: "tp-prefs", skipHydration: true }));
/** The guided page shows one step at a time. The full one shows every tool. */
export type Mode = "simple" | "full";
export const useMode = create<{ mode: Mode; setMode: (m: Mode) => void }>()((set) => ({ mode: "simple", setMode: (mode) => { set({ mode }); try { localStorage.setItem("tp-mode", mode); } catch { /* lasts until the app closes */ } } }));
/** Defaults to the viewer's own zone unless they have picked one. Runs after hydration, so server and client markup agree. */
export function initPrefs() {
  if (localStorage.getItem("tp-mode") === "full") useMode.setState({ mode: "full" });
  void Promise.resolve(usePrefs.persist.rehydrate()).then(() => { if (!localStorage.getItem("tp-prefs-set")) { usePrefs.getState().setTz(localTz()); localStorage.setItem("tp-prefs-set", "1"); } });
}

export type Period = "30" | "90" | "180" | "365" | "730" | "1825" | "3650" | "6205";
export const PERIOD_LABEL: Record<Period, string> = { "30": "1 month", "90": "3 months", "180": "6 months", "365": "1 year", "730": "2 years", "1825": "5 years", "3650": "10 years", "6205": "Everything" };
const MAX_BARS_DAYS: Record<Timeframe, number> = { "1m": 365, "5m": 1825, "15m": 6205, "30m": 6205, "1h": 6205, "4h": 6205, "1d": 6205 };
/** Simulated markets are made up, and only two years of them exist. */
const DEMO_DAYS = 730;
export const periodAllowed = (tf: Timeframe, p: Period, source: string) => Number(p) <= Math.min(MAX_BARS_DAYS[tf], source === "demo" ? DEMO_DAYS : Infinity);
export const START_EQUITY = 10_000;

export interface Market { source: string; symbol: string; tf: Timeframe; period: Period }
interface Workspace {
  id: string | null; name: string; description: string; script: string; drawings: DrawnTrade[]; /** Lines, zones and notes drawn on the chart. */ shapes: Shape[]; basket: Strategy["basket"]; tests: SavedTest[]; market: Market; costs: Costs;
  bars: BarSeries | null; barsKey: string; loadingBars: boolean; barsError: string;
  errors: ScriptError[]; runError: string;
  result: BacktestResult | null; plots: PlotData[]; warmup: number;
  /** True while the numbers on screen belong to an earlier version of the rules or market. */
  stale: boolean; save: "saved" | "saving" | "error";
  open(s: Strategy): void;
  edit(x: Partial<Pick<Workspace, "name" | "description" | "script" | "costs" | "drawings" | "shapes" | "basket" | "tests">>): void;
  setMarket(m: Partial<Market>): void;
  loadBars(): Promise<void>;
}

let worker: Worker | null = null, runId = 0, timer: ReturnType<typeof setTimeout> | undefined, saveTimer: ReturnType<typeof setTimeout> | undefined, abort: AbortController | null = null;
const post = (m: WorkerIn) => worker!.postMessage(m);

export const useWorkspace = create<Workspace>((set, get) => {
  function boot() {
    if (worker) return;
    worker = new Worker(new URL("./backtest.worker.ts", import.meta.url), { type: "module" });
    worker.onmessage = (e: MessageEvent<WorkerOut>) => {
      const m = e.data;
      if (m.id !== runId) return; // An older run finished late.
      if (m.ok && (m.light || m.together)) return;
      if (m.ok) { set({ result: m.result, plots: m.plots, warmup: m.warmup, errors: [], runError: "", stale: false }); queueSave(); }
      else if ("errors" in m) set({ errors: m.errors });
      else set({ runError: m.crash, stale: true });
    };
  }
  function run(delay = 70) {
    clearTimeout(timer);
    set({ stale: true });
    timer = setTimeout(() => {
      const { script, costs, barsKey, bars, loadingBars } = get(), c = compile(script);
      set({ errors: c.ok ? [] : c.errors });
      if (!c.ok || !bars || loadingBars) return;
      post({ type: "run", id: ++runId, key: barsKey, source: script, options: { costs, startEquity: START_EQUITY } });
    }, delay);
  }
  function queueSave() {
    clearTimeout(saveTimer);
    set({ save: "saving" });
    saveTimer = setTimeout(async () => {
      const s = get();
      if (!s.id) return;
      let summary: Strategy["summary"] = null;
      if (s.result && !s.stale && s.bars) {
        const m = computeMetrics(s.result.trades, s.result.riskPct, START_EQUITY), c = equityCurve(s.result.trades, 1, 1), step = Math.max(1, Math.ceil(c.length / 100));
        summary = { trades: m.trades, totalR: m.totalR, winRate: m.winRate, profitFactor: Number.isFinite(m.profitFactor) ? m.profitFactor : null, maxDrawdownR: m.maxDrawdownR, from: s.result.from, to: s.result.to, curve: c.filter((_, i) => i % step === 0 || i === c.length - 1).map((p) => +p.r.toFixed(2)) };
      }
      try { await api.saveStrategy({ id: s.id, name: s.name.trim() || "Untitled strategy", description: s.description, script: s.script, drawings: s.drawings, shapes: s.shapes, basket: s.basket ?? null, tests: s.tests, source: s.market.source, symbol: s.market.symbol, tf: s.market.tf, costs: s.costs, summary }); if (get().id === s.id) set({ save: "saved" }); }
      catch { set({ save: "error" }); }
    }, 700);
  }
  return {
    id: null, name: "", description: "", script: "", drawings: [], shapes: [], basket: null, tests: [], market: { source: "demo", symbol: "SIM-NAS100", tf: "15m", period: "365" }, costs: { commissionBps: 0, slippageBps: 0 },
    bars: null, barsKey: "", loadingBars: false, barsError: "", errors: [], runError: "", result: null, plots: [], warmup: 0, stale: true, save: "saved",
    open(s) {
      boot(); runId++;
      set({ id: s.id, name: s.name, description: s.description, script: s.script, drawings: s.drawings ?? [], shapes: s.shapes ?? [], basket: s.basket ?? null, tests: s.tests ?? [], costs: s.costs, market: { ...get().market, source: s.source, symbol: s.symbol, tf: s.tf, period: periodAllowed(s.tf, get().market.period, s.source) ? get().market.period : s.tf === "1m" ? "90" : "365" }, result: null, plots: [], errors: [], runError: "", save: "saved", stale: true });
      void get().loadBars();
    },
    edit(x) { set(x); queueSave(); if (x.script !== undefined || x.costs) run(); },
    setMarket(m) {
      const market = { ...get().market, ...m };
      if (!periodAllowed(market.tf, market.period, market.source)) market.period = market.tf === "1m" ? "90" : "365";
      set({ market, stale: true }); void get().loadBars();
    },
    async loadBars() {
      const { source, symbol, tf, period } = get().market, key = `${source}|${symbol}|${tf}|${period}`;
      abort?.abort(); abort = new AbortController();
      const { signal } = abort;
      set({ loadingBars: true, barsError: "" });
      try {
        let series: BarSeries;
        if (source === "csv") {
          const s = await csvStore.get(symbol);
          if (!s) throw new Error(`The file "${symbol}" isn't in this browser. Import it again`);
          series = s;
          if (s.tf !== tf) set({ market: { ...get().market, tf: s.tf } });
        } else { const to = Date.now(); series = await api.bars(source, symbol, tf, to - Number(period) * 86_400_000, to, signal); }
        if (signal.aborted) return;
        if (series.length < 50) throw new Error(series.length ? "Too few bars for a backtest. Pick a longer period" : "No bars came back. Check the symbol");
        post({ type: "bars", key, series });
        set({ bars: series, barsKey: key, loadingBars: false, result: null });
        run(0);
      } catch (e) { if (!signal.aborted) set({ loadingBars: false, barsError: (e as Error).message, bars: null, result: null }); }
    },
  };
});

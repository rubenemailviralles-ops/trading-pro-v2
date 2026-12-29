/** Runs backtests off the main thread, so typing and playback never stutter. Keeps the bars between runs. */
import { compile, runBacktest, runTogether, type Costs, type TogetherResult, type BacktestOptions, type BacktestResult, type BarSeries, type PlotDef, type ScriptError } from "@tp/core";

export type WorkerIn = { type: "bars"; key: string; series: BarSeries } | { type: "run"; id: number; key: string; source: string; options: BacktestOptions; /** Return only times and results, for sweeps. */ light?: boolean } | { type: "together"; id: number; source: string; markets: { s: BarSeries; costs: Costs }[]; maxOpen: number; startEquity: number };
export type PlotData = Omit<PlotDef, "e"> & { values: Float64Array };
export type WorkerOut = { id: number } & ({ ok: true; light?: false; together: TogetherResult } | { ok: true; light: true; t: Float64Array; r: Float64Array } | { ok: true; light?: false; together?: undefined; result: BacktestResult; plots: PlotData[]; warmup: number } | { ok: false; errors: ScriptError[] } | { ok: false; crash: string });

let key = "", series: BarSeries | null = null;
self.onmessage = (e: MessageEvent<WorkerIn>) => {
  const m = e.data;
  if (m.type === "bars") { key = m.key; series = m.series; return; }
  const post = (x: WorkerOut, t: Transferable[] = []) => (self as unknown as Worker).postMessage(x, t);
  if (m.type === "together") {
    try { const c = compile(m.source); if (!c.ok) return post({ id: m.id, ok: false, errors: c.errors }); return post({ id: m.id, ok: true, together: runTogether(c.strategy, m.markets, m.maxOpen, m.startEquity) }); }
    catch (x) { return post({ id: m.id, ok: false, crash: (x as Error).message }); }
  }
  try {
    if (!series || key !== m.key) throw new Error("Price data has not arrived yet");
    const c = compile(m.source);
    if (!c.ok) return post({ id: m.id, ok: false, errors: c.errors });
    const result = runBacktest(c.strategy, series, m.options);
    if (m.light) {
      const t = Float64Array.from(result.trades, (x) => x.exitTime), r = Float64Array.from(result.trades, (x) => x.r);
      return post({ id: m.id, ok: true, light: true, t, r }, [t.buffer, r.buffer]);
    }
    const plots = c.strategy.plot(series).map(({ def: { e: _e, ...def }, values }) => ({ ...def, values: values.slice() }));
    post({ id: m.id, ok: true, result, plots, warmup: c.strategy.warmup(series.tf) }, plots.map((p) => p.values.buffer as ArrayBuffer));
  } catch (x) { post({ id: m.id, ok: false, crash: (x as Error).message }); }
};

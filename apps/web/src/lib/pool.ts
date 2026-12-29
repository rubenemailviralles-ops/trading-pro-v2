/** Runs many backtests at once, one worker per spare CPU core. Workers stay warm between sweeps. */
import type { BacktestOptions, BacktestResult, BarSeries, Costs, TogetherResult } from "@tp/core";
import type { WorkerIn, WorkerOut } from "./backtest.worker";

export interface LightRun { t: Float64Array; r: Float64Array }
interface Slot { w: Worker; key: string }
let slots: Slot[] = [], idle: ReturnType<typeof setTimeout> | undefined, seq = 0;

function pool(): Slot[] {
  clearTimeout(idle);
  if (!slots.length) {
    // Leave one core for the page; phones get two workers at most to stay cool.
    const cores = navigator.hardwareConcurrency || 4, n = matchMedia("(pointer: coarse)").matches ? Math.min(2, cores) : Math.min(8, Math.max(1, cores - 1));
    slots = Array.from({ length: n }, () => ({ w: new Worker(new URL("./backtest.worker.ts", import.meta.url), { type: "module" }), key: "" }));
  }
  return slots;
}
/** Results come back in the order asked. A script that fails gives an empty run. */
export async function runMany(jobs: { source: string; key: string; series: BarSeries; options: BacktestOptions }[], onProgress: (done: number) => void, signal: AbortSignal): Promise<LightRun[]> {
  const out: LightRun[] = new Array(jobs.length), ws = pool();
  let next = 0, done = 0;
  await Promise.all(ws.map(async (s) => {
    while (next < jobs.length && !signal.aborted) {
      const k = next++, j = jobs[k], id = ++seq;
      if (s.key !== j.key) { s.w.postMessage({ type: "bars", key: j.key, series: j.series } satisfies WorkerIn); s.key = j.key; }
      out[k] = await new Promise<LightRun>((ok) => {
        s.w.onmessage = (e: MessageEvent<WorkerOut>) => { const m = e.data; if (m.id !== id) return; ok(m.ok && m.light ? { t: m.t, r: m.r } : { t: new Float64Array(0), r: new Float64Array(0) }); };
        s.w.postMessage({ type: "run", id, key: j.key, source: j.source, options: j.options, light: true } satisfies WorkerIn);
      });
      onProgress(++done);
    }
  }));
  // Free the memory after a quiet minute.
  idle = setTimeout(() => { slots.forEach((s) => s.w.terminate()); slots = []; }, 60_000);
  signal.throwIfAborted();
  return out;
}

/** One whole backtest in a worker of its own, so a long history never freezes the page. */
export function runFull(source: string, series: BarSeries, options: BacktestOptions, signal?: AbortSignal): Promise<BacktestResult> {
  const w = new Worker(new URL("./backtest.worker.ts", import.meta.url), { type: "module" });
  return new Promise<BacktestResult>((ok, no) => {
    w.onmessage = (e: MessageEvent<WorkerOut>) => { const m = e.data; if (m.ok && !m.light && !m.together) ok(m.result); else no(new Error(!m.ok ? ("crash" in m ? m.crash : m.errors[0].message) : "The backtest gave no result")); };
    w.onerror = () => no(new Error("The backtest stopped unexpectedly")); signal?.addEventListener("abort", () => no(signal.reason as Error), { once: true });
    w.postMessage({ type: "bars", key: "x", series } satisfies WorkerIn); w.postMessage({ type: "run", id: 1, key: "x", source, options } satisfies WorkerIn);
  }).finally(() => w.terminate());
}
/** One shared-account backtest in a worker of its own. */
export function runShared(source: string, markets: { s: BarSeries; costs: Costs }[], maxOpen: number, startEquity: number): Promise<TogetherResult> {
  const w = new Worker(new URL("./backtest.worker.ts", import.meta.url), { type: "module" });
  return new Promise<TogetherResult>((ok, no) => {
    w.onmessage = (e: MessageEvent<WorkerOut>) => { const m = e.data; if (m.ok && !m.light && m.together) ok(m.together); else no(new Error(!m.ok && "crash" in m ? m.crash : "The rules have an error")); };
    w.onerror = () => no(new Error("The backtest stopped unexpectedly"));
    w.postMessage({ type: "together", id: 1, source, markets, maxOpen, startEquity } satisfies WorkerIn);
  }).finally(() => w.terminate());
}

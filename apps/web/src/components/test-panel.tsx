"use client";
import { EXIT_LABEL, equityCurve, parse, planScale, sizeTrade, tfToMs, usesDrawings, type BarSeries, type Trade } from "@tp/core";
import { useQuery } from "@tanstack/react-query";
import { useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api, type SavedTest } from "@/lib/api";
import { cn, fmtInt, fmtMoney, fmtNum, fmtPct, fmtPrice, fmtR, fmtTime, tone } from "@/lib/format";
import { usePrefs, useWorkspace } from "@/lib/store";
import { MOST, runTest, type TestRun, type TestTrade } from "@/lib/test-run";
import { Calc, cash } from "./calc";
import { StrategyChart } from "./strategy-chart";
import { Button, Dialog, Input, Loading, Notice, Switch } from "./ui";

const signed = (x: number) => `${x >= 0 ? "+" : "\u2212"}${cash(Math.abs(x))}`;
const COUNTS = [50, 100, 200, 500, 1000];
/** Sets the risk line in the rules, adding one if there is none. */
export const withRisk = (script: string, pct: number) => (/^[ \t]*risk\s.*$/m.test(script) ? script.replace(/^[ \t]*risk\s.*$/m, `risk ${pct}%`) : `${script.trimEnd()}\nrisk ${pct}%\n`);
export const riskOf = (script: string) => Number(/^[ \t]*risk\s+(\d+(?:\.\d+)?)\s*%/m.exec(script)?.[1] ?? 1);

export function TestPanel({ run, onRun, balance, setBalance }: { run: TestRun | null; onRun: (r: TestRun | null) => void; balance: string; setBalance: (v: string) => void }) {
  const w = useWorkspace(), [count, setCount] = useState<number | "custom">(100), [own, setOwn] = useState("2000"), [spread, setSpread] = useState(true), [risk, setRisk] = useState<string | null>(null), [state, setState] = useState<{ text: string; found: number } | null>(null), [error, setError] = useState(""), stop = useRef<AbortController | null>(null);
  const pinned = usesDrawings(parse(w.script).ast), want = count === "custom" ? Number(own) : count, bal = Number(balance), riskText = risk ?? String(riskOf(w.script)), r = Number(riskText), okWant = Number.isInteger(want) && want >= 1 && want <= MOST, okRisk = r > 0 && r <= 10, okBal = bal >= 1 && bal <= 1e9;
  const go = async () => {
    const c = new AbortController(); stop.current = c; setError(""); onRun(null); setState({ text: "Starting", found: 0 });
    try {
      const script = withRisk(w.script, r); if (script !== w.script) w.edit({ script });
      const x = await runTest({ script, source: w.market.source, symbol: w.market.symbol, tf: w.market.tf, costs: w.costs, want, balance: bal, spread }, (text, found) => setState({ text, found }), c.signal);
      if (!x.trades.length) { setError("The setup never happened in all the history there is. Loosen one of the rules and try again."); return; }
      onRun(x); useWorkspace.getState().edit({ tests: [x.saved, ...useWorkspace.getState().tests].slice(0, 20) }); toast("Test saved under Systems");
    } catch (e) { if (!c.signal.aborted) setError((e as Error).message); } finally { setState(null); }
  };
  return (
    <div className="space-y-4">
      <div><span className="mb-1.5 block text-sm text-ink2" id="how-many">How many trades?</span>
        <div role="group" aria-labelledby="how-many" className="grid grid-cols-3 gap-2 sm:grid-cols-6">{[...COUNTS, "custom" as const].map((n) => <button key={n} type="button" aria-pressed={count === n} onClick={() => setCount(n)} className={cn("num h-11 rounded-sm border border-line2 bg-raised text-base hover:bg-hover", count === n && "border-ink bg-hover font-semibold")}>{n === "custom" ? "Custom" : fmtInt(n)}</button>)}</div>
        {count === "custom" && <label className="mt-2 block"><span className="mb-1 block text-sm text-ink2">Any number up to {fmtInt(MOST)}</span><Input inputMode="numeric" value={own} aria-invalid={!okWant} onChange={(e) => setOwn(e.target.value.replace(/[^\d]/g, ""))} autoFocus /></label>}
        {okWant && want < 100 && <p className="mt-1.5 text-xs text-ink3">Under 100 trades, luck explains most results. Good for a first look.</p>}
      </div>
      <div className="grid grid-cols-2 gap-3">
        <label className="block"><span className="mb-1 block text-sm text-ink2">Starting balance</span><Input inputMode="decimal" value={balance} aria-invalid={!okBal} onChange={(e) => setBalance(e.target.value.replace(/[^\d.]/g, ""))} /></label>
        <label className="block"><span className="mb-1 block text-sm text-ink2">Risk per trade, %</span><Input inputMode="decimal" value={riskText} aria-invalid={!okRisk} onChange={(e) => setRisk(e.target.value.replace(/[^\d.]/g, ""))} /></label>
      </div>
      {w.market.source !== "csv" && !pinned && <div className="flex items-start justify-between gap-4"><p className="text-sm text-ink2">If {w.market.symbol} doesn&apos;t have enough trades, use other markets too</p><Switch label="Use other markets too" checked={spread} onCheckedChange={setSpread} /></div>}
      {state ? <div data-working className="flex items-center justify-between gap-3 rounded-md border bg-panel p-3"><div className="min-w-0" role="status"><p className="num font-medium">{fmtInt(Math.min(state.found, want))} of {fmtInt(want)} trades</p><p className="truncate text-sm text-ink2">{state.text}</p><div className="mt-2 h-1 w-48 max-w-full bg-line2"><i className="block h-full bg-ink2 transition-[width]" style={{ width: `${Math.min(100, (state.found / want) * 100)}%` }} /></div></div><Button onClick={() => stop.current?.abort()}>Stop</Button></div>
        : <Button variant="primary" className="h-12 w-full text-base" disabled={!okWant || !okRisk || !okBal || w.errors.length > 0} onClick={() => void go()}>Test it on {okWant ? fmtInt(want) : "–"} trades</Button>}
      {error && <Notice kind="error">{error}</Notice>}
      {run && <Result run={run} />}
    </div>
  );
}

export function TestSummary({ t }: { t: SavedTest }) {
  const tz = usePrefs((s) => s.tz), gain = t.end - t.balance;
  return (
    <div>
      <div className="flex flex-wrap items-end gap-x-6 gap-y-2"><div><div className={cn("num text-3xl leading-none font-semibold", tone(gain))}>{gain >= 0 ? "+" : ""}{fmtPct((gain / t.balance) * 100)}</div><div className="num mt-1 text-sm text-ink2">{fmtMoney(t.balance)} became {fmtMoney(t.end)}</div></div><Line v={t.curve} from={t.balance} /></div>
      <dl className="mt-3 grid grid-cols-3 gap-x-4 gap-y-2.5 sm:grid-cols-6">{([["Trades", fmtInt(t.trades)], ["Won", fmtPct(t.winRate * 100)], ["Profit factor", t.profitFactor === null ? "∞" : fmtNum(t.profitFactor)], ["Average trade", fmtR(t.avgR)], ["Deepest fall", `−${fmtPct(t.maxDrawdownPct)}`], ["Fees paid", fmtMoney(t.fees)]] as const).map(([k, v]) => <div key={k}><dd className="num text-lg leading-tight">{v}</dd><dt className="text-xs text-ink3">{k}</dt></div>)}</dl>
      <p className="mt-2.5 text-xs text-ink3">{t.markets.join(", ")} {t.tf}, {fmtTime(t.from, tz, "date")} to {fmtTime(t.to, tz, "date")}. Risking {t.riskPct}% each time, growing and shrinking with the balance.</p>
    </div>
  );
}
function Line({ v, from }: { v: number[]; from: number }) {
  const lo = Math.min(from, ...v), hi = Math.max(from, ...v), y = (x: number) => 46 - ((x - lo) / (hi - lo || 1)) * 42;
  return <svg viewBox="0 0 220 48" className="h-12 w-52 max-w-full" role="img" aria-label="Balance over the test"><line x1="0" x2="220" y1={y(from)} y2={y(from)} stroke="var(--color-line2)" strokeDasharray="3 3" /><polyline fill="none" stroke="var(--color-ink)" strokeWidth="1.5" points={v.map((x, i) => `${(i / Math.max(1, v.length - 1)) * 220},${y(x)}`).join(" ")} /></svg>;
}

function Result({ run }: { run: TestRun }) {
  const { saved: t, trades } = run, tz = usePrefs((s) => s.tz), [n, setN] = useState(10), [open, setOpen] = useState<number | null>(null), w = useWorkspace();
  const curve = useMemo(() => equityCurve(trades, t.riskPct, t.balance), [trades, t]), before = (i: number) => (i ? curve[i - 1].equity : t.balance);
  return (
    <section aria-label="Test result" className="space-y-4 rounded-md border bg-panel p-4">
      <TestSummary t={t} />
      {t.source === "demo" && <Notice kind="warn">These are simulated prices. Pick a real market to learn anything about this strategy.</Notice>}
      {t.trades < t.asked && <Notice kind="warn">Found {fmtInt(t.trades)} of {fmtInt(t.asked)} trades. That is every time the setup happened in the history available{run.perMarket.length > 1 ? ` on ${run.perMarket.length} markets` : ""}, and none were made up to fill the gap.</Notice>}
      {run.perMarket.length > 1 && <p className="text-sm text-ink2">{w.market.symbol} alone had {fmtInt(run.perMarket.find((m) => m.symbol === w.market.symbol)?.trades ?? 0)}, so the rest come from {run.perMarket.filter((m) => m.symbol !== w.market.symbol).map((m) => `${m.symbol} (${fmtInt(m.trades)})`).join(", ")}. Trades on different markets can overlap in time; here they count one after the other.</p>}
      <Verdict t={t} />
      <div><h3 className="mb-1 text-base">Every trade, worked out</h3><p className="mb-2 text-sm text-ink2">Tap one to see it on the chart with its full calculation.</p>
        <ul className="-mx-4 divide-y border-y">{trades.slice(-n).reverse().map((x) => { const i = x.id - 1, eq = before(i), money = (eq * t.riskPct) / 100; return (
          <li key={x.id}><button type="button" onClick={() => setOpen(i)} className="block w-full px-4 py-2.5 text-left hover:bg-raised"><span className="flex items-baseline justify-between gap-3"><span className="text-sm"><b className="font-medium">{x.side === "long" ? "Buy" : "Sell"} {x.symbol}</b> <span className="num text-ink2">{fmtTime(x.entryTime, tz, "short")}</span></span><b className={cn("num", tone(x.r))}>{signed(money * x.r)}</b></span><span className="num mt-0.5 flex justify-between gap-3 text-xs text-ink3"><span>Risked {cash(money)}, fees {cash(money * x.feesR)}</span><span>Balance {cash(curve[i].equity)}</span></span></button></li>); })}</ul>
        {n < trades.length && <Button className="mt-3 w-full" onClick={() => setN(n + 50)}>Show more</Button>}
      </div>
      <Dialog open={open !== null} onOpenChange={(o) => !o && setOpen(null)} wide title={open === null ? "" : `Trade ${open + 1} of ${fmtInt(trades.length)}`}>{open !== null && <One x={trades[open]} t={t} equity={before(open)} />}</Dialog>
    </section>
  );
}
/** Says what the numbers support, in one sentence, without cheering. */
function Verdict({ t }: { t: SavedTest }) {
  // How far the average is from zero, in steps of its own uncertainty. Two is the usual bar.
  const z = t.stdR > 0 ? (t.avgR / t.stdR) * Math.sqrt(t.trades) : 0;
  const [head, body] = t.avgR <= 0 ? ["It lost money after costs", "Change the idea before risking anything on it."] : t.trades < 100 ? ["Too few trades to judge", "It made money here, but with this few trades luck could explain it. Test on more."] : z < 2 ? ["It made money, but luck could explain it", "The average win is small compared with how much results jump around. Test on more trades or tighten the idea."] : ["It held up", "The profit is larger than luck usually explains. The past still doesn't promise the future, so start on a demo account."];
  return <div className={cn("border-l-2 pl-3", t.avgR <= 0 ? "border-down" : z >= 2 && t.trades >= 100 ? "border-up" : "border-ink2")}><p className="font-medium">{head}</p><p className="text-sm text-ink2">{body}</p></div>;
}
function One({ x, t, equity }: { x: TestTrade; t: SavedTest; equity: number }) {
  const ms = tfToMs(t.tf), { data, error } = useQuery({ queryKey: ["one", t.source, x.symbol, t.tf, x.entryTime], enabled: t.source !== "csv", staleTime: Infinity, queryFn: ({ signal }) => api.bars(t.source, x.symbol, t.tf, x.entryTime - 120 * ms, x.exitTime + 40 * ms, signal) });
  const legs = useMemo(() => parse(t.script).ast.legs, [t.script]), scale = legs.length ? { scale: planScale(legs, x.side === "long" ? 1 : -1, x.entry, x.risk) } : {};
  const z = sizeTrade({ side: x.side, entry: x.entry, initialStop: x.initialStop, risk: x.risk, ...scale }, equity, t.riskPct, x.costs), money = z.money * x.r;
  const shown = useMemo((): { bars: BarSeries; trade: Trade } | null => {
    if (!data?.length) return null;
    // The trade was numbered by bar in its own long history; find the same bars in this short piece.
    const at = (time: number) => { let k = 0; while (k < data.length - 1 && data.t[k + 1] <= time) k++; return k; }, a = at(x.entryTime), by = a - x.entryIdx;
    return { bars: data, trade: { ...x, entryIdx: a, exitIdx: at(x.exitTime), mfeIdx: x.mfeIdx + by, stopPath: x.stopPath.map((s) => ({ ...s, idx: s.idx + by })), ...(x.fills && { fills: x.fills.map((f) => ({ ...f, idx: f.idx + by })) }) } };
  }, [data, x]);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-baseline justify-between gap-2"><span>{x.side === "long" ? "Bought" : "Sold"} at <b className="num">{fmtPrice(x.entry)}</b>, closed at <b className="num">{fmtPrice(x.exit, x.entry)}</b> <span className="text-ink2">({EXIT_LABEL[x.reason].toLowerCase()})</span></span><b className={cn("num text-xl", tone(x.r))}>{signed(money)}</b></div>
      {shown ? <StrategyChart bars={shown.bars} plots={NONE} trades={[shown.trade]} focus={0} className="h-72" /> : error ? <Notice kind="error">{error.message}</Notice> : t.source !== "csv" && <Loading>Loading the chart</Loading>}
      <Calc z={z} unit="" planned={legs.some((l) => l.kind === "add")} />
    </div>
  );
}
const NONE: never[] = [];

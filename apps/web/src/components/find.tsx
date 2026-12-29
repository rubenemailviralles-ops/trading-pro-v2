"use client";
import { BUILD_SHARE, MIN_TRADES, buildScore, defaultCosts, describeIdea, gridStats, ideaKey, ideaName, ideaScript, judge, mutate, nudged, parse, randomIdea, seeded, type Idea, type Judged, type SearchResult, type Tried } from "@tp/core";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn, fmtInt, fmtPct, fmtR, fmtTime, tone } from "@/lib/format";
import { START_EQUITY, usePrefs, useWorkspace } from "@/lib/store";
import { Progress, useSweep } from "./sweep";
import { Button, Notice, Segmented } from "./ui";

const SIZES = [["400", "Quick"], ["1200", "Normal"], ["3000", "Deep"]] as const;
const WHY: Record<Judged["verdict"], string> = { few: "Too few trades", luck: "No better than luck", unseen: "Failed on the unseen years", fragile: "Breaks when its numbers are nudged", passed: "Passed every check" };
const triesKey = (m: { source: string; symbol: string; tf: string }) => `tp-searches:${m.source}|${m.symbol}|${m.tf}`;
const tries = (k: string) => { try { return Number(localStorage.getItem(k)) || 0; } catch { return 0; } };

export function FindStrategy({ onDone }: { onDone: () => void }) {
  const w = useWorkspace(), tz = usePrefs((s) => s.tz), { market: m, bars } = w, { progress, go, cancel } = useSweep();
  const [size, setSize] = useState<string>("1200"), [res, setRes] = useState<SearchResult | null>(null), [step, setStep] = useState(""), [open, setOpen] = useState<string | null>(null);
  const k = triesKey(m), before = tries(k), years = bars ? (bars.t[bars.length - 1] - bars.t[0]) / (365.25 * 86_400_000) : 0, risk = parse(w.script).ast.riskPct, busy = !!progress || !!step;
  const search = async () => {
    if (!bars) return;
    setRes(null); setOpen(null);
    const n = Number(size), seed = (Date.now() ^ (before * 7919)) | 0, rnd = seeded(seed), from = bars.t[0], to = bars.t[bars.length - 1], split = from + (to - from) * BUILD_SHARE, seen = new Set<string>(), tried: Tried[] = [];
    const key = `${w.barsKey}|${to}`, options = { costs: w.costs, startEquity: START_EQUITY };
    const add = (make: () => Idea, count: number) => { const out: Idea[] = []; for (let g = 0; out.length < count && g < count * 20; g++) { const x = make(), id = ideaKey(x); if (!seen.has(id)) { seen.add(id); out.push(x); } } return out; };
    try {
      // Half the ideas are random; the rest are variations of what did best on the build part only.
      for (let round = 0; round < 5; round++) {
        const top = [...tried].sort((a, b) => buildScore(b, from, split) - buildScore(a, from, split)).slice(0, 25);
        const ideas = round ? add(() => mutate(top[Math.floor(rnd() * top.length)].idea, rnd, m.tf), n / 8) : add(() => randomIdea(rnd, m.tf), n / 2);
        setStep(round ? `Improving on the best, round ${round} of 4` : "Trying ideas");
        const runs = await go(ideas.map((x) => ({ source: ideaScript(x), key, series: bars, options })));
        runs.forEach((r, i) => tried.push({ idea: ideas[i], ...r }));
      }
      setStep("Checking against luck");
      try { localStorage.setItem(k, String(before + 1)); } catch { /* the count is a courtesy */ }
      const out = await judge(tried, from, to, { searches: before + 1, risk, seed, rest: () => new Promise((ok) => setTimeout(ok)) });
      const left = out.judged.filter((j) => j.verdict === "passed");
      if (left.length) {
        setStep("Nudging the numbers");
        const near = left.map((j) => nudged(j.script)), runs = await go(near.flatMap((v) => v.map((source) => ({ source, key, series: bars, options }))));
        let at = 0;
        left.forEach((j, i) => { const mine = runs.slice(at, (at += near[i].length)); j.nearby = mine.length ? mine.filter((r) => gridStats({ values: [], ...r }, from, split).totalR > 0).length / mine.length : null; if (j.nearby !== null && j.nearby < 0.7) { j.verdict = "fragile"; out.counts.fragile++; } });
      }
      setRes({ ...out });
    } catch (e) { if ((e as Error).name !== "AbortError") toast.error((e as Error).message); }
    setStep("");
  };
  const use = async (j: Judged) => {
    try { if (w.id) await api.saveVersion(w.id, "Before using a found strategy", w.script); } catch { /* the rules still apply */ }
    w.edit({ script: j.script, description: "", ...(/^(New|Untitled) strategy$/.test(w.name) ? { name: ideaName(j.idea) } : {}) }); toast("Rules replaced", { description: "The previous rules are saved under Versions." }); onDone();
  };
  const good = res?.judged.filter((j) => j.verdict === "passed") ?? [], near = res?.judged.filter((j) => j.verdict !== "passed").slice(0, 5) ?? [];
  const Card = ({ j }: { j: Judged }) => <li className="py-3.5"><div className="flex flex-wrap items-baseline justify-between gap-x-6 gap-y-1"><h3 className="font-medium">{ideaName(j.idea)}</h3><span className={cn("text-sm", j.verdict === "passed" ? "text-up" : "text-ink2")}>{WHY[j.verdict]}</span></div>
    <p className="mt-0.5 text-sm text-ink2">{describeIdea(j.idea)}</p>
    <dl className="num mt-2 flex flex-wrap gap-x-7 gap-y-1 text-sm">{([["Years it was built on", fmtR(j.build.avgR), j.build.avgR, `${fmtInt(j.build.trades)} trades`], ["Unseen years", j.unseen.trades ? fmtR(j.unseen.avgR) : "–", j.unseen.avgR, `${fmtInt(j.unseen.trades)} trades`], ["How often luck does as well", j.luck < 0.01 ? "under 1%" : fmtPct(j.luck * 100, 0), 0, ""], ...(j.nearby !== null ? [["Nudged versions that also won", fmtPct(j.nearby * 100, 0), 0, ""] as const] : [])] as const).map(([a, b, t, c]) => <div key={a}><dt className="text-xs text-ink3">{a}</dt><dd><b className={cn(t !== 0 && tone(t))}>{b}</b>{c && <span className="ml-1.5 text-ink2">{c}</span>}</dd></div>)}</dl>
    <div className="mt-2.5 flex flex-wrap gap-2"><Button size="sm" onClick={() => setOpen(open === j.script ? null : j.script)}>{open === j.script ? "Hide the rules" : "Show the rules"}</Button>{j.verdict === "passed" && <Button size="sm" variant="primary" onClick={() => void use(j)}>Use these rules</Button>}</div>
    {open === j.script && <pre className="mt-2.5 overflow-auto rounded-sm border bg-panel p-3 font-mono text-xs leading-relaxed">{j.script}</pre>}</li>;
  return (
    <div className="mx-auto max-w-4xl px-4 py-5 sm:px-6">
      <div className="mb-1 flex items-center gap-2"><Button variant="ghost" size="icon" aria-label="Back to Build" onClick={onDone}><ArrowLeft className="size-4" /></Button><h1 className="text-xl">Find a strategy</h1></div>
      <p className="mb-5 max-w-prose text-ink2">Tries hundreds of combinations of entries, trend filters, stops and targets on {m.symbol} {m.tf}, then throws out everything that could be luck. Most searches find nothing, and that is the honest answer.</p>
      {m.source === "demo" ? <Notice kind="warn" action={<Button size="sm" onClick={() => { w.edit({ costs: defaultCosts("bitstamp", "BTCUSD") }); w.setMarket({ source: "bitstamp", symbol: "BTCUSD", tf: "1h", period: "3650" }); }}>Use real Bitcoin, 10 years</Button>}>This runs on real prices only. {m.symbol} is simulated, so anything found in it would mean nothing. Pick a real market at the top.</Notice>
        : w.barsError ? <Notice kind="error" action={<Button size="sm" onClick={() => void w.loadBars()}>Try again</Button>}>{w.barsError}</Notice>
        : !bars || w.loadingBars ? <p role="status" className="text-ink2">Loading price history{Number(m.period) > 730 && ". Many years can take a few minutes the first time"}</p>
        : <>
          {years < 3 && <Notice kind="warn">Only {years < 1.9 ? `${Math.round(years * 12)} months` : `${years.toFixed(1)} years`} of prices are loaded. Choose 5 years or more at the top: short histories hold one kind of market, and little can be proven from them.</Notice>}
          <div className="mt-4 flex flex-wrap items-center gap-3">{busy ? <><span role="status" className="text-sm">{step}</span>{progress && <Progress p={progress} onCancel={cancel} />}</> : <><Segmented label="Search size" value={size} onChange={setSize} options={SIZES.map(([value, label]) => ({ value, label: `${label}, ${fmtInt(Number(value))}` }))} /><Button variant="primary" className="max-sm:w-full" onClick={() => void search()}>{res ? "Search again" : "Search"}</Button></>}</div>
          <p className="mt-2 text-xs text-ink3">Built on {fmtTime(bars.t[0], tz, "date")} to {fmtTime(bars.t[0] + (bars.t[bars.length - 1] - bars.t[0]) * BUILD_SHARE, tz, "date")}. The years after that stay hidden until the final check.{before > 0 && ` You have searched this market ${before} ${before === 1 ? "time" : "times"}. Every search is another chance to get lucky, so the bar is higher each time.`}</p>
        </>}
      {res && <div className="mt-6">
        <h2 className="mb-2 text-lg">{good.length ? `${good.length} ${good.length === 1 ? "strategy" : "strategies"} passed every check` : "Nothing passed"}</h2>
        <ol className="mb-5 grid gap-px overflow-hidden rounded-md border bg-line text-sm sm:grid-cols-5">{([["Tried", res.tried], [`${MIN_TRADES}+ trades`, res.enough], ["Beat luck", res.enough - res.counts.luck], ["Held up unseen", res.enough - res.counts.luck - res.counts.unseen], ["Survived nudging", good.length]] as const).map(([a, n]) => <li key={a} className="flex justify-between gap-2 bg-panel px-3 py-2 sm:block"><span className="text-ink2">{a}</span><b className="num text-lg sm:block">{fmtInt(n)}</b></li>)}</ol>
        {good.length > 0 ? <><ul className="divide-y border-y">{good.map((j) => <Card key={j.script} j={j} />)}</ul><p className="mt-3 text-sm text-ink2">Passing means it is unlikely to be pure chance. It is not a promise. Run it on paper before real money.</p></> : <p className="max-w-prose text-ink2">None of these ideas showed an edge that luck couldn&apos;t explain. Try another market or timeframe, or a longer history. Searching the same one again and again until something passes defeats the point.</p>}
        {near.length > 0 && <details className="mt-6"><summary className="cursor-pointer text-sm text-sel">Show the best that were rejected</summary><ul className="mt-2 divide-y border-y">{near.map((j) => <Card key={j.script} j={j} />)}</ul></details>}
      </div>}
    </div>
  );
}

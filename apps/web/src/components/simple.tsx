"use client";
import { defaultCosts, explain, parse, usesDrawings, readMarket, translate, type Translation } from "@tp/core";
import { useEffect, useMemo, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn } from "@/lib/format";
import { useMode, useWorkspace } from "@/lib/store";
import { BLANK } from "@/lib/templates";
import type { TestRun } from "@/lib/test-run";
import { drawnNames } from "./chart/studio";
import { GoLive, sameMarket } from "./go-live";
import { StrategyChart } from "./strategy-chart";
import { TestPanel, TestSummary } from "./test-panel";
import { Button, Loading, Notice } from "./ui";

/** Type an idea, see what was understood, test it, run it. The full tools stay one tap away. */
export function Simple() {
  const w = useWorkspace(), setMode = useMode((s) => s.setMode), [text, setText] = useState(w.description), [note, setNote] = useState<Translation | null>(null), [busy, setBusy] = useState(false), [run, setRun] = useState<TestRun | null>(null), [focus, setFocus] = useState<number | null>(null), [balance, setBalance] = useState("10000"), [edit, setEdit] = useState(false), [blank, setBlank] = useState(false);
  const shown = useRef<HTMLElement>(null), began = useRef(false), fresh = w.script === BLANK;
  const read = async (idea = text) => {
    setBusy(true); setRun(null);
    try {
      const m = readMarket(idea); let t: Translation;
      const drawn = drawnNames(w.shapes, w.market, w.bars), before = w.script, words = m.rest.toLowerCase();
      // Only this page knows the drawings, so a description that mentions one is read here.
      if (drawn.some((d) => [d.label, d.label.replace(/\s*\d+$/, ""), ...(d.also ?? [])].some((x) => x.length > 1 && words.includes(x.toLowerCase())))) t = translate(m.rest, drawn);
      else try { t = await api.translate(m.rest); } catch { t = translate(m.rest); }
      if (!fresh && note === null && before !== t.script) toast("Your earlier rules were replaced", { action: { label: "Undo", onClick: () => { w.edit({ script: before }); setNote(null); } } });
      const name = /^\s*strategy\s+"([^"]+)"/m.exec(t.script)?.[1];
      setNote(t); setFocus(null); setEdit(false);
      w.edit({ description: idea, script: t.script, ...(name && /^(New|Untitled|My) strategy$/.test(w.name) ? { name } : {}) });
      const symbol = m.coin && sameMarket(`${m.coin}USD`, w.market.source);
      const tf = t.tf ?? m.tf;
      if ((symbol && symbol !== w.market.symbol) || (tf && tf !== w.market.tf)) { if (symbol) w.edit({ costs: defaultCosts(w.market.source, symbol) }); w.setMarket({ ...(symbol && { symbol }), ...(tf && { tf }) }); }
      setTimeout(() => shown.current?.scrollIntoView({ behavior: "smooth", block: "start" }), 150);
    } catch (e) { toast.error((e as Error).message); }
    setBusy(false);
  };
  // Arriving with words but no rules yet: read them straight away.
  useEffect(() => { if (!began.current && fresh && w.description.trim()) { began.current = true; void read(w.description); } }, []); // eslint-disable-line react-hooks/exhaustive-deps
  const ast = useMemo(() => parse(w.script).ast, [w.script]), said = useMemo(() => explain(ast), [ast]), trades = w.result?.trades ?? [], at = Math.min(trades.length - 1, focus ?? trades.length - 1), t = trades[at];
  // A result belongs to the rules and market it came from.
  const now = run && run.saved.script === w.script && run.saved.source === w.market.source && run.saved.tf === w.market.tf && run.saved.markets.includes(w.market.symbol) ? run : null;
  const lost = !!note?.assumptions.some((x) => x.startsWith("No entry rule could be read"));
  const started = !fresh || !!note || blank, pinned = useMemo(() => usesDrawings(ast), [ast]), strays = pinned && w.shapes.length > 0 && !w.shapes.some((s) => s.source === w.market.source && s.symbol === w.market.symbol), waiting = !w.result && !w.barsError && !w.runError && !w.errors.length;
  return (
    <div className="mx-auto max-w-3xl space-y-9 px-4 pt-5 pb-16 sm:px-6">
      <Step n={1} title="Your strategy">
        <textarea aria-label="Your strategy" rows={5} value={text} onChange={(e) => setText(e.target.value)} placeholder="Trade BTC on the 15m chart. Buy when the 9 EMA crosses above the 21 EMA, sell when it crosses below. Stop 1.5 ATR, target 3R, risk 1%." className="block w-full resize-y rounded-md border border-line2 bg-bg px-3 py-2.5 text-base leading-relaxed placeholder:text-ink3 hover:border-ink3" />
        <Button variant="primary" className="mt-3 h-12 w-full text-base" busy={busy} disabled={text.trim().length < 3} onClick={() => void read()}>{started ? "Show me again" : "Show me"}</Button>
        {!started && <Button variant="ghost" className="mt-2 w-full" onClick={() => setBlank(true)}>Or start on the chart with drawings and indicators</Button>}
      </Step>
      {started && lost && <Notice kind="error"><p className="font-medium">I couldn&apos;t tell when to buy or sell</p><p className="text-ink2">Say it with an indicator or a price level, like “buy when RSI crosses above 30”, “buy when price breaks above the 20 bar high” or “buy when the 9 EMA crosses above the 21 EMA”. Then tap Show me again.</p></Notice>}
      {started && !lost && <>
        <Step n={2} title="How I understood it" innerRef={shown}>
          {note && note.unread.length > 0 && <div className="mb-3"><Notice kind="warn"><p className="font-medium">I didn&apos;t understand this part, so it is not in the strategy</p><ul className="text-ink2">{note.unread.map((x) => <li key={x}>“{x}”</li>)}</ul></Notice></div>}
          {fresh && !note && <div className="mb-3"><Notice>This is only an example. Add an indicator or draw on the chart below, then choose <b>Use in my system</b> and the example makes way for your rule.</Notice></div>}
          {strays && <div className="mb-3"><Notice kind="warn">Your drawings are on {w.shapes[0].symbol} from another price source or market, so their prices mean nothing here. Go back to {w.shapes[0].symbol}, or draw new ones on this chart.</Notice></div>}
          <dl className="mb-4 divide-y border-y text-sm">{said.map((x, i) => <div key={i} className="grid grid-cols-[7.5rem_minmax(0,1fr)] gap-3 py-2 sm:grid-cols-[10rem_minmax(0,1fr)]"><dt className={cn("text-ink2", x.label === "Buy" && "font-medium text-up", x.label === "Sell" && "font-medium text-down")}>{x.label}</dt><dd>{x.text}</dd></div>)}</dl>
          {w.errors.length > 0 && <Notice kind="error">Line {w.errors[0].line}: {w.errors[0].message}</Notice>}
          {w.barsError ? <Prices /> : w.runError ? <Notice kind="error">{w.runError}</Notice> : waiting ? <div className="grid h-80 place-items-center rounded-md border"><Loading>Loading {w.market.symbol} prices</Loading></div> : w.bars && <>
            <StrategyChart bars={w.bars} plots={w.plots} trades={trades} focus={Math.max(0, at)} onFocus={setFocus} tf={w.market.tf} onTf={(tf) => { setFocus(null); w.setMarket({ tf }); }} className="h-[28rem]" studio />
            <p className="mt-2 text-sm text-ink2">{t ? <>This is what it looks like: a real {t.side === "long" ? "buy" : "sell"} these rules would have taken. The arrow is the entry, red is the risk between entry and stop, green is the profit side{t.target === null ? "" : ", as far as the target"}. {t.r >= 0 ? "This one won." : "This one lost."} Step through more with the arrows.</> : "These rules never found a trade in this period. Loosen one of them, or try another timeframe above the chart."}</p></>}
          {pinned && !strays && <p className="mt-2 text-sm text-ink2">Your rules use what you drew. A drawing counts from its last point on, so there are only trades after that. For a test with many trades, use lines that redraw themselves: Auto trendlines and Auto Fib Retracement under Indicators.</p>}
          {note && note.assumptions.length > 0 && <details className="mt-3 text-sm"><summary className="text-ink2 pointer-coarse:py-2">What I filled in myself ({note.assumptions.length})</summary><ul className="mt-1.5 space-y-1 border-l-2 pl-3 text-ink2">{note.assumptions.map((x) => <li key={x}>{x}</li>)}</ul></details>}
          <div className="mt-3 flex flex-wrap gap-2"><Button onClick={() => setEdit(!edit)}>{edit ? "Hide the rules" : "Change the rules"}</Button><Button variant="ghost" onClick={() => setMode("full")}>All tools</Button></div>
          {edit && <textarea aria-label="Rules" value={w.script} onChange={(e) => w.edit({ script: e.target.value })} rows={14} spellCheck={false} autoCapitalize="none" className="mt-3 block w-full resize-y rounded-md border border-line2 bg-bg p-3 font-mono text-sm leading-relaxed" />}
        </Step>
        <Step n={3} title="Test it">
          <TestPanel key={`${w.market.source}|${w.market.symbol}|${w.market.tf}`} run={now} onRun={setRun} balance={balance} setBalance={setBalance} />
          {!now && w.tests[0] && <section aria-label="Last test" className="mt-4 rounded-md border bg-panel p-4"><h3 className="mb-3 text-base">Last test{w.tests[0].script !== w.script && <span className="ml-2 text-sm font-normal text-ink2">of earlier rules</span>}</h3><TestSummary t={w.tests[0]} /></section>}
        </Step>
        <Step n={4} title="Run it live"><GoLive balance={balance} /></Step>
      </>}
    </div>
  );
}
function Step({ n, title, children, innerRef }: { n: number; title: string; children: React.ReactNode; innerRef?: React.Ref<HTMLElement> }) {
  return <section ref={innerRef} aria-label={title} className="scroll-mt-4"><h2 className="mb-3 flex items-center gap-2.5 text-lg"><span className="num grid size-6 place-items-center rounded-full border border-line2 text-sm font-medium text-ink2" aria-hidden>{n}</span>{title}</h2>{children}</section>;
}
/** Prices didn't arrive. Offers another free source instead of a dead end. */
function Prices() {
  const w = useWorkspace(), to = w.market.source === "bitstamp" ? "bybit" : "bitstamp", symbol = sameMarket(w.market.symbol, to) ?? sameMarket("BTCUSD", to)!;
  return <Notice kind="error" action={<span className="flex shrink-0 flex-col gap-2"><Button size="sm" onClick={() => void w.loadBars()}>Try again</Button><Button size="sm" onClick={() => { w.edit({ costs: defaultCosts(to, symbol) }); w.setMarket({ source: to, symbol }); }}>Use {to === "bybit" ? "Bybit" : "Bitstamp"}</Button></span>}>{w.barsError}</Notice>;
}

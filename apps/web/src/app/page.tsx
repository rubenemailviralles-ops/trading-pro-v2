"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import { defaultCosts } from "@tp/core";
import { Copy, Download, Plus, Trash2, Upload } from "lucide-react";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useRef, useState } from "react";
import { toast } from "sonner";
import { Button, Dialog, Loading, Notice, Tip } from "@/components/ui";
import { api, type Strategy } from "@/lib/api";
import { give } from "@/components/give";
import { ago, cn, fmtInt, fmtNum, fmtPct, fmtR, fmtTime, tone } from "@/lib/format";
import { strategyHref } from "@/lib/links";
import { native } from "@/lib/native";
import { STATIC } from "@/lib/links";
import { serverLink } from "@/lib/link";
import { useMode } from "@/lib/store";
import { BLANK, TEMPLATES } from "@/lib/templates";

const newId = () => crypto.randomUUID();
const blank = (x: Partial<Strategy>): Omit<Strategy, "createdAt" | "updatedAt"> => ({ id: newId(), name: "New strategy", description: "", script: BLANK, source: "demo", symbol: "SIM-NAS100", tf: "15m", costs: defaultCosts("demo", "SIM-NAS100"), summary: null, ...x });

/** Real prices that work without an account wherever the app is running. */
const realMarket = () => { const [source, symbol] = STATIC && !native && !serverLink() ? ["bitstamp", "BTCUSD"] : ["bybit", "BTCUSDT"]; return { source, symbol, tf: "15m" as const, costs: defaultCosts(source, symbol) }; };

export default function Library() {
  const router = useRouter(), qc = useQueryClient();
  const { data, error, isPending, refetch } = useQuery({ queryKey: ["strategies"], queryFn: api.strategies, staleTime: 0 });
  const [picking, setPicking] = useState(false), [removing, setRemoving] = useState<Strategy | null>(null), [busy, setBusy] = useState(""), simple = useMode((s) => s.mode === "simple"), [idea, setIdea] = useState("");
  const create = async (x: Partial<Strategy>, key: string) => {
    setBusy(key);
    try { const s = await api.saveStrategy(blank({ ...(simple && !x.source && realMarket()), ...x })); router.push(strategyHref(s.id)); } catch (e) { toast.error((e as Error).message); setBusy(""); }
  };
  const file = useRef<HTMLInputElement>(null);
  const save = (s: Strategy) => { const { id: _i, createdAt: _c, updatedAt: _u, summary: _s, ...rest } = s; void give(`${s.name.replace(/[^\w-]+/g, "-")}.json`, "application/json", JSON.stringify({ tradingPro: 1, ...rest }, null, 2)); };
  const load = async (f: File) => { try { const x = JSON.parse(await f.text()) as Partial<Strategy> & { tradingPro?: number }; if (x.tradingPro !== 1 || typeof x.script !== "string") throw new Error("That isn't a strategy exported from Trading Pro"); await create({ name: String(x.name ?? "Imported").slice(0, 80), description: String(x.description ?? ""), script: x.script, source: x.source, symbol: x.symbol, tf: x.tf, costs: x.costs, drawings: x.drawings, shapes: x.shapes, summary: null }, "import"); } catch (e) { toast.error(e instanceof SyntaxError ? "That file isn't a strategy export" : (e as Error).message); } };
  const starters = (
    <div className="grid gap-px overflow-hidden rounded-md border bg-line sm:grid-cols-2">
      {TEMPLATES.map((t) => (
        <button key={t.name} type="button" disabled={!!busy} onClick={() => void create(t, t.name)} className="flex flex-col bg-panel p-4 text-left hover:bg-raised disabled:opacity-60">
          <span className="font-medium">{t.name}</span><span className="mt-1 block text-sm text-ink2">{t.blurb}</span>
        </button>
      ))}
    </div>
  );
  const actions = (s: Strategy) => <>
    <Tip text="Duplicate"><Button variant="ghost" size="icon" aria-label={`Duplicate ${s.name}`} onClick={() => void create({ ...s, id: newId(), name: `${s.name} copy`.slice(0, 80) }, s.id)}><Copy className="size-3.5" /></Button></Tip>
    <Tip text="Export to a file"><Button variant="ghost" size="icon" aria-label={`Export ${s.name}`} onClick={() => save(s)}><Download className="size-3.5" /></Button></Tip>
    <Tip text="Delete"><Button variant="ghost" size="icon" aria-label={`Delete ${s.name}`} onClick={() => setRemoving(s)}><Trash2 className="size-3.5" /></Button></Tip>
  </>;
  return (
    <div className="mx-auto max-w-6xl px-4 py-6 sm:px-6">
      <div className="mb-5 flex items-center justify-between"><h1 className="text-xl">Systems</h1><div className="flex gap-2"><input ref={file} type="file" accept=".json,application/json" className="sr-only" aria-label="Strategy file" tabIndex={-1} onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = ""; }} /><Button variant="ghost" onClick={() => file.current?.click()}><Upload className="size-4" />Import</Button>{!!data?.length && <Button variant="primary" onClick={() => setPicking(true)}><Plus className="size-4" /><span>New<span className="max-sm:hidden"> strategy</span></span></Button>}</div></div>
      {simple && <form className="mb-7 max-w-3xl" onSubmit={(e) => { e.preventDefault(); void create({ description: idea.trim() }, "idea"); }}>
        <label htmlFor="idea" className="mb-2 block text-lg font-semibold">Type a trading idea</label>
        <textarea id="idea" rows={4} value={idea} onChange={(e) => setIdea(e.target.value)} placeholder="Trade BTC on the 15m chart. Buy when the 9 EMA crosses above the 21 EMA, sell when it crosses below. Stop 1.5 ATR, target 3R, risk 1%." className="block w-full resize-y rounded-md border border-line2 bg-bg px-3 py-2.5 text-base leading-relaxed placeholder:text-ink3 hover:border-ink3" />
        <Button type="submit" variant="primary" className="mt-3 h-12 w-full text-base sm:w-auto sm:px-8" busy={busy === "idea"} disabled={idea.trim().length < 3}>Show me on a chart</Button>
      </form>}
      {isPending ? <Loading>Loading strategies</Loading>
        : error ? <Notice kind="error" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice>
          : !data.length ? (
            <div className="max-w-3xl space-y-5">
              <p className="max-w-prose text-ink2">Describe a trading idea in plain words, watch it trade through history bar by bar, see where its results come from, then run the same rules live.</p>
              <Button variant="primary" busy={busy === "blank"} onClick={() => void create({}, "blank")}><Plus className="size-4" />Write your first strategy</Button>
              <h2 className="pt-3 text-base">Or start from a working example</h2>{starters}
            </div>
          ) : (
            <>
            <ul className="-mx-4 divide-y border-y md:hidden">{data.map((s) => <li key={s.id} className="relative px-4 py-3.5 active:bg-panel">
              <div className="flex items-start justify-between gap-3"><div className="min-w-0"><Link href={strategyHref(s.id)} className="block truncate text-base font-medium after:absolute after:inset-0">{s.name}</Link><p className="text-sm text-ink2">{s.symbol.replace("SIM-", "")} {s.tf}{s.source === "demo" && <span className="text-ink3"> simulated</span>}</p></div>{s.tests?.[0] ? <Tested t={s.tests[0]} /> : s.summary && <b className={cn("num text-lg", tone(s.summary.totalR))}>{fmtR(s.summary.totalR, 1)}</b>}</div>
              {!s.tests?.length && s.summary && s.summary.trades > 1 && <div className="mt-2 flex items-center justify-between gap-4"><Spark v={s.summary.curve} /><span className="num text-right text-sm text-ink2">{fmtPct(s.summary.winRate * 100, 0)} won<br />{fmtInt(s.summary.trades)} trades</span></div>}
              <div className="relative z-10 mt-1 -mb-1.5 -ml-2.5 flex">{actions(s)}</div></li>)}</ul>
            <div className="overflow-x-auto border-y max-md:hidden">
              <table className="w-full min-w-[760px] text-sm">
                <thead><tr className="border-b text-left text-ink3 [&>th]:py-2 [&>th]:pr-4 [&>th]:font-normal"><th>Name</th><th>Tested on</th><th className="w-44">Equity in R</th><th className="text-right">Total</th><th className="text-right">Win rate</th><th className="text-right">Profit factor</th><th className="text-right">Max drawdown</th><th className="text-right">Trades</th><th /></tr></thead>
                <tbody>
                  {data.map((s) => (
                    <tr key={s.id} className="group relative border-b last:border-0 hover:bg-panel [&>td]:py-2.5 [&>td]:pr-4">
                      <td><Link href={strategyHref(s.id)} className="font-medium after:absolute after:inset-0">{s.name}</Link><div className="text-xs text-ink3">edited {ago(s.updatedAt)}</div></td>
                      <td>{s.symbol} {s.tf}{s.source === "demo" && <span className="ml-2 text-xs text-ink3">simulated</span>}{s.summary && <div className="text-xs text-ink3">{fmtTime(s.summary.from, "UTC", "date")} to {fmtTime(s.summary.to, "UTC", "date")}</div>}{s.tests?.[0] && <div className="num text-xs">Last test: {fmtInt(s.tests[0].trades)} trades, <b className={tone(s.tests[0].end - s.tests[0].balance)}>{s.tests[0].end >= s.tests[0].balance ? "+" : ""}{fmtPct((s.tests[0].end / s.tests[0].balance - 1) * 100)}</b></div>}</td>
                      <td>{s.summary && s.summary.trades > 1 ? <Spark v={s.summary.curve} /> : <span className="text-ink3">Not tested yet</span>}</td>
                      {s.summary ? <>
                        <td className={cn("num text-right font-semibold", tone(s.summary.totalR))}>{fmtR(s.summary.totalR, 1)}</td><td className="num text-right">{fmtPct(s.summary.winRate * 100)}</td>
                        <td className="num text-right">{s.summary.profitFactor === null ? "∞" : fmtNum(s.summary.profitFactor)}</td><td className="num text-right">{fmtR(-s.summary.maxDrawdownR, 1)}</td><td className="num text-right">{fmtInt(s.summary.trades)}</td>
                      </> : <td colSpan={5} />}
                      <td className="relative z-10 text-right whitespace-nowrap opacity-0 group-focus-within:opacity-100 group-hover:opacity-100 pointer-coarse:opacity-100">
                        {actions(s)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
            </>
          )}
      <Dialog open={picking} onOpenChange={setPicking} title="New strategy" wide>
        <Button variant="primary" className="mb-5" busy={busy === "blank"} onClick={() => void create({}, "blank")}>Start from your own idea</Button>
        <h3 className="mb-2 text-sm text-ink2">Start from an example</h3>{starters}
      </Dialog>
      <Dialog open={!!removing} onOpenChange={(o) => !o && setRemoving(null)} title={`Delete ${removing?.name}?`} description="The rules and description are removed for good. Anything already running from this strategy keeps running, because it uses its own copy.">
        <div className="flex justify-end gap-2"><Button onClick={() => setRemoving(null)}>Keep it</Button><Button variant="danger" onClick={() => void api.deleteStrategy(removing!.id).then(() => { setRemoving(null); return qc.invalidateQueries({ queryKey: ["strategies"] }); }).catch((e: Error) => toast.error(e.message))}>Delete strategy</Button></div>
      </Dialog>
    </div>
  );
}

/** The latest saved test, in money rather than R. */
function Tested({ t }: { t: NonNullable<Strategy["tests"]>[number] }) {
  const pct = (t.end / t.balance - 1) * 100;
  return <span className="num shrink-0 text-right"><b className={cn("text-lg", tone(pct))}>{pct >= 0 ? "+" : ""}{fmtPct(pct)}</b><span className="block text-xs text-ink2">{fmtInt(t.trades)} trades, {fmtPct(t.winRate * 100, 0)} won</span></span>;
}
function Spark({ v }: { v: number[] }) {
  const lo = Math.min(0, ...v), hi = Math.max(0, ...v), y = (x: number) => 30 - ((x - lo) / (hi - lo || 1)) * 28;
  return <svg viewBox="0 0 160 32" className="h-8 w-40" aria-hidden><line x1="0" x2="160" y1={y(0)} y2={y(0)} stroke="var(--color-line2)" /><polyline fill="none" stroke="var(--color-ink2)" strokeWidth="1.5" points={v.map((x, i) => `${(i / (v.length - 1)) * 160},${y(x)}`).join(" ")} /></svg>;
}

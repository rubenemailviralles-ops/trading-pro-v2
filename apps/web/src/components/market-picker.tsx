"use client";
import { useQuery } from "@tanstack/react-query";
import { TIMEFRAMES, defaultCosts, parseCsv, type Timeframe } from "@tp/core";
import { Upload } from "lucide-react";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { toast } from "sonner";
import { api } from "@/lib/api";
import { cn } from "@/lib/format";
import { csvStore } from "@/lib/idb";
import { PERIOD_LABEL, periodAllowed, useWorkspace, type Period } from "@/lib/store";
import { PinForm } from "./phone-broker";
import { Button, Dialog, Field, Input, Notice, Popover, Segmented, Select } from "./ui";

export function MarketPicker() {
  const { market: m, setMarket, costs, edit } = useWorkspace(), [open, setOpen] = useState(false), [sheet, setSheet] = useState(false);
  return (
    <>
    <Button className="font-medium md:hidden short:inline-flex!" onClick={() => setSheet(true)}><span className="max-w-28 truncate">{m.symbol.replace("SIM-", "")}</span><span className="text-ink2">{m.tf}</span></Button>
    <Dialog open={sheet} onOpenChange={setSheet} title="Market and costs">
      <div className="space-y-4">
        <Field label="Market"><Button className="w-full justify-between" onClick={() => { setSheet(false); setOpen(true); }}>{m.symbol}<span className="text-ink2">Change</span></Button></Field>
        <div><span className="mb-1 block text-sm text-ink2">Timeframe</span><div className="no-bar -mx-5 overflow-x-auto px-5"><Segmented label="Timeframe" value={m.tf} onChange={(tf) => m.source !== "csv" && setMarket({ tf })} options={TIMEFRAMES.map((t) => ({ value: t, label: t }))} /></div></div>
        {m.source !== "csv" && <div><span className="mb-1 block text-sm text-ink2">History</span><div className="no-bar -mx-5 overflow-x-auto px-5"><Segmented label="History" value={m.period} onChange={(period) => setMarket({ period })} options={(Object.keys(PERIOD_LABEL) as Period[]).filter((p) => periodAllowed(m.tf, p, m.source)).map((p) => ({ value: p, label: PERIOD_LABEL[p] }))} /></div></div>}
        <div className="grid grid-cols-2 gap-3"><Num label="Commission, bp" value={costs.commissionBps} onChange={(commissionBps) => edit({ costs: { ...costs, commissionBps } })} /><Num label="Slippage, bp" value={costs.slippageBps} onChange={(slippageBps) => edit({ costs: { ...costs, slippageBps } })} /></div>
        <p className="text-xs text-ink3">Per side, in basis points of price. 1 bp is 0.01%.</p>
        <Button variant="primary" className="w-full" onClick={() => setSheet(false)}>Done</Button>
      </div>
    </Dialog>
    <Markets open={open} setOpen={setOpen} />
    <div className="hidden flex-wrap items-center gap-1.5 md:flex short:hidden!">
      <Button onClick={() => setOpen(true)} className="font-medium">{m.symbol}</Button>
      <Select label="Timeframe" value={m.tf} disabled={m.source === "csv"} onChange={(tf: Timeframe) => setMarket({ tf })} options={TIMEFRAMES.map((t) => ({ value: t, label: t }))} />
      {m.source !== "csv" && <Select label="History" value={m.period} onChange={(period: Period) => setMarket({ period })} options={(Object.keys(PERIOD_LABEL) as Period[]).map((p) => ({ value: p, label: PERIOD_LABEL[p], disabled: !periodAllowed(m.tf, p, m.source) }))} />}
      <Popover align="start" className="w-72 space-y-3" trigger={<Button variant="ghost">Costs</Button>}>
        <p className="text-sm text-ink2">Charged on every trade. Set these to what your broker really costs: small edges often disappear here.</p>
        <Num label="Commission per side" value={costs.commissionBps} onChange={(commissionBps) => edit({ costs: { ...costs, commissionBps } })} />
        <Num label="Slippage and half the spread" value={costs.slippageBps} onChange={(slippageBps) => edit({ costs: { ...costs, slippageBps } })} />
        <p className="text-xs text-ink3">In basis points of price. 1 bp is 0.01%.</p>
      </Popover>
    </div>
    </>
  );
}
function Num({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }) {
  const [t, setT] = useState(String(value)); useEffect(() => setT((o) => (Number(o) === value ? o : String(value))), [value]);
  const ok = t.trim() !== "" && Number(t) >= 0 && Number(t) <= 200;
  return <Field label={label}><Input inputMode="decimal" value={t} aria-invalid={!ok} onChange={(e) => { setT(e.target.value); const v = Number(e.target.value); if (e.target.value.trim() && v >= 0 && v <= 200) onChange(v); }} /></Field>;
}

function Markets({ open, setOpen }: { open: boolean; setOpen: (o: boolean) => void }) {
  const { market, setMarket, edit } = useWorkspace(), { data, error } = useQuery({ queryKey: ["sources"], queryFn: api.sources, enabled: open }), [src, setSrc] = useState(market.source), [custom, setCustom] = useState(""), [files, setFiles] = useState<string[]>([]), [warn, setWarn] = useState<string[]>([]), file = useRef<HTMLInputElement>(null);
  useEffect(() => { if (open) { setSrc(market.source); setWarn([]); void csvStore.names().then(setFiles).catch(() => {}); } }, [open, market.source]);
  const choose = (source: string, symbol: string, tf?: Timeframe) => { edit({ costs: defaultCosts(source, symbol) }); setMarket({ source, symbol, ...(tf && { tf }) }); setOpen(false); };
  const s = data?.find((x) => x.id === src);
  const load = async (f: File) => {
    try { const name = f.name.replace(/\.csv$/i, "").replace(/[^\w.-]+/g, "-").slice(0, 30) || "import", r = parseCsv(await f.text(), name); await csvStore.put(name, r.series); if (r.warnings.length) { setWarn(r.warnings); setFiles(await csvStore.names()); } else choose("csv", name, r.series.tf); }
    catch (e) { toast.error((e as Error).message); }
  };
  return (
    <Dialog open={open} onOpenChange={setOpen} title="Choose a market" wide>
      {error && <Notice kind="error">{error.message}</Notice>}
      <div className="grid gap-5 sm:grid-cols-[180px_1fr]">
        <div className="no-bar flex max-sm:-mx-5 max-sm:overflow-x-auto max-sm:px-5 sm:flex-col" role="group" aria-label="Data source">{[...(data ?? []).map((x) => [x.id, x.label] as const), ["csv", "Your own CSV"] as const].map(([id, label]) => <button key={id} type="button" aria-pressed={src === id} onClick={() => setSrc(id)} className={cn("shrink-0 rounded-sm px-2.5 py-1.5 text-left text-sm text-ink2 hover:bg-raised pointer-coarse:py-2.5", src === id && "bg-raised text-ink")}>{label}</button>)}</div>
        <div className="min-h-56">
          {src === "csv" ? <div className="space-y-3">
            <p className="text-sm text-ink2">On TradingView, open the chart menu, choose &ldquo;Export chart data&rdquo; and bring the file here. MetaTrader history exports work too. Files stay in this browser.</p>
            <input ref={file} type="file" accept=".csv,text/csv,text/plain" className="sr-only" aria-label="CSV file" onChange={(e) => { const f = e.target.files?.[0]; if (f) void load(f); e.target.value = ""; }} />
            <Button variant="primary" onClick={() => file.current?.click()}><Upload className="size-3.5" />Choose a file</Button>
            {warn.length > 0 && <Notice kind="warn">Imported, with notes: <ul className="text-ink2">{warn.map((w) => <li key={w}>{w}</li>)}</ul></Notice>}
            {files.length > 0 && <div><h3 className="mb-1 text-sm">In this browser</h3>{files.map((f) => <button key={f} type="button" className="block w-full rounded-sm px-2 py-1.5 text-left text-sm hover:bg-raised" onClick={() => void csvStore.get(f).then((x) => x && choose("csv", f, x.tf))}>{f}</button>)}</div>}
          </div> : s && <>
            <p className="mb-3 text-sm text-ink2">{s.note}</p>
            {s.locked ? <><p className="mb-3 text-sm">Enter your PIN to use this broker&apos;s prices.</p><PinForm first={false} /></> : !s.connected ? <Link href="/connections" className="text-sm text-sel hover:underline">Add a {s.label} connection</Link> : <>
              <div className="grid grid-cols-2 gap-1">{s.symbols.map((x) => <button key={x.id} type="button" aria-pressed={market.symbol === x.id} onClick={() => choose(s.id, x.id)} className={cn("rounded-sm border px-3 py-2 text-left hover:bg-raised", market.symbol === x.id && "border-ink2")}><span className="font-medium">{x.id}</span><span className="block text-xs text-ink3">{x.label}</span></button>)}</div>
              {!!s.more?.length && <Select label="More markets" className="mt-3 w-full" value="" onChange={(v) => choose(s.id, v)} options={[{ value: "", label: `${s.more.length} more markets` }, ...s.more.map((x) => ({ value: x.id, label: x.label && x.label !== x.id ? `${x.id}, ${x.label}` : x.id }))]} />}
              {s.id !== "demo" && <form className="mt-3 flex gap-2" onSubmit={(e) => { e.preventDefault(); if (custom.trim()) choose(s.id, s.id === "ctrader" ? custom.trim() : custom.trim().toUpperCase()); }}><Input value={custom} onChange={(e) => setCustom(e.target.value)} placeholder="Another symbol" aria-label="Another symbol" /><Button type="submit" disabled={!custom.trim()}>Use</Button></form>}
            </>}
          </>}
        </div>
      </div>
    </Dialog>
  );
}

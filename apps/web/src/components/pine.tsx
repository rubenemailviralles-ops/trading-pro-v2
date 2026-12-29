"use client";
import { compile, toBotCode, toMql5, toPine } from "@tp/core";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { ROBOT } from "@/lib/links";
import { useWorkspace } from "@/lib/store";
import { Button, Dialog, Segmented } from "./ui";
export async function copy(text: string, what: string) { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast.error("The browser blocked copying. Select the text and copy it by hand"); } }

export function ExportButton({ script, disabled }: { script: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false), [to, setTo] = useState<"pine" | "mt5" | "ctrader">("pine"), tf = useWorkspace((s) => s.market.tf), name = useWorkspace((s) => s.name), symbol = useWorkspace((s) => s.market.symbol);
  const out = useMemo((): { code: string; error?: string } => {
    if (!open) return { code: "" };
    const c = compile(script);
    if (!c.ok) return { code: "", error: "Fix the rules first" };
    const ast = { ...c.strategy.ast, name: name.trim() || c.strategy.ast.name };
    try { return { code: to === "pine" ? toPine(ast) : (to === "mt5" ? toMql5 : toBotCode)(ast, tf, c.strategy.warmup(tf)) }; } catch (e) { return { code: "", error: (e as Error).message }; }
  }, [open, script, to, tf, name]);
  const save = () => { const a = document.createElement("a"), file = `${name.replace(/[^\w -]+/g, "").trim().replace(/\s+/g, "-") || "strategy"}.mq5`; a.href = URL.createObjectURL(new Blob([out.code], { type: "text/plain" })); a.download = file; a.click(); setTimeout(() => URL.revokeObjectURL(a.href), 5000); };
  return <>
    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setOpen(true)}>Export</Button>
    <Dialog open={open} onOpenChange={setOpen} wide title="Export this strategy" description="A copy that runs on another platform, with that platform's own prices and fills. Expect close results, not identical ones.">
      <Segmented label="Platform" value={to} onChange={setTo} options={[{ value: "pine", label: "TradingView" }, { value: "mt5", label: "MetaTrader 5" }, { value: "ctrader", label: "cTrader" }]} />
      {to === "pine" ? <p className="my-3 text-sm text-ink2">Paste it into TradingView&apos;s Pine Editor and add it to a chart.</p>
        : to === "ctrader" ? <div className="my-3 space-y-3 text-sm text-ink2"><p>Runs in cTrader&apos;s own cloud, so it trades with your phone off. The robot file is the same for every strategy; the line below tells it what to trade.</p><ol className="list-decimal space-y-1 pl-5"><li>Download the robot once and open the file with the cTrader app.</li><li>In cTrader, open Algo, choose the robot and add an instance on {symbol}. Any timeframe is fine: it always trades {tf} bars.</li><li>Paste the strategy line into its settings. For a prop firm challenge, also fill in the guard.</li><li>Start it in the cloud, on a demo account first. Read its log: it says so if it is not trading.</li></ol><p>Don&apos;t run the same strategy from this app on that account too, or every trade is taken twice.</p></div>
        : <ol className="my-3 list-decimal space-y-1 pl-5 text-sm text-ink2"><li>In MetaTrader 5, choose File, Open Data Folder, and put the file in MQL5, Experts.</li><li>Open it in MetaEditor and press Compile.</li><li>Test it in the Strategy Tester, then drag it onto a demo chart of the same market. It always trades {tf} bars.</li><li>Check the BrokerClock input. If it doesn&apos;t match your broker, the EA says so and takes no trades.</li></ol>}
      {out.error ? <p className="text-sm text-down">{out.error}</p> : <pre className={`${to === "ctrader" ? "max-h-32 break-all whitespace-pre-wrap" : "max-h-[42dvh]"} overflow-auto rounded-sm border bg-bg p-3 font-mono text-xs leading-relaxed`}>{to === "mt5" ? `${out.code.slice(0, 6000)}\n\n(${out.code.split("\n").length} lines in the full file)` : out.code}</pre>}
      <div className="mt-4 flex justify-end gap-2"><Button disabled={!out.code} onClick={() => void copy(out.code, to === "pine" ? "Pine Script" : to === "mt5" ? "Expert Advisor" : "Strategy line")}>{to === "ctrader" ? "Copy strategy line" : "Copy"}</Button>{to === "ctrader" && <a href={ROBOT} download className="inline-flex h-8.5 items-center rounded-sm bg-ink px-3 text-sm font-medium text-bg pointer-coarse:h-11">Download robot</a>}{to === "mt5" && <Button variant="primary" disabled={!out.code} onClick={save}>Download .mq5</Button>}</div>
    </Dialog>
  </>;
}

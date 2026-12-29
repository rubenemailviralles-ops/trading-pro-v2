"use client";
import { compile, toPine } from "@tp/core";
import { useMemo, useState } from "react";
import { toast } from "sonner";
import { Button, Dialog } from "./ui";
export async function copy(text: string, what: string) { try { await navigator.clipboard.writeText(text); toast(`${what} copied`); } catch { toast.error("The browser blocked copying. Select the text and copy it by hand"); } }
export function PineButton({ script, disabled }: { script: string; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const pine = useMemo(() => { if (!open) return ""; const c = compile(script); return c.ok ? toPine(c.strategy.ast) : ""; }, [open, script]);
  return <>
    <Button size="sm" variant="ghost" disabled={disabled} onClick={() => setOpen(true)}>Export to TradingView</Button>
    <Dialog open={open} onOpenChange={setOpen} wide title="Pine Script for TradingView" description="Paste into TradingView's Pine Editor and add it to a chart. TradingView uses its own data and fill rules, so expect close results rather than identical ones.">
      <pre className="max-h-[50dvh] overflow-auto rounded-sm border bg-bg p-3 font-mono text-xs leading-relaxed">{pine}</pre>
      <div className="mt-4 flex justify-end"><Button variant="primary" onClick={() => void copy(pine, "Pine Script")}>Copy script</Button></div>
    </Dialog>
  </>;
}

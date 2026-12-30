"use client";
import { ArrowLeft } from "lucide-react";
import { useState } from "react";
import { useWorkspace } from "@/lib/store";
import { RunState } from "./build";
import { StrategyChart } from "./strategy-chart";
import { Button, Loading } from "./ui";

/** The strategy's chart with room to work: indicators, drawings and the trades the rules take. */
export function ChartPage({ onDone }: { onDone: () => void }) {
  const w = useWorkspace(), trades = w.result?.trades ?? [], [focus, setFocus] = useState<number | null>(null), at = Math.min(trades.length - 1, focus ?? trades.length - 1);
  if (w.barsError || w.runError) return <RunState />;
  return (
    <div className="flex h-full min-h-[420px] flex-col">
      <div className="flex shrink-0 items-center gap-2 border-b bg-panel px-2 py-1"><Button variant="ghost" onClick={onDone}><ArrowLeft className="size-4" />Back to Build</Button>{w.errors.length > 0 && <span className="truncate text-sm text-down">Line {w.errors[0].line}: {w.errors[0].message}</span>}</div>
      {w.bars ? <StrategyChart studio bars={w.bars} plots={w.plots} trades={trades} focus={Math.max(0, at)} onFocus={setFocus} className="min-h-0 flex-1 rounded-none border-0" /> : <Loading>Loading price history</Loading>}
    </div>
  );
}

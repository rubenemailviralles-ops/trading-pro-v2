"use client";
import { useEffect, useRef, useState } from "react";
import { runMany } from "@/lib/pool";
import { Button } from "./ui";

/** Runs a batch of backtests with progress and a cancel button. */
export function useSweep() {
  const [progress, setProgress] = useState<[number, number] | null>(null), ctl = useRef<AbortController | null>(null);
  useEffect(() => () => ctl.current?.abort(), []);
  const go = async (jobs: Parameters<typeof runMany>[0]) => {
    ctl.current?.abort(); const c = (ctl.current = new AbortController());
    setProgress([0, jobs.length]); let last = 0;
    try { return await runMany(jobs, (d) => { const n = performance.now(); if (n - last > 60 || d === jobs.length) { last = n; setProgress([d, jobs.length]); } }, c.signal); }
    finally { if (ctl.current === c) setProgress(null); }
  };
  return { progress, go, cancel: () => ctl.current?.abort() };
}
export const Progress = ({ p, onCancel }: { p: [number, number]; onCancel: () => void }) => <div data-working className="flex items-center gap-3" role="status"><div className="h-1.5 w-40 rounded-full bg-line2"><i className="block h-full rounded-full bg-ink" style={{ width: `${(p[0] / p[1]) * 100}%` }} /></div><span className="num text-sm text-ink2">{p[0]} of {p[1]} backtests</span><Button size="sm" variant="ghost" onClick={onCancel}>Cancel</Button></div>;

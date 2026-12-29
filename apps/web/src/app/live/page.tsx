"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { EventList } from "@/components/shell";
import { Button, Dialog, Empty, EnvBadge, Loading, Notice } from "@/components/ui";
import { PositionStrip } from "@/components/position";
import { api, type LiveItem } from "@/lib/api";
import { liveHref } from "@/lib/links";
import { ago, cn, fmtMoney, fmtPct, fmtR, tone } from "@/lib/format";

const ORDER = { live: 0, practice: 1, paper: 2 };
export default function Live() {
  const qc = useQueryClient(), { data, error, isPending, refetch } = useQuery({ queryKey: ["deployments"], queryFn: api.deployments }), { data: events } = useQuery({ queryKey: ["events"], queryFn: api.events });
  const [asking, setAsking] = useState(false), [busy, setBusy] = useState(false);
  if (isPending) return <Loading>Loading running strategies</Loading>;
  if (error) return <div className="p-6"><Notice kind="error" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>;
  const on = data.filter((x) => x.deployment.status !== "stopped").sort((a, b) => ORDER[a.deployment.env] - ORDER[b.deployment.env]), off = data.filter((x) => x.deployment.status === "stopped"), open = on.filter((x) => x.live?.position).length;
  const stopAll = async () => {
    setBusy(true);
    try { const r = await api.stopAll(); if (r.failed.length) toast.error("Some trades could not be closed. Check the broker now", { description: r.failed.join("\n"), duration: Infinity }); else { toast("Everything is closed and stopped"); setAsking(false); } } catch (e) { toast.error((e as Error).message); }
    setBusy(false); void qc.invalidateQueries({ queryKey: ["deployments"] });
  };
  if (!data.length) return <Empty title="Nothing is running yet" action={<Link href="/" className="text-sel hover:underline">Choose a strategy to run</Link>}>Open a strategy and go to Deploy. Paper trading needs no account and starts in one click.</Empty>;
  return (
    <div className="grid min-h-full lg:grid-cols-[minmax(0,1fr)_340px]">
      <div className="min-w-0 p-4 sm:p-6">
        <div className="mb-4 flex items-center justify-between gap-3"><h1 className="text-xl">Running<span className="max-sm:hidden"> strategies</span></h1>{on.length > 0 && <Button variant="danger" onClick={() => setAsking(true)}>Close and stop everything</Button>}</div>
        {on.length ? <div className="divide-y border-y">{on.map((x) => <Row key={x.deployment.id} x={x} />)}</div> : <p className="text-ink2">Nothing is running right now.</p>}
        {off.length > 0 && <><h2 className="mt-8 mb-2 text-base">Stopped</h2><ul className="divide-y border-y text-sm">{off.map(({ deployment: d }) => <li key={d.id} className="relative flex items-center gap-4 py-2 hover:bg-panel"><Link href={liveHref(d.id)} className="font-medium after:absolute after:inset-0">{d.name}</Link><span className="text-ink2">{d.symbol} {d.tf}</span><EnvBadge env={d.env} /><span className="ml-auto text-ink3">started {ago(d.startedAt)}</span></li>)}</ul></>}
      </div>
      <aside className="border-t lg:border-t-0 lg:border-l" aria-label="Activity"><h2 className="border-b px-3 py-3 text-base">Activity</h2><EventList events={(events ?? []).slice(0, 40)} /></aside>
      <Dialog open={asking} onOpenChange={setAsking} title="Close and stop everything?" description={`${open ? `${open} open ${open === 1 ? "trade" : "trades"} will be closed at market price` : "No trades are open"}. ${on.length} ${on.length === 1 ? "strategy" : "strategies"} will stop.`}><div className="flex justify-end gap-2"><Button onClick={() => setAsking(false)}>Keep running</Button><Button variant="danger" busy={busy} onClick={() => void stopAll()}>Close and stop everything</Button></div></Dialog>
    </div>
  );
}
function Row({ x: { deployment: d, live } }: { x: LiveItem }) {
  const p = live?.position;
  return (
    <article className={cn("relative py-4 pl-3 hover:bg-panel active:bg-panel sm:pl-4", d.env === "live" ? "border-l-3 border-l-live" : "border-l-3 border-l-transparent")}>
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1"><Link href={liveHref(d.id)} className="text-lg font-medium after:absolute after:inset-0">{d.name}</Link><span className="text-ink2">{d.symbol} {d.tf}</span><EnvBadge env={d.env} />
        <span className={cn("text-sm", live?.health === "retrying" ? "text-down" : "text-ink2")}>{live?.health === "retrying" ? `Reconnecting: ${live.message}` : live?.message ?? "Starting"}</span>
        <span className="num flex gap-5 text-sm max-sm:w-full sm:ml-auto sm:pr-3"><span className="text-ink2">Today <b className={tone(live?.todayR ?? 0)}>{fmtR(live?.todayR ?? 0)}</b></span><span className="text-ink2">Balance <b className="text-ink">{fmtMoney(live?.equity ?? d.startEquity)}</b>{d.env === "paper" && live && ` (${fmtPct((live.equity / d.startEquity - 1) * 100)})`}</span></span></div>
      {p && live && <div className="mt-3 pr-3"><PositionStrip p={p} price={live.price} /></div>}
    </article>
  );
}

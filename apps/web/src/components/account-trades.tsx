"use client";
import { useQuery, useQueryClient } from "@tanstack/react-query";
import Link from "next/link";
import { useState } from "react";
import { toast } from "sonner";
import { api, type AccountTrades } from "@/lib/api";
import { cn, fmtMoney, fmtPrice, tone } from "@/lib/format";
import { liveHref } from "@/lib/links";
import { Button, Dialog, EnvBadge } from "./ui";

type Row = AccountTrades["trades"][number] & { connectionId: string };
/** What is really open at the broker right now, whoever opened it. */
export function AccountTradesList() {
  const qc = useQueryClient(), { data: conns } = useQuery({ queryKey: ["connections"], queryFn: api.connections }), { data: status } = useQuery({ queryKey: ["status"], queryFn: api.status });
  const { data } = useQuery({ queryKey: ["account-trades"], queryFn: api.accountTrades, enabled: !!conns?.length && status?.keys !== "locked", refetchInterval: 5000 }), [ask, setAsk] = useState<Row | null>(null), [busy, setBusy] = useState(false);
  if (!data?.length) return null;
  const close = async () => { setBusy(true); try { await api.closeAccountTrade(ask!.connectionId, ask!.id); toast("Trade closed"); setAsk(null); await qc.invalidateQueries({ queryKey: ["account-trades"] }); } catch (e) { toast.error((e as Error).message); } setBusy(false); };
  return (
    <section className="mb-8" aria-labelledby="at-broker"><h2 id="at-broker" className="mb-1 text-base">Open at your broker</h2>
      <div className="divide-y border-y">{data.map((a) => <div key={a.connectionId} className="py-3">
        <div className="flex flex-wrap items-center gap-3 text-sm"><span className="font-medium">{a.label}</span><EnvBadge env={a.env} /><span className={a.error ? "text-down" : "text-ink2"}>{a.error ?? (a.trades.length ? `${a.trades.length} open` : "No open trades")}</span></div>
        {a.trades.length > 0 && <ul className="mt-2 space-y-2">{a.trades.map((t) => <li key={t.id} className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm"><b>{t.symbol}</b><span>{t.side === "long" ? "Long" : "Short"} from <span className="num">{fmtPrice(t.price)}</span></span><span className={t.stop === null ? "text-down" : "text-ink2"}>{t.stop === null ? "No stop" : <>stop <span className="num">{fmtPrice(t.stop)}</span></>}</span><span className="text-ink3">{t.deploymentId ? <Link className="text-sel hover:underline" href={liveHref(t.deploymentId)}>{t.by}</Link> : (t.by ?? "Opened elsewhere")}</span><span className="ml-auto flex items-center gap-3"><b className={cn("num", tone(t.pnl))}>{t.pnl > 0 ? "+" : ""}{fmtMoney(t.pnl)}</b>{!t.deploymentId && <Button size="sm" onClick={() => setAsk({ ...t, connectionId: a.connectionId })}>Close</Button>}</span></li>)}</ul>}
      </div>)}</div>
      <Dialog open={!!ask} onOpenChange={(o) => !o && setAsk(null)} title={`Close ${ask?.symbol} at market price?`} description="If the cTrader robot opened it, the robot keeps running and may open another. Stop it in the cTrader app if you want it to stay out."><div className="flex justify-end gap-2"><Button onClick={() => setAsk(null)}>Keep it</Button><Button variant="danger" busy={busy} onClick={() => void close()}>Close trade</Button></div></Dialog>
    </section>
  );
}

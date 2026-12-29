"use client";
import { useQuery } from "@tanstack/react-query";
import { COIN_NAMES, NEWS, NEWS_TO, REGION_LABEL, newsName, type NewsRegion } from "@tp/core";
import { useEffect, useMemo, useState } from "react";
import { Button, Loading, Notice, Segmented } from "@/components/ui";
import { api } from "@/lib/api";
import { ago, cn, fmtTime } from "@/lib/format";
import { usePrefs } from "@/lib/store";

const REGIONS = ["us", "eu", "uk", "jp"] as const, DAY = 86_400_000;
const until = (ms: number) => { const h = ms / 3_600_000; return h < 1 ? `in ${Math.max(1, Math.round(ms / 60_000))} min` : h < 48 ? `in ${Math.round(h)} hours` : `in ${Math.round(h / 24)} days`; };

export default function News() {
  const tz = usePrefs((s) => s.tz), [now, setNow] = useState(0), [where, setWhere] = useState<"all" | NewsRegion>("all"), [coin, setCoin] = useState(""), [more, setMore] = useState(false);
  useEffect(() => { const f = () => setNow(Date.now()); f(); const t = setInterval(f, 30_000); return () => clearInterval(t); }, []);
  const { data, error, isPending, isFetching, refetch } = useQuery({ queryKey: ["headlines"], queryFn: api.headlines, refetchInterval: 5 * 60_000, staleTime: 60_000 });
  const events = useMemo(() => NEWS.filter((e) => (e.until ?? e.t) >= now && (where === "all" || e.region === where)).slice(0, more ? 24 : 8), [now, where, more]);
  const coins = COIN_NAMES.filter((c) => data?.items.some((h) => h.coins.includes(c))), shown = data?.items.filter((h) => !coin || h.coins.includes(coin)) ?? [];
  if (!now) return <Loading />;
  return (
    <div className="mx-auto grid max-w-6xl gap-8 px-4 py-6 sm:px-6 lg:grid-cols-[minmax(0,1fr)_360px]">
      <section aria-labelledby="crypto">
        <div className="flex items-baseline justify-between gap-3"><h1 id="crypto" className="text-xl">Crypto news</h1>{data && <span className="flex items-baseline gap-3 text-sm text-ink3"><span>Updated {ago(data.at)}</span><button type="button" className="text-sel hover:underline disabled:text-ink3" disabled={isFetching} onClick={() => void refetch()}>Refresh</button></span>}</div>
        {coins.length > 1 && <div className="no-bar -mx-4 mt-3 flex gap-1.5 overflow-x-auto px-4 sm:mx-0 sm:flex-wrap sm:px-0" role="group" aria-label="Coin">{["", ...coins].map((c) => <button key={c} type="button" aria-pressed={coin === c} onClick={() => setCoin(c)} className={cn("h-7 shrink-0 rounded-sm border border-line2 px-2.5 text-sm text-ink2 hover:text-ink pointer-coarse:h-11 pointer-coarse:px-3.5", coin === c && "bg-hover text-ink")}>{c || "All"}</button>)}</div>}
        {isPending ? <Loading>Fetching headlines</Loading> : error ? <div className="mt-4"><Notice kind="error" action={<Button size="sm" onClick={() => void refetch()}>Try again</Button>}>{error.message}</Notice></div>
          : <ul className="mt-3 divide-y border-y">{shown.map((h) => <li key={h.url}><a href={h.url} target="_blank" rel="noopener noreferrer nofollow" className="block py-3 hover:bg-panel"><span className="font-medium text-ink">{h.title}</span><span className="mt-0.5 block text-sm text-ink3">{h.source}, {ago(h.at)}</span></a></li>)}</ul>}
        {!!data?.missing.length && <p className="mt-3 text-sm text-ink3">Not reachable just now: {data.missing.join(", ")}.</p>}
        <p className="mt-3 text-sm text-ink3">Headlines open on the publisher&apos;s own site. Strategies don&apos;t trade on them.</p>
      </section>
      <section aria-labelledby="calendar" className="lg:border-l lg:pl-8 max-lg:order-first">
        <h2 id="calendar" className="text-xl">Coming up</h2>
        <div className="no-bar -mx-4 mt-3 overflow-x-auto px-4"><Segmented label="Region" value={where} onChange={setWhere} options={[{ value: "all", label: "All" }, ...REGIONS.map((r) => ({ value: r, label: { us: "US", eu: "Europe", uk: "UK", jp: "Japan" }[r] }))]} /></div>
        <ul className="mt-3 divide-y border-y">{events.map((e) => { const live = e.t <= now, soon = e.t - now < DAY; return <li key={`${e.region}${e.kind}${e.t}`} className={cn("py-2.5", !more && "max-lg:nth-[n+4]:hidden")}><div className="flex items-baseline justify-between gap-3"><span className="font-medium">{newsName(e)}</span><span className={cn("num shrink-0 text-sm", soon ? "text-live" : "text-ink3")}>{live ? "now" : until(e.t - now)}</span></div><p className="num text-sm text-ink2">{fmtTime(e.t, tz)}{e.until && ` to ${fmtTime(e.until, tz, "time")}, no exact time`}<span className="sr-only"> {REGION_LABEL[e.region]}</span></p></li>; })}</ul>
        {!events.length && <p className="mt-3 text-sm text-ink2">Nothing left in the calendar.</p>}
        <button type="button" className="mt-3 text-sm text-sel hover:underline" onClick={() => setMore(!more)}>{more ? "Show fewer" : "Show more"}</button>
        <p className="mt-3 text-sm text-ink3">Published dates up to the end of {new Date(NEWS_TO - DAY).getUTCFullYear()}: rate decisions for all four, jobs and inflation for the US. Surprise announcements can&apos;t be listed. Add <code className="font-mono text-xs">avoid news 30 minutes</code> to a strategy to stay out around them.</p>
      </section>
    </div>
  );
}

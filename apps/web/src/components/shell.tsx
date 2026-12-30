"use client";
import { QueryClient, QueryClientProvider, useQuery, useQueryClient } from "@tanstack/react-query";
import { Activity, Bell, Cable, ListTree, Newspaper, Radar } from "lucide-react";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useState, type ReactNode } from "react";
import { Toaster, toast } from "sonner";
import { ApiError, api, openStream, type AppEvent, type LiveItem } from "@/lib/api";
import { ago, cn, fmtR, tone } from "@/lib/format";
import { serverLink } from "@/lib/link";
import { native } from "@/lib/native";
import { initPrefs } from "@/lib/store";
import { PinForm, useAwake } from "./phone-broker";
import { Updater } from "./updater";
import { Button, Dialog, Popover, TipProvider } from "./ui";

export function Providers({ children }: { children: ReactNode }) {
  const [qc] = useState(() => new QueryClient({ defaultOptions: { queries: { refetchOnWindowFocus: false, staleTime: 10_000, retry: (n, e) => !(e instanceof ApiError && e.status >= 400 && e.status < 500) && n < 2 } } }));
  useEffect(initPrefs, []);
  return <QueryClientProvider client={qc}><TipProvider><Shell>{children}</Shell></TipProvider><Toaster theme="dark" position="bottom-right" mobileOffset={{ bottom: "calc(76px + env(safe-area-inset-bottom))", left: 12, right: 12 }} toastOptions={{ style: { background: "var(--color-raised)", border: "1px solid var(--color-line2)", color: "var(--color-ink)", borderRadius: 5, fontFamily: "var(--font-sans)" } }} /></QueryClientProvider>;
}

/** One stream for the whole app: live prices go into the deployments cache, events into the bell and toasts. */
function useStream(enabled: boolean): boolean {
  const qc = useQueryClient();
  const [up, setUp] = useState(true);
  useEffect(() => {
    if (!enabled) return;
    return openStream({
    open: () => { setUp(true); void qc.invalidateQueries({ queryKey: ["deployments"] }); void qc.invalidateQueries({ queryKey: ["events"] }); },
    error: () => setUp(false),
    snapshot: (s) => {
      qc.setQueryData<LiveItem[]>(["deployments"], (old) => old?.map((x) => (x.deployment.id === s.id ? { ...x, live: s } : x)));
    },
    event: (ev) => {
      qc.setQueryData<AppEvent[]>(["events"], (old) => [ev, ...(old ?? [])].slice(0, 100));
      if (ev.deploymentId) void qc.invalidateQueries({ queryKey: ["deployment", ev.deploymentId] });
      if (ev.kind !== "stop") (ev.kind === "error" ? toast.error : ev.kind === "warning" ? toast.warning : toast)(ev.title, { description: ev.body });
      if (["opened", "closed", "error"].includes(ev.kind) && document.hidden && !native && "Notification" in window && Notification.permission === "granted") new Notification(ev.title, { body: ev.body, tag: String(ev.id) });
    } });
  }, [qc, enabled]);
  return up;
}

const NAV = [["/", "Systems", ListTree], ["/scan", "Scanner", Radar], ["/live", "Live", Activity], ["/news", "News", Newspaper], ["/connections", "Connections", Cable]] as const;
const isOn = (href: string, path: string) => (href === "/" ? path === "/" || path === "/s" : path.startsWith(href));

function Shell({ children }: { children: ReactNode }) {
  const path = usePathname().replace(/(.)\/$/, "$1"), bare = path === "/login";
  const [linked, setLinked] = useState(false);
  useEffect(() => { setLinked(!!serverLink()); if (serverLink()) native?.running(0, ""); }, []);
  const up = useStream(!bare), { data: items } = useQuery({ queryKey: ["deployments"], queryFn: api.deployments, enabled: !bare });
  // Inside a strategy, phones get that page's own header and stage bar instead.
  const inside = path === "/s", open = items?.some((x) => x.live?.position), real = items?.some((x) => x.deployment.env === "live" && x.deployment.status !== "stopped");
  const { data: status } = useQuery({ queryKey: ["status"], queryFn: api.status, enabled: !bare }), mine = items?.some((x) => x.deployment.connectionId && x.deployment.status !== "stopped"), here = !!status?.keys, [asking, setAsking] = useState(false);
  useAwake(here && !!items?.some((x) => x.deployment.status !== "stopped"));
  if (bare) return children;
  return (
    <div className="flex h-dvh flex-col">
      <header className={cn("flex h-12 shrink-0 items-center gap-1 border-b bg-panel px-4 md:gap-2", inside && "max-md:hidden short:hidden!")}>
        <Link href="/" className="mr-4 flex items-center gap-2 font-semibold" style={{ fontStretch: "115%" }}>
          <svg viewBox="0 0 22 22" className="size-5" aria-hidden><path d="M2 11h18" stroke="var(--color-line2)" strokeWidth="2" /><path d="M6 11h9" stroke="var(--color-up)" strokeWidth="6" /><path d="M6 4v14" stroke="var(--color-ink)" strokeWidth="2.5" /></svg>
          Trading Pro
        </Link>
        <nav className="hidden h-full md:flex" aria-label="Main">
          {NAV.map(([href, label]) => {
            const on = isOn(href, path);
            return <Link key={href} href={href} aria-current={on ? "page" : undefined} className={cn("flex items-center border-b-2 border-transparent px-3 text-sm text-ink2 hover:text-ink", on && "border-ink text-ink")}>{label}</Link>;
          })}
        </nav>
        <div className="ml-auto flex items-center gap-1"><LiveSummary /><Bellbox /></div>
      </header>
      <Updater keysOpen={status?.keys === "open"} />
      {!up && linked && <div role="alert" className="shrink-0 border-b border-down/40 bg-down/10 px-4 py-1.5 text-sm">Your server can&apos;t be reached, or you need to <Link href="/connections" className="underline">sign in again</Link>. Running strategies keep trading there either way.</div>}
      {!up && !linked && <div role="alert" className="shrink-0 border-b border-down/40 bg-down/10 px-4 py-1.5 text-sm">The engine isn&apos;t reachable. Live prices and backtest data are paused; this page reconnects by itself. If it stays like this, start the engine with <code className="font-mono text-xs">npm run dev</code>.</div>}
      {status?.keys === "locked" && path !== "/connections" && <div role="alert" className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-live/40 bg-live/10 px-4 py-2 text-sm"><span>{mine ? "Your broker strategies are waiting. Enter your PIN so this app can manage them." : "Your broker connection is locked."}</span><Button size="sm" onClick={() => setAsking(true)}>Enter PIN</Button></div>}
      {here && mine && status?.keys === "open" && path.startsWith("/live") && <div className="shrink-0 border-b bg-panel px-4 py-1.5 text-sm text-ink2">{native ? "Trading through your broker. You can lock the phone or close the app." : "Trading through your broker while this app stays open on your screen."}</div>}
      <Dialog open={asking} onOpenChange={setAsking} title="Enter your PIN"><PinForm first={false} onDone={() => setAsking(false)} /></Dialog>
      <main className="min-h-0 flex-1 overflow-auto overscroll-contain">{children}</main>
      {!inside && <nav aria-label="Main" className="grid shrink-0 grid-cols-5 border-t bg-panel pb-[env(safe-area-inset-bottom)] md:hidden">
        {NAV.map(([href, label, Icon]) => { const on = isOn(href, path); return <Link key={href} href={href} aria-current={on ? "page" : undefined} className={cn("relative flex h-14 flex-col items-center justify-center gap-0.5 text-xs text-ink3 active:bg-raised", on && "font-medium text-ink")}><Icon className="size-5" strokeWidth={on ? 2.2 : 1.7} />{label}{href === "/live" && open && <i className={cn("absolute top-2 left-[calc(50%+10px)] size-2 rounded-full", real ? "bg-live" : "bg-sel")} />}</Link>; })}
      </nav>}
    </div>
  );
}

function LiveSummary() {
  const { data } = useQuery({ queryKey: ["deployments"], queryFn: api.deployments });
  const open = data?.filter((x) => x.live?.position) ?? [], real = data?.some((x) => x.deployment.env === "live" && x.deployment.status !== "stopped");
  const running = data?.filter((x) => x.deployment.status !== "stopped").length ?? 0;
  if (!running) return null;
  const r = open.reduce((a, x) => a + (x.live?.position?.r ?? 0), 0);
  return (
    <Link href="/live" className={cn("flex h-7 items-center gap-2 rounded-sm px-2.5 text-sm", real ? "bg-live font-medium text-bg" : "text-ink2 hover:bg-raised")}>
      {real ? "Real money on" : `${running} running`}{open.length > 0 && <span className={cn("num font-semibold", !real && tone(r))}>{fmtR(r)} open</span>}
    </Link>
  );
}

function Bellbox() {
  const qc = useQueryClient();
  const { data } = useQuery({ queryKey: ["events"], queryFn: api.events });
  const unread = data?.filter((e) => !e.read && e.kind !== "info" && e.kind !== "stop").length ?? 0;
  const [perm, setPerm] = useState("granted");
  useEffect(() => { if ("Notification" in window) setPerm(Notification.permission); }, []);
  return (
    <Popover className="w-[min(380px,calc(100vw-1rem))] p-0" trigger={
      <Button variant="ghost" size="icon" className="relative" aria-label={unread ? `${unread} new notifications` : "Notifications"}><Bell className="size-4" />{unread > 0 && <span className="absolute top-0.5 right-0.5 min-w-3.5 rounded-full bg-sel px-1 text-[10px] leading-3.5 font-bold text-bg">{unread > 9 ? "9+" : unread}</span>}</Button>
    }>
      <div className="flex items-center justify-between border-b px-3 py-2"><h2 className="text-sm">Activity</h2>
        <button type="button" className="text-xs text-sel hover:underline disabled:text-ink3" disabled={!unread} onClick={() => void api.readEvents().then(() => qc.invalidateQueries({ queryKey: ["events"] }))}>Mark all read</button></div>
      {perm === "default" && <button type="button" className="w-full border-b px-3 py-2 text-left text-xs text-ink2 hover:bg-hover" onClick={() => void Notification.requestPermission().then(setPerm)}>Turn on desktop alerts for trades</button>}
      <div className="max-h-96 overflow-y-auto"><EventList events={data ?? []} /></div>
    </Popover>
  );
}
export function EventList({ events }: { events: AppEvent[] }) {
  if (!events.length) return <p className="px-3 py-6 text-sm text-ink2">Nothing yet. Trades, stop moves and problems from running strategies appear here.</p>;
  return <ul>{events.map((e) => (
    <li key={e.id} className="border-b px-3 py-2 text-sm last:border-0">
      <div className="flex justify-between gap-3"><span className={cn("font-medium", e.kind === "error" && "text-down")}>{e.title}</span><span className="shrink-0 text-xs text-ink3">{ago(e.at)}</span></div>
      <p className="text-ink2">{e.body}</p>
    </li>))}</ul>;
}

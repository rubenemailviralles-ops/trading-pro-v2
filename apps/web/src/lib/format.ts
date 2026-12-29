import { clsx, type ClassValue } from "clsx";
import { extendTailwindMerge } from "tailwind-merge";
const merge = extendTailwindMerge({ extend: { classGroups: { "font-size": [{ text: ["xs", "sm", "base", "lg", "xl", "2xl", "3xl"] }] } } });
export const cn = (...a: ClassValue[]) => merge(clsx(a));

const MINUS = "\u2212";
/** +2.40R. Always signed, always with a true minus, so columns align and direction never depends on colour. */
export function fmtR(r: number, d = 2): string {
  if (!Number.isFinite(r)) return "–";
  const s = Math.abs(r).toFixed(d);
  return `${Number(s) === 0 ? "" : r > 0 ? "+" : MINUS}${s}R`;
}
export const fmtNum = (x: number, d = 2) => (x === Infinity ? "∞" : !Number.isFinite(x) ? "–" : `${x < 0 && Number(x.toFixed(d)) !== 0 ? MINUS : ""}${Math.abs(x).toFixed(d)}`);
export const fmtPct = (x: number, d = 1) => `${fmtNum(x, d)}%`;
export const fmtInt = (x: number) => Math.round(x).toLocaleString("en-US");
export const fmtMoney = (x: number) => `${x < 0 ? MINUS : ""}${Math.abs(x).toLocaleString("en-US", { maximumFractionDigits: Math.abs(x) >= 1000 ? 0 : 2 })}`;
export const decimals = (p: number) => (p >= 10_000 ? 1 : p >= 100 ? 2 : p >= 10 ? 3 : 5);
export const fmtPrice = (p: number, ref = p) => p.toLocaleString("en-US", { minimumFractionDigits: decimals(ref), maximumFractionDigits: decimals(ref) });
export const tone = (r: number) => (r > 0.005 ? "text-up" : r < -0.005 ? "text-down" : "text-ink2");

const cache = new Map<string, Intl.DateTimeFormat>();
export function fmtTime(t: number, tz: string, kind: "full" | "date" | "time" | "short" = "full"): string {
  const k = `${tz}|${kind}`;
  let f = cache.get(k);
  if (!f) {
    const date = { day: "numeric", month: "short", year: "numeric" } as const, time = { hour: "2-digit", minute: "2-digit", hourCycle: "h23" } as const;
    f = new Intl.DateTimeFormat("en-GB", { timeZone: tz, ...(kind === "full" ? { weekday: "short", ...date, ...time } : kind === "date" ? date : kind === "time" ? time : { day: "numeric", month: "short", ...time }) });
    cache.set(k, f);
  }
  return f.format(t);
}
export function fmtSpan(ms: number): string {
  const m = Math.round(ms / 60_000), h = Math.floor(m / 60), d = Math.floor(h / 24);
  return d >= 60 ? `${Math.round(d / 30.4)} months` : d >= 2 ? `${d} days` : h >= 1 ? `${h}h ${m % 60}m` : `${m}m`;
}
export function ago(t: number, now = Date.now()): string { const s = (now - t) / 1000; return s < 60 ? "just now" : `${fmtSpan(now - t)} ago`; }
export const TZ_OPTIONS = [["UTC", "UTC"], ["Europe/London", "London"], ["America/New_York", "New York"], ["Asia/Tokyo", "Tokyo"]] as const;
export const localTz = () => Intl.DateTimeFormat().resolvedOptions().timeZone || "UTC";

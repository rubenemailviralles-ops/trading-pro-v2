/**
 * Trading sessions and time zones.
 *
 * Sessions follow the local clock of each financial centre, so they move with daylight saving.
 * London and New York transitions are computed from their published rules instead of Intl:
 * this runs once per bar, and Intl.DateTimeFormat is roughly 100x slower. Tests check the two agree.
 */
export type Zone = "utc" | "london" | "newyork" | "tokyo";
export const ZONES: readonly Zone[] = ["utc", "london", "newyork", "tokyo"];
export type Session = "asia" | "london" | "newyork";
export const SESSIONS: readonly Session[] = ["asia", "london", "newyork"];
/** Mutually exclusive buckets, so per-session results always add up to the total. */
export type SessionBucket = "asia" | "asia_london" | "london" | "london_ny" | "newyork" | "off";
export const SESSION_BUCKETS: readonly SessionBucket[] = ["asia", "asia_london", "london", "london_ny", "newyork", "off"];
export const SESSION_LABEL: Record<SessionBucket, string> = {
  asia: "Asia", asia_london: "Asia / London", london: "London",
  london_ny: "London / New York", newyork: "New York", off: "Outside sessions",
};

const H = 3_600_000;
const D = 86_400_000;

/** nth (1-based) Sunday of a month; n = -1 is the last one. Returns the day of the month. */
function sunday(year: number, month: number, n: number): number {
  if (n > 0) {
    const first = new Date(Date.UTC(year, month, 1)).getUTCDay();
    return 1 + ((7 - first) % 7) + (n - 1) * 7;
  }
  const last = new Date(Date.UTC(year, month + 1, 0));
  return last.getUTCDate() - last.getUTCDay();
}

const dst = new Map<number, { ld0: number; ld1: number; ny0: number; ny1: number }>();
function rules(year: number) {
  let r = dst.get(year);
  if (!r) {
    r = {
      ld0: Date.UTC(year, 2, sunday(year, 2, -1), 1), ld1: Date.UTC(year, 9, sunday(year, 9, -1), 1),
      ny0: Date.UTC(year, 2, sunday(year, 2, 2), 7), ny1: Date.UTC(year, 10, sunday(year, 10, 1), 6),
    };
    dst.set(year, r);
  }
  return r;
}

let lastDay = -1;
let lastYear = 1970;
function yearOf(t: number): number {
  const d = Math.floor(t / D);
  if (d !== lastDay) { lastDay = d; lastYear = new Date(t).getUTCFullYear(); }
  return lastYear;
}

export function zoneOffset(zone: Zone, t: number): number {
  switch (zone) {
    case "utc": return 0;
    case "tokyo": return 9 * H;
    case "london": { const r = rules(yearOf(t)); return t >= r.ld0 && t < r.ld1 ? H : 0; }
    case "newyork": { const r = rules(yearOf(t)); return t >= r.ny0 && t < r.ny1 ? -4 * H : -5 * H; }
  }
}

/** Minutes since local midnight. */
export function minuteOfDay(zone: Zone, t: number): number {
  const x = t + zoneOffset(zone, t);
  return Math.floor((((x % D) + D) % D) / 60_000);
}

/** Half-open window [from, to) in minutes; wraps past midnight when from > to. */
export function inWindow(min: number, from: number, to: number): boolean {
  return from <= to ? min >= from && min < to : min >= from || min < to;
}

const SESSION_DEF: Record<Session, { zone: Zone; from: number; to: number }> = {
  asia: { zone: "tokyo", from: 9 * 60, to: 18 * 60 },
  london: { zone: "london", from: 8 * 60, to: 17 * 60 },
  newyork: { zone: "newyork", from: 8 * 60, to: 17 * 60 },
};

/** Weekend in the session's own zone never counts, which matters for 24/7 crypto data. */
export function inSession(s: Session, t: number): boolean {
  const d = SESSION_DEF[s];
  const local = t + zoneOffset(d.zone, t);
  const dow = new Date(local).getUTCDay();
  if (dow === 0 || dow === 6) return false;
  return inWindow(minuteOfDay(d.zone, t), d.from, d.to);
}

export function sessionBucket(t: number): SessionBucket {
  const a = inSession("asia", t), l = inSession("london", t), n = inSession("newyork", t);
  if (l && n) return "london_ny";
  if (a && l) return "asia_london";
  if (n) return "newyork";
  if (l) return "london";
  if (a) return "asia";
  return "off";
}

/** Local calendar parts in any IANA zone, cached per hour. Used by analytics and charts, not per bar. */
export function localClock(tz: string): (t: number) => { day: string; dow: number; hour: number; offset: number } {
  const fmt = new Intl.DateTimeFormat("en-US", {
    timeZone: tz, hourCycle: "h23", year: "numeric", month: "2-digit", day: "2-digit", hour: "2-digit", minute: "2-digit",
  });
  const cache = new Map<number, number>();
  const offsetAt = (t: number) => {
    const key = Math.floor(t / H);
    let off = cache.get(key);
    if (off === undefined) {
      const base = key * H;
      const p: Record<string, number> = {};
      for (const x of fmt.formatToParts(base)) if (x.type !== "literal") p[x.type] = Number(x.value);
      off = Date.UTC(p.year, p.month - 1, p.day, p.hour, p.minute) - base;
      cache.set(key, off);
    }
    return off;
  };
  return (t) => {
    const offset = offsetAt(t);
    const d = new Date(t + offset);
    return { day: d.toISOString().slice(0, 10), dow: d.getUTCDay(), hour: d.getUTCHours(), offset };
  };
}

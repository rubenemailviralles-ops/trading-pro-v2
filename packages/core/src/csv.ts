/**
 * CSV import. Reads TradingView chart exports (time,open,high,low,close,Volume), MetaTrader history
 * exports (<DATE> <TIME> <OPEN> ...) and most other OHLC files.
 */
import { TIMEFRAMES, seriesFromBars, tfToMs, type Bar, type BarSeries, type Timeframe } from "./types";

export interface CsvResult { series: BarSeries; warnings: string[] }

function parseTime(raw: string): number {
  const s = raw.trim().replace(/^"|"$/g, "");
  if (/^\d{9,10}(\.\d+)?$/.test(s)) return Number(s) * 1000;
  if (/^\d{12,13}$/.test(s)) return Number(s);
  if (/[zZ]$|[+-]\d{2}:?\d{2}$/.test(s) && s.includes("T")) return Date.parse(s);
  const m = /^(\d{4})[-./]?(\d{2})[-./]?(\d{2})(?:[ T](\d{1,2}):(\d{2})(?::(\d{2}))?)?/.exec(s);
  return m ? Date.UTC(+m[1], +m[2] - 1, +m[3], +(m[4] ?? 0), +(m[5] ?? 0), +(m[6] ?? 0)) : NaN;
}

export function parseCsv(text: string, symbol: string): CsvResult {
  const lines = text.replace(/^\uFEFF/, "").split(/\r?\n/).filter((l) => l.trim());
  if (lines.length < 3) throw new Error("This file has no price rows");
  const sep = ["\t", ";", ","].map((c) => [c, lines[0].split(c).length] as const).sort((a, b) => b[1] - a[1])[0][0];
  const head = lines[0].split(sep).map((h) => h.trim().replace(/[<>"]/g, "").toLowerCase());
  const col = (...names: string[]) => head.findIndex((h) => names.includes(h));
  const ix = {
    date: col("time", "date", "datetime", "timestamp", "open time", "open_time"), clock: head.includes("date") ? col("time") : -1,
    o: col("open", "o"), h: col("high", "h"), l: col("low", "l"), c: col("close", "c"), v: col("volume", "vol", "tickvol", "v"),
  };
  if (ix.clock >= 0) ix.date = col("date");
  const missing = (["o", "h", "l", "c"] as const).filter((k) => ix[k] < 0).map((k) => ({ o: "open", h: "high", l: "low", c: "close" })[k]);
  if (ix.date < 0) missing.unshift("time" as never);
  if (missing.length) throw new Error(`Missing column${missing.length > 1 ? "s" : ""}: ${missing.join(", ")}. The first row must name the columns`);

  const bars: Bar[] = [];
  let bad = 0;
  for (const line of lines.slice(1)) {
    const p = line.split(sep);
    const num = (i: number) => Number((p[i] ?? "").trim().replace(/^"|"$/g, "") || NaN);
    const b: Bar = {
      t: parseTime(ix.clock >= 0 ? `${p[ix.date]} ${p[ix.clock]}` : p[ix.date] ?? ""),
      o: num(ix.o), h: num(ix.h), l: num(ix.l), c: num(ix.c), v: ix.v >= 0 ? num(ix.v) || 0 : 0,
    };
    const ok = [b.t, b.o, b.h, b.l, b.c].every(Number.isFinite) && b.l > 0 && b.h >= Math.max(b.o, b.c) && b.l <= Math.min(b.o, b.c);
    if (ok) bars.push(b); else bad++;
  }
  if (bars.length < 2) throw new Error("No row in this file could be read as a price bar");
  bars.sort((a, b) => a.t - b.t);
  const clean = bars.filter((b, i) => i === bars.length - 1 || b.t !== bars[i + 1].t);

  const gaps = new Map<number, number>();
  for (let i = 1; i < clean.length; i++) { const d = clean[i].t - clean[i - 1].t; gaps.set(d, (gaps.get(d) ?? 0) + 1); }
  const step = [...gaps].sort((a, b) => b[1] - a[1])[0][0];
  const tf = TIMEFRAMES.find((x) => tfToMs(x) === step) as Timeframe | undefined;
  if (!tf) throw new Error(`Bars are ${Math.round(step / 60000)} minutes apart. Supported timeframes: ${TIMEFRAMES.join(", ")}`);

  const warnings: string[] = [];
  if (bad) warnings.push(`${bad} row${bad > 1 ? "s" : ""} skipped: missing or impossible prices`);
  if (bars.length !== clean.length) warnings.push(`${bars.length - clean.length} duplicate rows removed`);
  if (!/^"?\d{9,13}|[zZ]|[+-]\d{2}:\d{2}/.test(lines[1].split(sep)[ix.date])) warnings.push("Times carry no time zone, so they were read as UTC. Session results will be off if the file uses broker time");
  if (ix.v < 0) warnings.push("No volume column, so volume rules won't trigger");
  return { series: seriesFromBars(symbol, tf, clean), warnings };
}

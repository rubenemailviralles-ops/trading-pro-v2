/**
 * Simulated markets. They let the whole app run with no account and no network, including live paper
 * trading. Prices are random with changing trends and session-dependent volatility: useful for
 * learning the tool, meaningless as evidence that a strategy works.
 */
import { inSession } from "./time";
import { tfToMs, type Bar, type Timeframe } from "./types";

interface Spec { label: string; start: number; dailyVol: number; weekends: boolean; seed: number }
export const DEMO_SYMBOLS: Record<string, Spec> = {
  "SIM-BTCUSD": { label: "Simulated Bitcoin", start: 64_000, dailyVol: 0.024, weekends: true, seed: 11 },
  "SIM-XAUUSD": { label: "Simulated gold", start: 2_650, dailyVol: 0.0095, weekends: false, seed: 23 },
  "SIM-EURUSD": { label: "Simulated euro / dollar", start: 1.085, dailyVol: 0.005, weekends: false, seed: 37 },
  "SIM-NAS100": { label: "Simulated Nasdaq 100", start: 20_500, dailyVol: 0.012, weekends: false, seed: 53 },
};
export const DEMO_START = Date.UTC(2025, 0, 1);
const MIN = 60_000;

/** One-minute path from a fixed start, extended on demand. The same minute always has the same price. */
export class DemoMarket {
  private t: number[] = []; private o: number[] = []; private h: number[] = []; private l: number[] = []; private c: number[] = []; private v: number[] = [];
  private next = DEMO_START;
  private s: number;
  private x: number;
  private drift = 0; private revert = 0; private anchor: number; private heat = 1; private regimeEnd = 0;
  private spare: number | null = null;
  constructor(private spec: Spec) { this.s = spec.seed; this.x = Math.log(spec.start); this.anchor = this.x; }

  private rnd(): number {
    this.s = (this.s + 0x6d2b79f5) | 0;
    let x = Math.imul(this.s ^ (this.s >>> 15), 1 | this.s);
    x = (x + Math.imul(x ^ (x >>> 7), 61 | x)) ^ x;
    return ((x ^ (x >>> 14)) >>> 0) / 4294967296;
  }
  private gauss(): number {
    if (this.spare !== null) { const g = this.spare; this.spare = null; return g; }
    const r = Math.sqrt(-2 * Math.log(1 - this.rnd())), a = 2 * Math.PI * this.rnd();
    this.spare = r * Math.sin(a);
    return r * Math.cos(a);
  }
  private extend(until: number): void {
    const per = this.spec.dailyVol / Math.sqrt(1440), home = Math.log(this.spec.start);
    for (; this.next < until; this.next += MIN) {
      const t = this.next, dow = new Date(t).getUTCDay(), hr = new Date(t).getUTCHours();
      if (!this.spec.weekends && (dow === 6 || (dow === 0 && hr < 22) || (dow === 5 && hr >= 21))) continue;
      if (t >= this.regimeEnd) {
        const k = this.rnd();
        this.regimeEnd = t + (4 + this.rnd() * 30) * 3_600_000;
        this.anchor = this.x;
        this.drift = k < 0.36 ? 1 : k < 0.68 ? -1 : 0;
        this.drift *= this.spec.dailyVol * (0.25 + this.rnd() * 0.45) / 1440;
        this.revert = this.drift === 0 ? 0.004 : 0;
      }
      const ses = inSession("newyork", t) ? 1.35 : inSession("london", t) ? 1.2 : inSession("asia", t) ? 0.75 : 0.55;
      this.heat += 0.02 * (1 - this.heat) + 0.035 * this.gauss() * Math.sqrt(this.heat);
      this.heat = Math.min(3, Math.max(0.35, this.heat));
      const vol = per * ses * this.heat;
      const o = this.x;
      const c = o + this.drift + this.revert * (this.anchor - o) - 0.000004 * (o - home) + vol * this.gauss();
      const wick = () => Math.abs(this.gauss()) * vol * 0.55;
      this.x = c;
      this.t.push(t); this.o.push(Math.exp(o)); this.c.push(Math.exp(c));
      this.h.push(Math.exp(Math.max(o, c) + wick())); this.l.push(Math.exp(Math.min(o, c) - wick()));
      this.v.push(Math.round(100 * ses * this.heat * (0.6 + this.rnd() * 0.8)));
    }
  }
  /** Bars opening in [from, to). A minute still in progress at `to` contributes only the part already traded. */
  bars(tf: Timeframe, from: number, to: number): Bar[] {
    this.extend(Math.ceil(to / MIN) * MIN);
    const ms = tfToMs(tf), out: Bar[] = [], start = Math.floor(from / ms) * ms;
    let lo = 0, hi = this.t.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.t[m] < start) lo = m + 1; else hi = m; }
    for (let i = lo; i < this.t.length && this.t[i] < to; i++) {
      const f = Math.min(1, (to - this.t[i]) / MIN);
      const o = this.o[i];
      let h = this.h[i], l = this.l[i], c = this.c[i];
      if (f < 1) {
        // Walk open -> low -> high -> close through the minute.
        const path = [o, l, h, c], k = f * 3, j = Math.min(2, Math.floor(k));
        c = path[j] + (path[j + 1] - path[j]) * (k - j);
        h = Math.max(...path.slice(0, j + 1), c); l = Math.min(...path.slice(0, j + 1), c);
      }
      const b = Math.floor(this.t[i] / ms) * ms, last = out.at(-1);
      if (last?.t === b) { last.h = Math.max(last.h, h); last.l = Math.min(last.l, l); last.c = c; last.v += this.v[i] * f; }
      else out.push({ t: b, o, h, l, c, v: this.v[i] * f });
    }
    return out;
  }
}

/**
 * Draws trades on the chart: risk zone, reward zone, stop path, entry, exit and R labels.
 * Everything is clipped to the replay cursor, so nothing on screen gives away what happens next.
 */
import type { BarSeries, Side } from "@tp/core";
import type { IChartApi, IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesApi, ISeriesPrimitive, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";

/** The subset of a trade the overlay needs. unit is the share of the full size in the first entry. exitIdx is Infinity while a live position is open. */
export interface OverlayTrade {
  id: number; side: Side; entryIdx: number; exitIdx: number; entry: number; exit: number; initialStop: number; target: number | null; risk: number;
  r: number; /** Still open for real: r is already the running result. */ live?: boolean; unit?: number; mfePrice: number; mfeIdx: number; stopPath: { idx: number; stop: number }[]; fills?: { idx: number; kind: "take" | "add"; price: number; part: number }[];
}
/** Open result in R at a price, given the parts taken off and added up to a bar. */
export function openResult(t: OverlayTrade, price: number, upTo: number): number {
  const d = t.side === "long" ? 1 : -1;
  let size = 1, avg = t.entry, banked = 0;
  for (const f of t.fills ?? []) { if (f.idx > upTo) break; if (f.kind === "take") { banked += f.part * (f.price - avg) * d; size -= f.part; } else { avg = (avg * size + f.price * f.part) / (size + f.part); size += f.part; } }
  return ((banked + size * (price - avg) * d) / t.risk) * (t.unit ?? 1);
}
const UP = "47,191,148", DOWN = "241,104,107", INK = "232,236,241";
type Draw = Parameters<IPrimitivePaneRenderer["draw"]>[0];

export class TradeOverlay implements ISeriesPrimitive<Time> {
  private chart: IChartApi | null = null;
  private api: ISeriesApi<"Candlestick"> | null = null;
  private update: () => void = () => {};
  trades: OverlayTrade[] = [];
  bars: BarSeries | null = null;
  cursor = 0;
  /** Index of the bar the chart currently shows at logical 0. */
  base = 0;
  selected: number | null = null;
  private views: IPrimitivePaneView[] = [
    { zOrder: () => "bottom", renderer: () => ({ draw: (t: Draw) => this.draw(t, "zones") }) },
    { zOrder: () => "top", renderer: () => ({ draw: (t: Draw) => this.draw(t, "marks") }) },
  ];
  attached(p: SeriesAttachedParameter<Time>) { this.chart = p.chart as IChartApi; this.api = p.series as ISeriesApi<"Candlestick">; this.update = p.requestUpdate; }
  detached() { this.chart = null; this.api = null; }
  paneViews() { return this.views; }
  refresh() { this.update(); }

  /** Best price reached between entry and the cursor. */
  private best(t: OverlayTrade, end: number): { price: number; idx: number } {
    if (end >= t.exitIdx || !this.bars) return { price: t.mfePrice, idx: t.mfeIdx };
    const long = t.side === "long", a = long ? this.bars.h : this.bars.l;
    let price = t.entry, idx = t.entryIdx;
    for (let i = t.entryIdx; i <= end; i++) if (long ? a[i] > price : a[i] < price) { price = a[i]; idx = i; }
    return { price, idx };
  }
  private visible(from: number, to: number): OverlayTrade[] {
    // Trades are sorted and never overlap, so a binary search finds the first one on screen.
    let lo = 0, hi = this.trades.length;
    while (lo < hi) { const m = (lo + hi) >> 1; if (this.trades[m].exitIdx < from) lo = m + 1; else hi = m; }
    const out: OverlayTrade[] = [];
    for (let i = lo; i < this.trades.length && this.trades[i].entryIdx <= to; i++) out.push(this.trades[i]);
    return out;
  }
  /** Keeps the stop and target of the active trade inside the price scale. */
  autoscaleInfo(start: Logical, end: Logical) {
    const v = this.visible(start + this.base, Math.min(this.cursor, end + this.base)).slice(-3);
    if (!v.length) return null;
    const p = v.flatMap((t) => [t.initialStop, ...(t.target !== null ? [t.target] : [])]);
    return { priceRange: { minValue: Math.min(...p), maxValue: Math.max(...p) } };
  }

  private draw(target: Draw, layer: "zones" | "marks") {
    const { chart, api } = this;
    if (!chart || !api) return;
    target.useMediaCoordinateSpace(({ context: c, mediaSize }) => {
      const ts = chart.timeScale(), range = ts.getVisibleLogicalRange();
      if (!range) return;
      const list = this.visible(range.from + this.base, Math.min(this.cursor, range.to + this.base));
      const gap = ts.options().barSpacing, X = (i: number) => ts.logicalToCoordinate((i - this.base) as Logical) ?? 0, Y = (p: number) => api.priceToCoordinate(p) ?? -9999;
      c.save();
      c.font = '600 11.5px "Archivo Variable", sans-serif'; c.textBaseline = "middle";
      const labels: { x: number; y: number; w: number; s: string; col: string; rank: number }[] = [];
      for (const t of list) {
        const d = t.side === "long" ? 1 : -1, end = Math.min(this.cursor, t.exitIdx), done = this.cursor >= t.exitIdx, on = this.selected === t.id;
        const x0 = X(t.entryIdx) - gap / 2, x1 = Math.max(x0 + 3, X(end) + gap / 2), ye = Y(t.entry), ys = Y(t.initialStop);
        const best = this.best(t, end), ym = Y(best.price), mfeR = ((best.price - t.entry) * d) / t.risk;
        if (layer === "zones") {
          c.fillStyle = `rgba(${DOWN},${on ? 0.2 : 0.13})`; c.fillRect(x0, Math.min(ye, ys), x1 - x0, Math.abs(ys - ye));
          const yt = t.target !== null ? Y(t.target) : ym;
          c.fillStyle = `rgba(${UP},${on ? 0.19 : 0.12})`; c.fillRect(x0, Math.min(ye, yt), x1 - x0, Math.abs(yt - ye));
          continue;
        }
        const line = (y: number, col: string, dash: number[] = [], w = 1, a = x0, b = x1) => { c.strokeStyle = col; c.lineWidth = w; c.setLineDash(dash); c.beginPath(); c.moveTo(a, y); c.lineTo(b, y); c.stroke(); };
        line(ye, `rgba(${INK},.75)`);
        if (t.target !== null) line(Y(t.target), `rgb(${UP})`, [], 1.5);
        // Stop path: a staircase, one step per move.
        c.strokeStyle = `rgb(${DOWN})`; c.lineWidth = 1.5; c.setLineDash([]); c.beginPath();
        const path = t.stopPath.filter((s) => s.idx <= end);
        path.forEach((s, i) => { const a = i ? X(s.idx) - gap / 2 : x0, b = i + 1 < path.length ? X(path[i + 1].idx) - gap / 2 : x1; if (i) c.lineTo(a, Y(s.stop)); else c.moveTo(a, Y(s.stop)); c.lineTo(b, Y(s.stop)); });
        c.stroke();

        const wide = x1 - x0;
        // Without a target, the excursion is the story: mark the peak and each whole R on the way there.
        if (t.target === null && mfeR > 0.05) {
          line(ym, `rgb(${UP})`, [4, 3], 1);
          if (wide > 26) for (let k = 1; k <= Math.min(20, mfeR); k++) line(Y(t.entry + d * k * t.risk), `rgba(${UP},.55)`, [], 1, x0, x0 + (k % 5 ? 6 : 10));
        }
        if (mfeR > 0.05 && (on || t.target === null) && wide > 60) this.text(c, `${t.fills?.length ? "price" : "peak"} +${mfeR.toFixed(1)}R`, Math.min(X(best.idx) + 5, x1 - 58), ym - d * 9, `rgb(${UP})`);

        // Entry arrow sits outside the zone, pointing the way the trade went.
        const s = Math.min(6, Math.max(3.5, gap * 0.7)), ax = X(t.entryIdx), bars = this.bars;
        const ay = (bars && t.entryIdx < bars.length ? Y(d > 0 ? bars.l[t.entryIdx] : bars.h[t.entryIdx]) : ye) + d * 5;
        c.fillStyle = t.side === "long" ? `rgb(${UP})` : `rgb(${DOWN})`; c.beginPath(); c.moveTo(ax, ay); c.lineTo(ax - s, ay + d * s * 1.7); c.lineTo(ax + s, ay + d * s * 1.7); c.fill();

        // Parts taken off or added: a tick across the trade with its share.
        for (const f of t.fills ?? []) {
          if (f.idx > end) break;
          const fx = X(f.idx), fy = Y(f.price), col = `rgb(${f.kind === "take" ? UP : INK})`;
          line(fy, col, [2, 2], 1, Math.min(fx, x1 - 3), x1);
          c.fillStyle = "#10151c"; c.strokeStyle = col; c.lineWidth = 1.5; c.setLineDash([]); c.beginPath(); c.rect(fx - 3, fy - 3, 6, 6); c.fill(); c.stroke();
          if (wide > 60 || on) this.text(c, `${f.kind === "take" ? "\u2212" : "+"}${Math.round(f.part * 100)}%`, fx + 6, fy + d * 9, col);
        }
        // R label. The open trade shows its running result at the cursor.
        const r = done || t.live ? t.r : this.bars ? openResult(t, this.bars.c[end], end) : 0;
        const exitY = Y(done ? t.exit : this.bars?.c[end] ?? t.entry);
        if (done) { c.fillStyle = "#10151c"; c.strokeStyle = `rgb(${r >= 0 ? UP : DOWN})`; c.lineWidth = 2; c.setLineDash([]); c.beginPath(); c.arc(X(end), exitY, 3.5, 0, 7); c.fill(); c.stroke(); }
        const label = `${r >= 0 ? "+" : "\u2212"}${Math.abs(r).toFixed(2)}R`, lw = c.measureText(label).width + 10;
        const lx = Math.min(x1 + 5, mediaSize.width - lw - 2);
        labels.push({ x: lx, y: exitY, w: lw, s: label, col: r >= 0 ? UP : DOWN, rank: on ? 2 : done ? 0 : 1 });
      }
      // When labels would collide, the selected trade wins, then the open one, then the newest.
      const placed: typeof labels = [];
      for (const l of labels.reverse().sort((a, b) => b.rank - a.rank)) {
        if (placed.some((p) => l.x < p.x + p.w + 3 && p.x < l.x + l.w + 3 && Math.abs(l.y - p.y) < 20)) continue;
        placed.push(l);
        c.fillStyle = `rgb(${l.col})`; c.beginPath(); c.roundRect(l.x, l.y - 9, l.w, 18, 2); c.fill();
        c.fillStyle = "#10151c"; c.fillText(l.s, l.x + 5, l.y + 0.5);
      }
      c.restore();
    });
  }
  private text(c: CanvasRenderingContext2D, s: string, x: number, y: number, col: string) {
    c.lineWidth = 3; c.strokeStyle = "rgba(16,21,28,.85)"; c.setLineDash([]); c.strokeText(s, x, y); c.fillStyle = col; c.fillText(s, x, y);
  }
}

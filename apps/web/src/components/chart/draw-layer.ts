/** Lets the user place and drag long/short boxes on a PriceChart, with mouse or finger. */
import { barAt, drawnOutcome, type BarSeries, type DrawnTrade } from "@tp/core";
import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, Logical, SeriesAttachedParameter, Time } from "lightweight-charts";
import type { PriceChart } from "./price-chart";

type Draw = Parameters<IPrimitivePaneRenderer["draw"]>[0];
type Handle = "entry" | "stop" | "target";
const UP = "47,191,148", DOWN = "241,104,107", INK = "232,236,241";

export class DrawLayer implements ISeriesPrimitive<Time> {
  private refresh: () => void = () => {};
  private items: { d: DrawnTrade; i: number; end: number; r: number | null }[] = [];
  private bars: BarSeries | null = null;
  selected: string | null = null;
  /** While a new trade is being placed, taps belong to the placement, even on top of an existing box. */
  placing = false;
  private drag: { id: string; part: Handle } | null = null;
  private views: IPrimitivePaneView[] = [{ zOrder: () => "top", renderer: () => ({ draw: (t: Draw) => this.draw(t) }) }];
  constructor(private pc: PriceChart, private host: HTMLElement, private on: { select(id: string | null): void; change(d: DrawnTrade): void }) {
    pc.attach(this);
    // Capture phase: a drag that starts on a handle must not also pan the chart.
    host.addEventListener("pointerdown", this.down, true); window.addEventListener("pointermove", this.move); window.addEventListener("pointerup", this.up); window.addEventListener("pointercancel", this.up);
  }
  /** Where the selected trade's stop handle is, for the browser tests. */
  stopHandle() { const it = this.items.find((x) => x.d.id === this.selected); return it ? { x: Math.max(this.pc.xOf(it.i) + 40, this.pc.xOf(it.end)) - 10, y: this.pc.yOf(it.d.stop) } : null; }
  destroy() { this.host.removeEventListener("pointerdown", this.down, true); window.removeEventListener("pointermove", this.move); window.removeEventListener("pointerup", this.up); window.removeEventListener("pointercancel", this.up); }
  attached(p: SeriesAttachedParameter<Time>) { this.refresh = p.requestUpdate; }
  paneViews() { return this.views; }
  autoscaleInfo(a: Logical, b: Logical) {
    const v = this.items.filter((x) => x.end >= a + this.pc.overlay.base && x.i <= b + this.pc.overlay.base);
    if (!v.length || this.drag) return null;
    const p = v.flatMap(({ d }) => [d.stop, d.entry, d.target ?? d.entry]);
    return { priceRange: { minValue: Math.min(...p), maxValue: Math.max(...p) } };
  }
  set(bars: BarSeries, drawings: DrawnTrade[], selected: string | null) {
    this.bars = bars; this.selected = selected;
    this.items = drawings.map((d) => ({ d, i: barAt(bars, d.t), ...this.span(d) })).filter((x) => x.i >= 0);
    this.refresh();
  }
  private span(d: DrawnTrade) { const o = drawnOutcome(this.bars!, d), i = barAt(this.bars!, d.t); return { end: Math.max(i + 8, Math.min(o.exitIdx, i + 80)), r: o.r }; }
  private hit(x: number, y: number, slack: number): { id: string; part: Handle | null } | null {
    const { pc } = this, order = [...this.items].sort((a, b) => Number(b.d.id === this.selected) - Number(a.d.id === this.selected));
    for (const { d, i, end } of order) {
      const x0 = pc.xOf(i), x1 = Math.max(x0 + 40, pc.xOf(end)), ys = pc.yOf(d.stop), ye = pc.yOf(d.entry), yt = d.target === null ? null : pc.yOf(d.target);
      if (x < x0 - slack || x > x1 + slack) continue;
      if (d.id === this.selected) for (const [part, py] of [["target", yt], ["stop", ys], ["entry", ye]] as const) if (py !== null && Math.abs(y - py) <= slack) return { id: d.id, part };
      const lo = Math.min(ys, ye, yt ?? ye), hi = Math.max(ys, ye, yt ?? ye);
      if (y >= lo - 4 && y <= hi + 4) return { id: d.id, part: null };
    }
    return null;
  }
  private at(e: PointerEvent) { const r = this.host.getBoundingClientRect(); return [e.clientX - r.left, e.clientY - r.top] as const; }
  private down = (e: PointerEvent) => {
    if (this.placing) return;
    const [x, y] = this.at(e), h = this.hit(x, y, e.pointerType === "mouse" ? 7 : 18);
    if (!h) return;
    e.stopPropagation(); e.preventDefault();
    if (h.part) { this.drag = { id: h.id, part: h.part }; this.pc.freeze(true); } else this.on.select(h.id);
  };
  private move = (e: PointerEvent) => {
    if (!this.drag) return;
    const it = this.items.find((x) => x.d.id === this.drag!.id), p = this.pc.priceAt(this.at(e)[1]);
    if (!it || p === null) return;
    const dir = it.d.side === "long" ? 1 : -1, gap = it.d.entry * 1e-5, d = { ...it.d };
    if (this.drag.part === "stop") d.stop = dir * (d.entry - p) > gap ? p : d.entry - dir * gap;
    else if (this.drag.part === "target") d.target = dir * (p - d.entry) > gap ? p : d.entry + dir * gap;
    // Moving the entry stays between stop and target.
    else { const lo = Math.min(d.stop, d.target ?? Infinity) + gap, hi = Math.max(d.stop, d.target ?? -Infinity) - gap; d.entry = d.target === null ? (dir > 0 ? Math.max(lo, p) : Math.min(hi, p)) : Math.min(hi, Math.max(lo, p)); }
    it.d = d; Object.assign(it, this.span(d)); this.refresh();
  };
  private up = () => { if (!this.drag) return; const it = this.items.find((x) => x.d.id === this.drag!.id); this.drag = null; this.pc.freeze(false); if (it) this.on.change(it.d); };

  private draw(target: Draw) {
    target.useMediaCoordinateSpace(({ context: c, mediaSize }) => {
      const { pc } = this;
      c.save(); c.font = '600 12px "Archivo Variable", sans-serif'; c.textBaseline = "middle";
      for (const { d, i, end, r } of this.items) {
        const on = d.id === this.selected, x0 = pc.xOf(i), x1 = Math.max(x0 + 40, pc.xOf(end)), ye = pc.yOf(d.entry), ys = pc.yOf(d.stop), yt = d.target === null ? null : pc.yOf(d.target);
        if (x1 < 0 || x0 > mediaSize.width) continue;
        c.fillStyle = `rgba(${DOWN},${on ? 0.28 : 0.16})`; c.fillRect(x0, Math.min(ye, ys), x1 - x0, Math.abs(ys - ye));
        if (yt !== null) { c.fillStyle = `rgba(${UP},${on ? 0.26 : 0.15})`; c.fillRect(x0, Math.min(ye, yt), x1 - x0, Math.abs(yt - ye)); }
        const line = (y: number, col: string) => { c.strokeStyle = col; c.lineWidth = on ? 2 : 1; c.beginPath(); c.moveTo(x0, y); c.lineTo(x1, y); c.stroke(); };
        line(ye, `rgb(${INK})`); line(ys, `rgb(${DOWN})`); if (yt !== null) line(yt, `rgb(${UP})`);
        const label = (s: string, x: number, y: number, bg: string) => { const w = c.measureText(s).width + 10; c.fillStyle = bg; c.beginPath(); c.roundRect(x, y - 9, w, 18, 2); c.fill(); c.fillStyle = "#10151c"; c.fillText(s, x + 5, y + 0.5); };
        label(`${d.side === "long" ? "Long" : "Short"}${d.target === null ? "" : ` 1 : ${(Math.abs(d.target - d.entry) / Math.abs(d.entry - d.stop)).toFixed(1)}`}`, on ? x0 : x0 + 3, on ? Math.min(ye, ys, yt ?? ye) - 13 : ye, `rgb(${INK})`);
        if (r !== null && !on) label(`${r >= 0 ? "+" : "\u2212"}${Math.abs(r).toFixed(1)}R`, x1 + 4, r > 0 && yt !== null ? yt : ys, `rgb(${r > 0 ? UP : DOWN})`);
        if (on) for (const [y, col] of [[ye, INK], [ys, DOWN], ...(yt !== null ? [[yt, UP] as const] : [])] as const) { c.fillStyle = `rgb(${col})`; c.strokeStyle = "#10151c"; c.lineWidth = 2; c.beginPath(); c.arc(x1 - 10, y, 7, 0, 7); c.fill(); c.stroke(); }
      }
      c.restore();
    });
  }
}

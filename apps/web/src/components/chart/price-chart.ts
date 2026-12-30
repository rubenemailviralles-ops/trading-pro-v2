/**
 * Imperative chart controller. React never re-renders during playback; the replay loop calls setCursor directly.
 * Only a window of bars behind the cursor is loaded, so years of 5-minute data stay smooth.
 */
import type { BarSeries } from "@tp/core";
import {
  CandlestickSeries, ColorType, CrosshairMode, HistogramSeries, LineSeries, LineStyle, LineType, createChart, type CandlestickData, type HistogramData, type IChartApi, type IPriceLine, type ISeriesApi, type ISeriesPrimitive, type LineData, type Logical, type Time, type UTCTimestamp, type WhitespaceData,
} from "lightweight-charts";
import type { PlotData } from "@/lib/backtest.worker";
import { decimals, fmtTime } from "@/lib/format";
import { TradeOverlay, type OverlayTrade } from "./trade-overlay";

/** Three hues that pass colour-blind separation on this surface. Further lines repeat them dashed rather than adding hues that would not. */
export const LINE_COLORS = ["#5b9bf3", "#c98a2b", "#a97be0"];
const WINDOW = 12_000;
/** During fast playback only what fits on screen matters, and reloading this much is far cheaper than hundreds of single updates. */
const FAST_WINDOW = 1_000;
type LineRow = LineData<UTCTimestamp> | WhitespaceData<UTCTimestamp>;
type HistRow = HistogramData<UTCTimestamp> | WhitespaceData<UTCTimestamp>;

/** Levels that jump from one price to the next, instead of gliding there. */
const STEPS = /^(?:swing_|range_|prev_day|day_open|pivot|fractal_|zigzag_|year_|dc_|auto_fib|[a-z_]*_since|(?:high|low) on)/;

export class PriceChart {
  readonly chart: IChartApi;
  readonly overlay = new TradeOverlay();
  private candles: ISeriesApi<"Candlestick">;
  private lines: { s: ISeriesApi<"Line"> | ISeriesApi<"Histogram">; rows: (LineRow | HistRow)[] }[] = [];
  private rows: CandlestickData<UTCTimestamp>[] = [];
  private bars: BarSeries | null = null;
  private to = -1;
  cursor = -1;
  legend: { label: string; color: string; dashed: boolean; pane: string | null; values: Float64Array }[] = [];
  onHover: (idx: number | null) => void = () => {};

  constructor(el: HTMLElement, private tz: string, private opts: { pageScroll?: boolean; /** Green and red candles with volume, as most people know them from TradingView. */ classic?: boolean } = {}) {
    this.chart = createChart(el, {
      autoSize: true,
      // On pages that scroll, a vertical swipe belongs to the page.
      handleScroll: { vertTouchDrag: !opts.pageScroll },
      layout: { background: { type: ColorType.Solid, color: "#10151c" }, textColor: "#a9b3c1", fontFamily: '"Archivo Variable", sans-serif', fontSize: 11.5, panes: { separatorColor: "#29313d", separatorHoverColor: "#3a4453" }, attributionLogo: true },
      grid: { vertLines: { color: "#1a212a" }, horzLines: { color: "#1a212a" } },
      crosshair: { mode: CrosshairMode.Normal, vertLine: { color: "#8491a3", labelBackgroundColor: "#262e3a" }, horzLine: { color: "#8491a3", labelBackgroundColor: "#262e3a" } },
      rightPriceScale: { borderColor: "#29313d", scaleMargins: { top: 0.08, bottom: 0.08 } },
      timeScale: { borderColor: "#29313d", timeVisible: true, secondsVisible: false, rightOffset: 12, minBarSpacing: 0.4, barSpacing: 8, tickMarkFormatter: (t: UTCTimestamp, type: number) => { const s = fmtTime(t * 1000, this.tz, type >= 3 ? "time" : "date"); return type >= 3 ? s : s.replace(/ \d{4}$/, ""); } },
      localization: { timeFormatter: (t: UTCTimestamp) => fmtTime(t * 1000, this.tz) },
    });
    this.candles = this.chart.addSeries(CandlestickSeries, { upColor: "#9fb0c4", downColor: "#4a576a", borderUpColor: "#9fb0c4", borderDownColor: "#6b7a90", wickUpColor: "#9fb0c4", wickDownColor: "#6b7a90", priceLineColor: "#8491a3", priceLineStyle: LineStyle.Dotted });
    if (opts.classic) this.candles.applyOptions({ upColor: "#26a69a", downColor: "#ef5350", borderUpColor: "#26a69a", borderDownColor: "#ef5350", wickUpColor: "#26a69a", wickDownColor: "#ef5350", priceLineColor: "#6ba5f7" });
    this.candles.attachPrimitive(this.overlay);
    this.chart.subscribeCrosshairMove((p) => this.onHover(p.logical === undefined || !p.point ? null : Math.min(this.cursor, Math.max(this.overlay.base, Math.round(p.logical) + this.overlay.base))));
  }
  setTimezone(tz: string) { this.tz = tz; this.chart.applyOptions({}); }

  load(bars: BarSeries, plots: PlotData[], trades: OverlayTrade[], cursor = bars.length - 1, keepView = false) {
    const view = keepView ? this.chart.timeScale().getVisibleLogicalRange() : null, atEdge = this.chart.timeScale().scrollPosition() > -2;
    this.bars = bars;
    const n = bars.length, time = (i: number) => (bars.t[i] / 1000) as UTCTimestamp;
    this.rows = new Array(n);
    for (let i = 0; i < n; i++) this.rows[i] = { time: time(i), open: bars.o[i], high: bars.h[i], low: bars.l[i], close: bars.c[i] };
    const dp = decimals(bars.c[n - 1] ?? 1);
    this.candles.applyOptions({ priceFormat: { type: "price", precision: dp, minMove: 10 ** -dp } });

    for (const l of this.lines) this.chart.removeSeries(l.s);
    const panes: string[] = [], used = new Map<string, number>();
    this.legend = [];
    this.lines = plots.map((p) => {
      if (p.pane && !panes.includes(p.pane)) panes.push(p.pane);
      const pane = p.pane ? panes.indexOf(p.pane) + 1 : 0, k = used.get(p.pane ?? "") ?? 0, color = LINE_COLORS[k % LINE_COLORS.length];
      used.set(p.pane ?? "", k + 1);
      const dashed = k >= LINE_COLORS.length;
      this.legend.push({ label: p.label, color, dashed, pane: p.pane, values: p.values });
      const hist = p.style === "histogram";
      const s = hist ? this.chart.addSeries(HistogramSeries, { color: "#5a6a80", priceLineVisible: false, lastValueVisible: false }, pane)
        : this.chart.addSeries(LineSeries, { color, lineWidth: 2, lineStyle: dashed ? LineStyle.Dashed : LineStyle.Solid, ...(STEPS.test(p.id) && { lineType: LineType.WithSteps }), priceLineVisible: false, lastValueVisible: !!p.pane, crosshairMarkerVisible: false, priceFormat: p.pane ? { type: "price", precision: 2, minMove: 0.01 } : { type: "price", precision: dp, minMove: 10 ** -dp } }, pane);
      if (k === 0) for (const v of p.levels) s.createPriceLine({ price: v, color: "#3a4453", lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: false, title: "" });
      const rows = new Array<LineRow>(n);
      for (let i = 0; i < n; i++) rows[i] = Number.isFinite(p.values[i]) ? { time: time(i), value: p.values[i] } : { time: time(i) };
      return { s, rows };
    });
    if (this.opts.classic && bars.v.some((v) => v > 0)) {
      const s = this.chart.addSeries(HistogramSeries, { priceScaleId: "volume", priceFormat: { type: "volume" }, priceLineVisible: false, lastValueVisible: false });
      this.chart.priceScale("volume").applyOptions({ scaleMargins: { top: 0.84, bottom: 0 } });
      this.lines.push({ s, rows: Array.from({ length: n }, (_, i) => ({ time: time(i), value: bars.v[i], color: bars.c[i] >= bars.o[i] ? "rgba(38,166,154,.32)" : "rgba(239,83,80,.32)" })) });
    }
    this.chart.panes().forEach((p, i) => p.setStretchFactor(i === 0 ? 4 : 1));
    Object.assign(this.overlay, { bars, trades });
    this.cursor = -1; this.to = -1;
    this.setCursor(cursor, true);
    if (view && !atEdge) this.chart.timeScale().setVisibleLogicalRange(view);
  }

  /** Shows bars up to and including i. Small steps append or remove bars; jumps reload the window. */
  setCursor(i: number, follow = false, fast = false) {
    if (!this.bars) return;
    i = Math.max(0, Math.min(this.rows.length - 1, i));
    const step = i - this.to, inWindow = i - this.overlay.base < WINDOW * 1.5 && i > this.overlay.base + 200;
    this.cursor = i; this.overlay.cursor = i;
    if (this.to >= 0 && step > 0 && step <= (fast ? 12 : 300) && inWindow) {
      for (let k = this.to + 1; k <= i; k++) { this.candles.update(this.rows[k]); for (const l of this.lines) (l.s as ISeriesApi<"Line">).update(l.rows[k] as LineRow); }
    } else if (this.to >= 0 && step < 0 && step >= -50 && inWindow) {
      this.candles.pop(-step); for (const l of this.lines) l.s.pop(-step);
    } else if (step !== 0) {
      const base = Math.max(0, i - (fast ? FAST_WINDOW : WINDOW));
      this.overlay.base = base;
      this.candles.setData(this.rows.slice(base, i + 1));
      for (const l of this.lines) (l.s as ISeriesApi<"Line">).setData(l.rows.slice(base, i + 1) as LineRow[]);
    }
    this.to = i;
    if (follow) this.chart.timeScale().scrollToPosition(12, false);
    this.overlay.refresh();
  }
  /** After fast playback, brings back the full history to scroll through without moving the view. */
  settle() {
    const i = this.cursor, old = this.overlay.base, want = Math.max(0, i - WINDOW), v = this.chart.timeScale().getVisibleLogicalRange();
    if (i < 0 || old <= want) return;
    this.to = -1;
    this.setCursor(i);
    if (v) this.chart.timeScale().setVisibleLogicalRange({ from: v.from + old - want, to: v.to + old - want });
  }
  /** Frames one trade with context on both sides. */
  frame(entryIdx: number, exitIdx: number) {
    // Only so many bars fit. A trade that lasted longer is shown from its entry, or the view would end up past the candles.
    const len = exitIdx - entryIdx, b = this.overlay.base, most = Math.max(60, this.chart.timeScale().width() / 1.2), pad = Math.min(Math.max(30, len * 0.6), most * 0.25), from = entryIdx - b - pad;
    this.chart.timeScale().setVisibleLogicalRange({ from, to: Math.min(from + most, exitIdx - b + Math.max(14, pad * 0.5)) });
  }
  private marks: IPriceLine[] = [];
  /** Entry, stop and target of one trade on the price axis. */
  mark(t: { entry: number; initialStop: number; target: number | null } | null) {
    for (const m of this.marks) this.candles.removePriceLine(m);
    const add = (price: number, color: string, title: string) => this.candles.createPriceLine({ price, color, title, lineWidth: 1, lineStyle: LineStyle.Dashed, axisLabelVisible: true });
    this.marks = t ? [add(t.entry, "#6ba5f7", "Entry"), add(t.initialStop, "#ef5350", "Stop"), ...(t.target === null ? [] : [add(t.target, "#26a69a", "Target")])] : [];
  }
  zoom(by: number) {
    const v = this.chart.timeScale().getVisibleLogicalRange(); if (!v) return;
    const mid = (v.from + v.to) / 2, half = Math.max(5, ((v.to - v.from) / 2) * by); this.chart.timeScale().setVisibleLogicalRange({ from: mid - half, to: mid + half });
  }
  /** Back to the newest bars with the price scale fitted, like a double tap on both axes. */
  reset() { this.chart.priceScale("right").applyOptions({ autoScale: true }); this.chart.timeScale().resetTimeScale(); this.chart.timeScale().scrollToRealTime(); }
  pageScroll(on: boolean) { this.chart.applyOptions({ handleScroll: { vertTouchDrag: !on } }); }
  attach(p: ISeriesPrimitive<Time>) { this.candles.attachPrimitive(p); }
  xOf(i: number): number { return this.chart.timeScale().logicalToCoordinate((i - this.overlay.base) as Logical) ?? -9999; }
  yOf(price: number): number { return this.candles.priceToCoordinate(price) ?? -9999; }
  priceAt(y: number): number | null { return this.candles.coordinateToPrice(y); }
  barAtX(x: number): number { const l = this.chart.timeScale().coordinateToLogical(x); return l === null ? -1 : Math.round(l) + this.overlay.base; }
  /** Holds the view still while something on it is being dragged. */
  freeze(on: boolean) { this.chart.applyOptions({ handleScroll: !on, handleScale: !on }); }
  select(id: number | null) { this.overlay.selected = id; this.overlay.refresh(); }
  destroy() { this.chart.remove(); }
}

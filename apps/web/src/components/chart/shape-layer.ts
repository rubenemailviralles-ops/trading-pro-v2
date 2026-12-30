/**
 * Drawing tools on a PriceChart: placing, dragging and painting, with mouse or finger. Lines are painted from the same
 * numbers that go into the rules (rawLines in the core package), so what you see is what is traded.
 */
import { FIB, GANN, TOOLS, fork, rawLines, volumeProfile, type BarSeries, type Pt, type Raw, type Shape, type ToolId } from "@tp/core";
import type { IPrimitivePaneRenderer, IPrimitivePaneView, ISeriesPrimitive, SeriesAttachedParameter, Time } from "lightweight-charts";
import { decimals } from "@/lib/format";
import type { PriceChart } from "./price-chart";

type Draw = Parameters<IPrimitivePaneRenderer["draw"]>[0];
interface XY { x: number; y: number }
export const SHAPE_COLORS = ["#6ba5f7", "#e6ac3f", "#2fbf94", "#f1686b", "#b58cf0", "#e8ecf1"];
export interface Band { top: Float64Array; bottom: Float64Array; /** zone: colour never changes. trend: green while the first line is on top. */ kind: "bull" | "bear" | "trend" | "plain" }
const RATIO_COLORS = ["#8491a3", "#f1686b", "#e6ac3f", "#2fbf94", "#6ba5f7", "#b58cf0", "#8491a3", "#6ba5f7", "#f1686b"];

export class ShapeLayer implements ISeriesPrimitive<Time> {
  private refresh: () => void = () => {};
  private bars: BarSeries | null = null; private ms = 60_000;
  private shapes: Shape[] = []; private used = new Set<string>(); bands: Band[] = [];
  selected: string | null = null;
  tool: ToolId | null = null; magnet = true; editable = false;
  private draft: Pt[] = []; private ghost: Pt | null = null;
  private drag: { id: string; part: number; from: Pt; was: Pt[]; moved: boolean } | null = null;
  private press: { x: number; y: number } | null = null; private stroke = false;
  /** Segments painted last time, for finding what was tapped. */
  private hits: { id: string; s: number[][]; areas: XY[][] }[] = [];
  private views: IPrimitivePaneView[] = [
    { zOrder: () => "bottom", renderer: () => ({ draw: (t: Draw) => this.paintBands(t) }) }, { zOrder: () => "top", renderer: () => ({ draw: (t: Draw) => this.paint(t) }) },
  ];
  constructor(private pc: PriceChart, private host: HTMLElement, private on: { select(id: string | null): void; add(tool: ToolId, pts: Pt[]): void; move(id: string, pts: Pt[]): void; draft(n: number): void }) {
    pc.attach(this);
    // Capture phase: a drag that starts on a drawing must not also scroll the chart.
    host.addEventListener("pointerdown", this.down, true); window.addEventListener("pointermove", this.move); window.addEventListener("pointerup", this.up, true); window.addEventListener("pointercancel", this.cancel); host.addEventListener("touchmove", this.hold, { passive: false });
  }
  destroy() { const h = this.host; h.removeEventListener("pointerdown", this.down, true); window.removeEventListener("pointermove", this.move); window.removeEventListener("pointerup", this.up, true); window.removeEventListener("pointercancel", this.cancel); h.removeEventListener("touchmove", this.hold); }
  attached(p: SeriesAttachedParameter<Time>) { this.refresh = p.requestUpdate; }
  paneViews() { return this.views; }
  set(bars: BarSeries, ms: number, shapes: Shape[], selected: string | null, used: Set<string>, bands: Band[]) { this.bars = bars; this.ms = ms; if (!this.drag) this.shapes = shapes; this.selected = selected; this.used = used; this.bands = bands; this.refresh(); }
  use(tool: ToolId | null) { this.tool = tool; this.draft = []; this.ghost = null; this.on.draft(0); this.refresh(); }
  /** Ends a drawing that takes any number of points. */
  finish() { if (this.tool && this.draft.length >= 2) this.on.add(this.tool, this.draft); this.draft = []; this.ghost = null; this.on.draft(0); this.refresh(); }
  /** Where a drawing's points are on the screen, for the browser tests. */
  spots(id: string) { const s = this.shapes.find((x) => x.id === id); return s ? s.pts.map((p) => this.xy(p)) : []; }

  // ---------- Between time and price, and the screen
  private index(t: number): number {
    const T = this.bars!.t, n = this.bars!.length; if (t <= T[0]) return (t - T[0]) / this.ms; if (t >= T[n - 1]) return n - 1 + (t - T[n - 1]) / this.ms;
    let lo = 0, hi = n - 1; while (hi - lo > 1) { const m = (lo + hi) >> 1; if (T[m] <= t) lo = m; else hi = m; } return lo + (t - T[lo]) / (T[hi] - T[lo]);
  }
  private time(i: number): number { const b = this.bars!, n = b.length; if (i < 0) return b.t[0] + i * this.ms; if (i >= n - 1) return b.t[n - 1] + (i - n + 1) * this.ms; const k = Math.floor(i); return b.t[k] + (i - k) * (b.t[k + 1] - b.t[k]); }
  private xy(p: Pt): XY { return { x: this.pc.xOf(this.index(p.t)), y: this.pc.yOf(p.p) }; }
  private spot(e: PointerEvent): XY { const r = this.host.getBoundingClientRect(); return { x: e.clientX - r.left, y: e.clientY - r.top }; }
  private at(q: XY, free = false): Pt | null {
    const b = this.bars, i = this.pc.barAtX(q.x), p = this.pc.priceAt(q.y); if (!b || p === null) return null;
    let price = p;
    // The magnet: near a candle's open, high, low or close, take exactly that.
    if (this.magnet && !free && i >= 0 && i < b.length) { let best = 14; for (const v of [b.o[i], b.h[i], b.l[i], b.c[i]]) { const d = Math.abs(this.pc.yOf(v) - q.y); if (d < best) { best = d; price = v; } } }
    return { t: this.time(i), p: price };
  }

  // ---------- Fingers and mice
  private hold = (e: TouchEvent) => { if (this.drag || this.stroke) e.preventDefault(); };
  private find(q: XY, slack: number): { id: string; part: number } | null {
    const sel = this.shapes.find((s) => s.id === this.selected);
    if (sel) for (const [k, p] of sel.pts.entries()) { if (TOOLS[sel.tool].pts === 0) break; const a = this.xy(p); if (Math.hypot(a.x - q.x, a.y - q.y) <= slack + 5) return { id: sel.id, part: k }; }
    const near = (s: number[]) => { const [x1, y1, x2, y2] = s, dx = x2 - x1, dy = y2 - y1, l = dx * dx + dy * dy, t = l ? Math.max(0, Math.min(1, ((q.x - x1) * dx + (q.y - y1) * dy) / l)) : 0; return Math.hypot(x1 + t * dx - q.x, y1 + t * dy - q.y); };
    let best: { id: string; part: number } | null = null, d = slack;
    for (const h of this.hits) for (const s of h.s) { const v = near(s) - (h.id === this.selected ? 3 : 0); if (v < d) { d = v; best = { id: h.id, part: -1 }; } }
    // Inside a filled shape only counts for the one already chosen, so big shapes don't block scrolling.
    if (!best && sel) for (const a of this.hits.find((h) => h.id === sel.id)?.areas ?? []) { let c = false; for (let i = 0, j = a.length - 1; i < a.length; j = i++) if (a[i].y > q.y !== a[j].y > q.y && q.x < ((a[j].x - a[i].x) * (q.y - a[i].y)) / (a[j].y - a[i].y) + a[i].x) c = !c; if (c) best = { id: sel.id, part: -1 }; }
    return best;
  }
  private down = (e: PointerEvent) => {
    if (!this.bars || !this.editable || e.button > 0 || !e.isPrimary) return;
    const q = this.spot(e); this.press = q;
    if (this.tool) { if (TOOLS[this.tool].pts === 0) { e.stopPropagation(); e.preventDefault(); this.stroke = true; this.pc.freeze(true); const p = this.at(q, true); this.draft = p ? [p] : []; } return; }
    const h = this.find(q, e.pointerType === "mouse" ? 6 : 16); if (!h) return;
    e.stopPropagation(); e.preventDefault();
    const s = this.shapes.find((x) => x.id === h.id)!, from = this.at(q, true); if (!from) return;
    if (s.id !== this.selected) { this.on.select(s.id); this.press = null; return; }
    this.drag = { id: s.id, part: h.part, from, was: s.pts, moved: false }; this.pc.freeze(true);
  };
  private move = (e: PointerEvent) => {
    if (!this.bars) return; const q = this.spot(e);
    if (this.stroke) { const p = this.at(q, true), l = this.draft.at(-1); if (p && l) { const a = this.xy(l); if (Math.hypot(a.x - q.x, a.y - q.y) > 4 && this.draft.length < 300) this.draft.push(p); } this.refresh(); return; }
    if (this.tool) { if (this.draft.length && e.pointerType === "mouse") { this.ghost = this.at(q); this.refresh(); } return; }
    if (!this.drag) return;
    const g = this.drag, p = this.at(q, g.part < 0), s = this.shapes.find((x) => x.id === g.id); if (!p || !s) return;
    if (this.press && Math.hypot(this.press.x - q.x, this.press.y - q.y) > 3) g.moved = true; if (!g.moved) return;
    const steps = Math.round((p.t - g.from.t) / this.ms) * this.ms, pts = g.was.map((w, k) => (g.part === k ? p : g.part < 0 ? { t: w.t + steps, p: w.p + p.p - g.from.p } : w));
    this.shapes = this.shapes.map((x) => (x.id === g.id ? { ...x, pts } : x)); this.refresh();
  };
  private up = (e: PointerEvent) => {
    if (!this.bars) return; const q = this.spot(e), pressed = this.press; this.press = null;
    if (this.stroke) { this.stroke = false; this.pc.freeze(false); const pts = this.draft; this.draft = []; if (this.tool && pts.length > 1) this.on.add(this.tool, pts); this.refresh(); return; }
    if (this.drag) { const g = this.drag, s = this.shapes.find((x) => x.id === g.id); this.drag = null; this.pc.freeze(false); if (g.moved && s) this.on.move(s.id, s.pts); return; }
    // Dragging looks around; only a still tap places a point or lets go of the selection.
    if (!pressed || Math.hypot(pressed.x - q.x, pressed.y - q.y) > 8 || !this.host.contains(e.target as Node)) return;
    if (!this.tool) { if (this.selected && !this.find(q, 6)) this.on.select(null); return; }
    const p = this.at(q), need = TOOLS[this.tool].pts; if (!p) return;
    this.draft = [...this.draft, p]; this.ghost = null; this.on.draft(this.draft.length);
    if (need > 0 && this.draft.length >= need) { const pts = this.draft, t = this.tool; this.draft = []; this.on.add(t, pts); }
    this.refresh();
  };
  private cancel = () => { if (this.stroke || this.drag) this.pc.freeze(false); this.stroke = false; this.drag = null; this.press = null; };

  // ---------- Painting
  private paintBands(target: Draw) {
    const b = this.bars; if (!b || !this.bands.length) return;
    target.useMediaCoordinateSpace(({ context: c, mediaSize: { width } }) => {
      const a = Math.max(0, this.pc.barAtX(0) - 1), z = Math.min(this.pc.cursor, this.pc.barAtX(width) + 1);
      for (const { top, bottom, kind } of this.bands) for (let i = a; i < z; i++) {
        const t0 = top[i], b0 = bottom[i], t1 = top[i + 1], b1 = bottom[i + 1]; if (!(t0 === t0 && b0 === b0 && t1 === t1 && b1 === b1)) continue;
        c.fillStyle = kind === "bull" || (kind === "trend" && t0 >= b0) ? "rgba(47,191,148,.2)" : kind === "bear" || kind === "trend" ? "rgba(241,104,107,.2)" : "rgba(107,165,247,.07)";
        // A gap or block that jumps to a new place is a new zone, not a slope.
        if (kind === "bull" || kind === "bear") { const y0 = this.pc.yOf(t0), x0 = this.pc.xOf(i); c.fillRect(x0, y0, this.pc.xOf(i + 1) - x0, this.pc.yOf(b0) - y0); continue; }
        c.beginPath(); c.moveTo(this.pc.xOf(i), this.pc.yOf(t0)); c.lineTo(this.pc.xOf(i + 1), this.pc.yOf(t1)); c.lineTo(this.pc.xOf(i + 1), this.pc.yOf(b1)); c.lineTo(this.pc.xOf(i), this.pc.yOf(b0)); c.fill();
      }
    });
  }
  private paint(target: Draw) {
    if (!this.bars) return;
    target.useMediaCoordinateSpace(({ context: c, mediaSize: { width: W, height: H } }) => {
      this.hits = []; c.save(); c.font = '600 11.5px "Archivo Variable", sans-serif'; c.textBaseline = "middle"; c.lineJoin = "round";
      for (const s of this.shapes) this.one(c, W, H, s, s.id === this.selected);
      if (this.tool && this.draft.length) { const T = TOOLS[this.tool], pts = this.ghost && T.pts !== 0 ? [...this.draft, this.ghost] : this.draft, full = T.pts <= 0 || pts.length >= T.pts; this.one(c, W, H, { id: "", tool: full ? this.tool : pts.length > 1 ? "polyline" : "comment", pts, label: "", ref: "", source: "", symbol: "", tf: "", text: "" }, true); }
      c.restore();
    });
  }
  private one(c: CanvasRenderingContext2D, W: number, H: number, s: Shape, on: boolean) {
    const col = SHAPE_COLORS[s.color ?? 0], hit = { id: s.id, s: [] as number[][], areas: [] as XY[][] }, q = s.pts.map((p) => this.xy(p)), [A, B, C, D] = q, tool = s.tool, used = this.used.has(s.id), dp = decimals(s.pts[0]?.p ?? 1), price = (x: number) => x.toLocaleString("en-US", { minimumFractionDigits: Math.min(dp, 2), maximumFractionDigits: dp }); if (!A) return;
    c.strokeStyle = col; c.fillStyle = col; c.lineWidth = on ? 2 : 1.5; c.setLineDash([]);
    const seg = (a: XY, b: XY) => { if ((a.x < -50 && b.x < -50) || (a.x > W + 50 && b.x > W + 50)) return; c.beginPath(); c.moveTo(a.x, a.y); c.lineTo(b.x, b.y); c.stroke(); hit.s.push([a.x, a.y, b.x, b.y]); };
    const poly = (ps: XY[], close = false, fill = 0) => { if (ps.length < 2) return; c.beginPath(); ps.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); if (close) c.closePath(); if (fill) { c.save(); c.globalAlpha = fill; c.fill(); c.restore(); hit.areas.push(ps); } c.stroke(); const all = close ? [...ps, ps[0]] : ps; for (let i = 1; i < all.length; i++) hit.s.push([all[i - 1].x, all[i - 1].y, all[i].x, all[i].y]); };
    const tag = (t: string, x: number, y: number, bg = "rgba(16,21,28,.82)", ink = col, align: "left" | "center" | "right" = "left") => { if (!t) return; const w = c.measureText(t).width + 8, x0 = align === "left" ? x : align === "center" ? x - w / 2 : x - w; c.fillStyle = bg; c.beginPath(); c.roundRect(x0, y - 8, w, 16, 2); c.fill(); c.fillStyle = ink; c.fillText(t, x0 + 4, y + 0.5); c.fillStyle = col; };
    const dash = (f: () => void) => { c.setLineDash([5, 4]); f(); c.setLineDash([]); };
    const oval = (cx: number, cy: number, rx: number, ry: number, rot = 0, a = 0, z = Math.PI * 2) => Array.from({ length: 49 }, (_, k) => { const t = a + ((z - a) * k) / 48, x = rx * Math.cos(t), y = ry * Math.sin(t); return { x: cx + x * Math.cos(rot) - y * Math.sin(rot), y: cy + x * Math.sin(rot) + y * Math.cos(rot) }; });
    /** A rule line between two moments, traced in time so that weekends bend it exactly as the rules do. */
    const trace = (r: Raw, x0: number, x1: number) => { const a = r.a, b = r.b!, m = (b.p - a.p) / (b.t - a.t), ps: XY[] = []; x0 = Math.max(-20, x0); x1 = Math.min(W + 20, x1); if (!(x1 > x0) || !Number.isFinite(m)) return; const base = this.pc.barAtX(x0), step = Math.max(1, Math.round((this.pc.barAtX(x1) - base) / 60)); for (let i = base; ; i += step) { const x = this.pc.xOf(i); if (x >= x1) { const t = this.time(this.pc.barAtX(x1)); ps.push({ x: this.pc.xOf(this.pc.barAtX(x1)), y: this.pc.yOf(a.p + m * (t - a.t)) }); break; } ps.push({ x, y: this.pc.yOf(a.p + m * (this.time(i) - a.t)) }); if (ps.length > 400) break; } poly(ps); };
    const raw = rawLines(s, this.bars), flat = (r: Raw, x0: number, x1 = W + 20) => seg({ x: Math.max(-20, x0), y: this.pc.yOf(r.a.p) }, { x: x1, y: this.pc.yOf(r.a.p) }), minX = Math.min(...q.map((p) => p.x)), maxX = Math.max(...q.map((p) => p.x)), right = used || on;
    const extend = (rs: Raw[], x0 = minX) => rs.forEach((r) => { if (r.b) { trace(r, x0, maxX); if (right) dash(() => trace(r, maxX, W + 20)); } else flat(r, x0); });
    const names = (ls: string[]) => ls.forEach((l, i) => q[i] && tag(l, q[i].x, q[i].y + ((q[i - 1]?.y ?? q[i + 1]?.y ?? 0) > q[i].y ? -14 : 14), undefined, undefined, "center"));
    const arrow = (a: XY, b: XY) => { const t = Math.atan2(b.y - a.y, b.x - a.x); for (const d of [2.6, -2.6]) seg(b, { x: b.x + 10 * Math.cos(t + d), y: b.y + 10 * Math.sin(t + d) }); };
    const fillBetween = (a: XY, b: XY, f: number) => { c.save(); c.globalAlpha = f; c.fillRect(Math.min(a.x, b.x), Math.min(a.y, b.y), Math.abs(b.x - a.x), Math.abs(b.y - a.y)); c.restore(); };

    if (TOOLS[tool].pts > 0 && q.length < TOOLS[tool].pts) return;
    switch (tool) {
      case "trend": case "arrow": case "info": case "angle": {
        extend(raw); if (tool === "arrow") arrow(A, B);
        const dP = s.pts[1].p - s.pts[0].p, n = Math.round(this.index(s.pts[1].t) - this.index(s.pts[0].t)); if (tool === "info") tag(`${dP >= 0 ? "+" : "−"}${price(Math.abs(dP))} (${((dP / s.pts[0].p) * 100).toFixed(2)}%), ${Math.abs(n)} bars`, (A.x + B.x) / 2, (A.y + B.y) / 2 - 14, undefined, undefined, "center");
        if (tool === "angle") { dash(() => seg(A, { x: A.x + 46, y: A.y })); tag(`${((Math.atan2(A.y - B.y, B.x - A.x) * 180) / Math.PI).toFixed(1)}°`, A.x + 50, A.y - 9); } break;
      }
      case "ray": raw.forEach((r) => trace(r, minX, W + 20)); break;
      case "extended": raw.forEach((r) => trace(r, -20, W + 20)); break;
      case "hline": flat(raw[0], -20); tag(price(s.pts[0].p), 6, A.y - 11); break;
      case "hray": flat(raw[0], A.x); tag(price(s.pts[0].p), A.x + 4, A.y - 11); break;
      case "vline": seg({ x: A.x, y: 0 }, { x: A.x, y: H }); break;
      case "cross": seg({ x: A.x, y: 0 }, { x: A.x, y: H }); flat(raw[0], -20); break;
      case "avwap": { const b = this.bars!, i0 = Math.max(0, Math.round(this.index(s.pts[0].t))), n = this.pc.cursor; let pv = 0, v = 0; const ps: XY[] = [], step = Math.max(1, Math.floor((n - i0) / 1500)); for (let i = i0; i <= n; i++) { const w = b.v[i] > 0 ? b.v[i] : 1e-9; pv += ((b.h[i] + b.l[i] + b.c[i]) / 3) * w; v += w; if ((i - i0) % step === 0 || i === n) ps.push({ x: this.pc.xOf(i), y: this.pc.yOf(pv / v) }); } poly(ps.filter((p) => p.x > -40 && p.x < W + 40)); break; }
      case "channel": case "regression": case "disjoint": case "rotated": case "flat": { const [t, , b] = tool === "channel" || tool === "regression" ? raw : [raw[0], null, raw[1]]; if (t && b) { const e = (r: Raw, p: Pt): XY => ({ x: this.xy(p).x, y: this.pc.yOf(r.b ? r.a.p + ((r.b.p - r.a.p) / (r.b.t - r.a.t || 1)) * (p.t - r.a.t) : r.a.p) }), l = s.pts[0], z = s.pts[1], box = [e(t, l), e(t, z), e(b, z), e(b, l)]; c.save(); c.globalAlpha = 0.1; c.beginPath(); box.forEach((p, i) => (i ? c.lineTo(p.x, p.y) : c.moveTo(p.x, p.y))); c.fill(); c.restore(); hit.areas.push(box); if (tool === "rotated") { seg(box[0], box[3]); seg(box[1], box[2]); } } raw.forEach((r) => { const f = () => (r.b ? trace(r, Math.min(A.x, B.x), Math.max(A.x, B.x)) : seg({ x: Math.min(A.x, B.x), y: this.pc.yOf(r.a.p) }, { x: Math.max(A.x, B.x), y: this.pc.yOf(r.a.p) })); if (r.key === "mid") dash(f); else f(); if (right) dash(() => (r.b ? trace(r, Math.max(A.x, B.x), W + 20) : flat(r, Math.max(A.x, B.x)))); }); break; }
      case "pitchfork": case "schiff": case "mschiff": case "inside": { const f = fork(tool, s.pts); seg(this.xy(f.b), this.xy(f.c)); dash(() => { if (tool !== "pitchfork") seg(A, B); }); for (const r of raw) trace(r, this.xy(r.key === "mid" ? f.start : r.a).x, W + 20); break; }
      case "pitchfan": dash(() => seg(B, C)); raw.forEach((r) => trace(r, A.x, W + 20)); break;
      case "fib": case "fibext": case "gannbox": case "gannsquare": {
        dash(() => { seg(A, B); if (tool === "fibext") seg(B, C); }); const x0 = tool === "fibext" ? C.x : minX, x1 = right || tool === "fibext" ? W + 20 : Math.max(maxX, x0 + 60), gann = tool.startsWith("gann"), R = gann ? GANN : FIB;
        raw.forEach((r, i) => { const y = this.pc.yOf(r.a.p); c.strokeStyle = RATIO_COLORS[i]; c.lineWidth = 1.2; if (i) { c.fillStyle = RATIO_COLORS[i]; fillBetween({ x: x0, y: this.pc.yOf(raw[i - 1].a.p) }, { x: gann ? maxX : x1, y }, 0.07); } if (gann) { seg({ x: minX, y }, { x: maxX, y }); if (right) dash(() => seg({ x: maxX, y }, { x: W + 20, y })); const x = A.x + (B.x - A.x) * R[i]; seg({ x, y: A.y }, { x, y: B.y }); } else seg({ x: x0, y }, { x: x1, y }); tag(`${R[i]}${gann ? "" : ` (${price(r.a.p)})`}`, Math.max(2, x0) + 2, y - 8, "rgba(16,21,28,.6)", RATIO_COLORS[i]); });
        if (tool === "gannsquare") { c.strokeStyle = col; for (const k of [0.5, 1]) for (const [p, z] of [[A, B], [B, A]]) { seg(p, { x: p.x + (z.x - p.x) * k, y: z.y }); seg(p, { x: z.x, y: p.y + (z.y - p.y) * k }); } } break;
      }
      case "fibchannel": case "fibfan": case "gannfan": raw.forEach((r, i) => { c.strokeStyle = RATIO_COLORS[i % 9]; c.lineWidth = 1.2; trace(r, tool === "fibchannel" && !right ? Math.min(A.x, B.x) : A.x, tool === "fibchannel" && !right ? Math.max(A.x, B.x) : W + 20); const t = this.time(this.pc.barAtX(Math.max(A.x, B.x))); tag(tool === "gannfan" ? r.label.replace("Angle ", "") : r.label.split(" ").at(-1)!, Math.max(A.x, B.x) + 2, this.pc.yOf(r.a.p + ((r.b!.p - r.a.p) / (r.b!.t - r.a.t)) * (t - r.a.t)), "rgba(16,21,28,.6)", RATIO_COLORS[i % 9]); }); break;
      case "fibtime": case "trendtime": { const d = B.x - A.x, x0 = tool === "fibtime" ? A.x : C.x; dash(() => { seg(A, B); if (tool === "trendtime") seg(B, C); }); (tool === "fibtime" ? [0, 1, 2, 3, 5, 8, 13, 21, 34, 55] : [0, 0.382, 0.5, 0.618, 1, 1.382, 1.618, 2, 2.618]).forEach((k) => { const x = x0 + d * k; if (x < -10 || x > W + 10) return; seg({ x, y: 0 }, { x, y: H }); tag(String(k), x + 2, H - 12); }); break; }
      case "fibarcs": case "fibcircles": case "fibwedge": { const c0 = tool === "fibarcs" ? B : A, R = tool === "fibwedge" ? Math.max(Math.hypot(B.x - A.x, B.y - A.y), Math.hypot(C.x - A.x, C.y - A.y)) : Math.hypot(B.x - A.x, B.y - A.y), up = A.y > B.y; let a = 0, z = Math.PI * 2; if (tool === "fibarcs") { a = up ? 0 : Math.PI; z = a + Math.PI; } if (tool === "fibwedge") { a = Math.atan2(B.y - A.y, B.x - A.x); z = Math.atan2(C.y - A.y, C.x - A.x); if (Math.abs(z - a) > Math.PI) z += z < a ? Math.PI * 2 : -Math.PI * 2; extend(raw, A.x); } else dash(() => seg(A, B)); FIB.slice(1, tool === "fibcircles" ? 9 : 7).forEach((r, i) => { c.strokeStyle = RATIO_COLORS[i + 1]; c.lineWidth = 1.2; poly(oval(c0.x, c0.y, R * r, R * r, 0, a, z)); tag(String(r), c0.x + R * r * Math.cos((a + z) / 2), c0.y + R * r * Math.sin((a + z) / 2), "rgba(16,21,28,.6)", RATIO_COLORS[i + 1]); }); break; }
      case "fibspiral": { const r0 = Math.hypot(B.x - A.x, B.y - A.y), t0 = Math.atan2(B.y - A.y, B.x - A.x); seg(A, B); poly(Array.from({ length: 241 }, (_, k) => { const t = (k / 240) * Math.PI * 6 - Math.PI * 4, r = r0 * Math.exp((Math.log(1.618034) * 2 * t) / Math.PI); return { x: A.x + r * Math.cos(t0 + t), y: A.y + r * Math.sin(t0 + t) }; })); break; }
      case "xabcd": case "cypher": { poly([A, B, C], true, 0.13); poly([C, D, q[4]], true, 0.13); poly(q); dash(() => { seg(A, C); seg(B, D); seg(C, q[4]); seg(A, q[4]); }); const r = (a: number, b: number, d: number) => (Math.abs(s.pts[d].p - s.pts[b].p) / Math.abs(s.pts[b].p - s.pts[a].p)).toFixed(3); tag(r(0, 1, 2), (A.x + C.x) / 2, (A.y + C.y) / 2, undefined, undefined, "center"); tag(r(1, 2, 3), (B.x + D.x) / 2, (B.y + D.y) / 2, undefined, undefined, "center"); tag(r(2, 3, 4), (C.x + q[4].x) / 2, (C.y + q[4].y) / 2, undefined, undefined, "center"); names(["X", "A", "B", "C", "D"]); break; }
      case "abcd": poly(q); dash(() => { seg(A, C); seg(B, D); }); names(["A", "B", "C", "D"]); break;
      case "triangle4": poly(q); extend(raw); names(["A", "B", "C", "D"]); break;
      case "etriangle": poly(q); extend(raw, q[1].x); names(["0", "A", "B", "C", "D", "E"]); break;
      case "drives": poly(q); dash(() => { seg(q[1], q[3]); seg(q[3], q[5]); seg(q[2], q[4]); }); names(["", "1", "", "2", "", "3", ""]); break;
      case "shoulders": { poly([q[0], q[1], q[2]], true, 0.12); poly([q[2], q[3], q[4]], true, 0.12); poly([q[4], q[5], q[6]], true, 0.12); poly(q); trace(raw[0], q[0].x, q[6].x); if (right) dash(() => trace(raw[0], q[6].x, W + 20)); names(["", "Left shoulder", "", "Head", "", "Right shoulder", ""]); break; }
      case "impulse": poly(q); names(["(0)", "(1)", "(2)", "(3)", "(4)", "(5)"]); break; case "correction": poly(q); names(["(0)", "(A)", "(B)", "(C)"]); break; case "double": poly(q); names(["(0)", "(W)", "(X)", "(Y)"]); break; case "triple": poly(q); names(["(0)", "(W)", "(X)", "(Y)", "(X)", "(Z)"]); break;
      case "cyclic": { const d = Math.abs(B.x - A.x); if (d > 3) for (let x = Math.min(A.x, B.x), k = 0; x < W + 10 && k < 500; x += d, k++) if (x > -10) seg({ x, y: 0 }, { x, y: H }); break; }
      case "cycles": { const d = Math.abs(B.x - A.x); if (d > 6) for (let x = Math.min(A.x, B.x), k = 0; x < W && k < 300; x += d, k++) if (x + d > 0) poly(oval(x + d / 2, A.y, d / 2, d / 2, 0, Math.PI, Math.PI * 2)); break; }
      case "sine": { const d = B.x - A.x, h = B.y - A.y; if (Math.abs(d) > 4) poly(Array.from({ length: Math.min(1200, Math.ceil(W / 3)) }, (_, k) => ({ x: k * 3, y: A.y + h / 2 - (h / 2) * Math.cos((Math.PI * (k * 3 - A.x)) / d) }))); break; }
      case "longpos": case "shortpos": { const x1 = Math.max(maxX, minX + 90); c.fillStyle = "#f1686b"; fillBetween({ x: minX, y: A.y }, { x: x1, y: B.y }, 0.2); c.fillStyle = "#2fbf94"; fillBetween({ x: minX, y: A.y }, { x: x1, y: C.y }, 0.2); hit.areas.push([{ x: minX, y: B.y }, { x: x1, y: B.y }, { x: x1, y: C.y }, { x: minX, y: C.y }]); c.strokeStyle = "#e8ecf1"; seg({ x: minX, y: A.y }, { x: x1, y: A.y }); c.strokeStyle = "#f1686b"; seg({ x: minX, y: B.y }, { x: x1, y: B.y }); c.strokeStyle = "#2fbf94"; seg({ x: minX, y: C.y }, { x: x1, y: C.y }); const [e, st, tp] = s.pts.map((p) => p.p); tag(`1 : ${(Math.abs(tp - e) / Math.max(1e-12, Math.abs(e - st))).toFixed(2)}`, (minX + x1) / 2, A.y, undefined, "#e8ecf1", "center"); tag(`${((Math.abs(st - e) / e) * 100).toFixed(2)}%`, (minX + x1) / 2, B.y, undefined, "#f1686b", "center"); tag(`${((Math.abs(tp - e) / e) * 100).toFixed(2)}%`, (minX + x1) / 2, C.y, undefined, "#2fbf94", "center"); break; }
      case "pricerange": case "daterange": case "both": case "rect": {
        const box = [A, { x: B.x, y: A.y }, B, { x: A.x, y: B.y }]; if (tool === "daterange") { box[0] = { x: A.x, y: 0 }; box[1] = { x: B.x, y: 0 }; box[2] = { x: B.x, y: H }; box[3] = { x: A.x, y: H }; } poly(box, true, 0.12); if (right && tool === "rect") dash(() => { flat(raw[0], maxX); flat(raw[2], maxX); });
        const dP = s.pts[1].p - s.pts[0].p, n = Math.abs(Math.round(this.index(s.pts[1].t) - this.index(s.pts[0].t))), hours = Math.abs(s.pts[1].t - s.pts[0].t) / 3_600_000, span = hours >= 48 ? `${(hours / 24).toFixed(1)}d` : `${hours.toFixed(1)}h`, a = `${dP >= 0 ? "+" : "−"}${price(Math.abs(dP))} (${((dP / s.pts[0].p) * 100).toFixed(2)}%)`, b = `${n} bars, ${span}`; if (tool !== "rect") tag(tool === "pricerange" ? a : tool === "daterange" ? b : `${a}, ${b}`, (A.x + B.x) / 2, tool === "daterange" ? H - 26 : B.y + (B.y > A.y ? 12 : -12), undefined, undefined, "center"); break;
      }
      case "forecast": case "projection": { dash(() => seg(A, B)); if (C) { seg(B, C); arrow(B, C); } else arrow(A, B); const z = s.pts.at(-1)!, p0 = s.pts[0].p, d = z.p - p0; tag(`${d >= 0 ? "+" : "−"}${((Math.abs(d) / p0) * 100).toFixed(2)}%`, q.at(-1)!.x + 6, q.at(-1)!.y); break; }
      case "barspattern": case "ghost": {
        if (tool === "ghost") { c.globalAlpha = 0.6; poly(q); for (let k = 1; k < q.length; k++) { const a = q[k - 1], b = q[k], n = Math.max(1, Math.round(Math.abs(b.x - a.x) / 8)); for (let j = 0; j < n; j++) { const y0 = a.y + ((b.y - a.y) * j) / n, y1 = a.y + ((b.y - a.y) * (j + 1)) / n; c.fillStyle = y1 < y0 ? "#26a69a" : "#ef5350"; c.fillRect(a.x + ((b.x - a.x) * (j + 0.2)) / n, Math.min(y0, y1), Math.max(2, (0.6 * Math.abs(b.x - a.x)) / n), Math.max(1, Math.abs(y1 - y0))); } } c.globalAlpha = 1; break; }
        const b = this.bars!, i0 = Math.max(0, Math.round(this.index(Math.min(s.pts[0].t, s.pts[1].t)))), i1 = Math.min(b.length - 1, Math.round(this.index(Math.max(s.pts[0].t, s.pts[1].t)))), to = this.index(s.pts[2].t), dP = s.pts[2].p - b.o[i0]; c.globalAlpha = 0.65; for (let i = i0; i <= Math.min(i1, i0 + 500); i++) { const x = this.pc.xOf(to + i - i0), w = Math.max(1, (this.pc.xOf(1) - this.pc.xOf(0)) * 0.6), y = (v: number) => this.pc.yOf(v + dP); c.strokeStyle = c.fillStyle = b.c[i] >= b.o[i] ? "#26a69a" : "#ef5350"; c.lineWidth = 1; c.beginPath(); c.moveTo(x, y(b.h[i])); c.lineTo(x, y(b.l[i])); c.stroke(); c.fillRect(x - w / 2, Math.min(y(b.o[i]), y(b.c[i])), w, Math.max(1, Math.abs(y(b.o[i]) - y(b.c[i])))); hit.s.push([x, y(b.h[i]), x, y(b.l[i])]); } c.globalAlpha = 1; c.strokeStyle = col; dash(() => seg(A, B)); break;
      }
      case "profile": { const v = volumeProfile(this.bars!, Math.min(s.pts[0].t, s.pts[1].t), Math.max(s.pts[0].t, s.pts[1].t)); if (!v) break; const most = Math.max(...v.bins.map((b) => b.v)), w = Math.max(40, (maxX - minX) * 0.6); for (const b of v.bins) { const y0 = this.pc.yOf(b.p + v.step / 2), y1 = this.pc.yOf(b.p - v.step / 2), inside = b.p > v.low && b.p < v.high; c.fillStyle = inside ? "rgba(107,165,247,.42)" : "rgba(107,165,247,.18)"; c.fillRect(minX, y0 + 0.5, (w * b.v) / most, Math.max(1, y1 - y0 - 1)); } hit.areas.push([{ x: minX, y: this.pc.yOf(v.bins.at(-1)!.p) }, { x: maxX, y: this.pc.yOf(v.bins.at(-1)!.p) }, { x: maxX, y: this.pc.yOf(v.bins[0].p) }, { x: minX, y: this.pc.yOf(v.bins[0].p) }]); raw.forEach((r) => { c.strokeStyle = r.key === "poc" ? "#f1686b" : "#6ba5f7"; const y = this.pc.yOf(r.a.p); seg({ x: minX, y }, { x: right ? W + 20 : maxX, y }); tag(r.key.toUpperCase(), minX + 2, y - 8, undefined, c.strokeStyle as string); }); break; }
      case "triangle": poly(q, true, 0.13); break;
      case "circle": poly(oval(A.x, A.y, Math.hypot(B.x - A.x, B.y - A.y), Math.hypot(B.x - A.x, B.y - A.y)), true, 0.12); break;
      case "ellipse": { const m = { x: (A.x + B.x) / 2, y: (A.y + B.y) / 2 }, rx = Math.hypot(B.x - A.x, B.y - A.y) / 2, rot = Math.atan2(B.y - A.y, B.x - A.x), ry = Math.abs(-(C.x - m.x) * Math.sin(rot) + (C.y - m.y) * Math.cos(rot)); poly(oval(m.x, m.y, rx, Math.max(2, ry), rot), true, 0.12); break; }
      case "path": poly(q); if (q.length > 1) arrow(q.at(-2)!, q.at(-1)!); break;
      case "polyline": poly(q); break;
      case "arc": case "curve": case "curve2": { const h = tool === "curve2" ? [B, C] : [C], end = tool === "curve2" ? D : B, bez = (t: number): XY => { const u = 1 - t; return h.length === 1 ? { x: u * u * A.x + 2 * u * t * (2 * h[0].x - (A.x + end.x) / 2) + t * t * end.x, y: u * u * A.y + 2 * u * t * (2 * h[0].y - (A.y + end.y) / 2) + t * t * end.y } : { x: u ** 3 * A.x + 3 * u * u * t * h[0].x + 3 * u * t * t * h[1].x + t ** 3 * end.x, y: u ** 3 * A.y + 3 * u * u * t * h[0].y + 3 * u * t * t * h[1].y + t ** 3 * end.y }; }; poly(Array.from({ length: 41 }, (_, k) => bez(k / 40)), false, tool === "arc" ? 0.12 : 0); break; }
      case "brush": poly(q); break;
      case "highlighter": c.globalAlpha = 0.35; c.lineWidth = 14; c.lineCap = "round"; poly(q); c.globalAlpha = 1; c.lineCap = "butt"; break;
      case "text": c.font = '600 14px "Archivo Variable", sans-serif'; tag(s.text || "Text", A.x, A.y, "transparent"); hit.s.push([A.x, A.y, A.x + 60, A.y]); break;
      case "note": case "comment": case "signpost": case "flag": case "pricelabel": { const t = tool === "pricelabel" ? price(s.pts[0].p) : s.text ?? ""; if (tool === "signpost" || tool === "flag") { seg(A, { x: A.x, y: A.y - 34 }); if (tool === "flag") { c.beginPath(); c.moveTo(A.x, A.y - 34); c.lineTo(A.x + 20, A.y - 27); c.lineTo(A.x, A.y - 20); c.fill(); } } else { c.beginPath(); c.arc(A.x, A.y, 4, 0, 7); c.fill(); } if (t) tag(t, tool === "flag" ? A.x + 24 : A.x + 7, tool === "signpost" || tool === "flag" ? A.y - 28 : A.y - 14, col, "#10151c"); hit.s.push([A.x - 2, A.y - 14, A.x + 40, A.y - 14], [A.x, A.y, A.x + 1, A.y]); break; }
      case "callout": case "pricenote": seg(A, B); c.beginPath(); c.arc(A.x, A.y, 3, 0, 7); c.fill(); tag(tool === "pricenote" ? `${price(s.pts[0].p)}${s.text ? ` ${s.text}` : ""}` : s.text || "Note", B.x, B.y, col, "#10151c", "center"); break;
      case "up": case "down": case "left": case "right": { const t = { up: -Math.PI / 2, down: Math.PI / 2, left: Math.PI, right: 0 }[tool], p = (r: number, a: number) => ({ x: A.x + r * Math.cos(t + a), y: A.y + r * Math.sin(t + a) }); poly([A, p(-0, 0), p(-10, 0.9), p(-8, 0.4), p(-22, 0.16), p(-22, -0.16), p(-8, -0.4), p(-10, -0.9)], true, 0.9); if (s.text) tag(s.text, A.x + 10, A.y + (tool === "up" ? 24 : -24)); break; }
      case "icon": c.font = "24px sans-serif"; c.textAlign = "center"; c.fillText(s.text || "⭐", A.x, A.y); c.textAlign = "left"; c.font = '600 11.5px "Archivo Variable", sans-serif'; hit.s.push([A.x - 10, A.y, A.x + 10, A.y]); break;
    }
    if (used) tag(s.label, Math.min(W - 60, Math.max(6, minX)), Math.max(14, Math.min(...q.map((p) => p.y)) - 26), col, "#10151c");
    if (on && TOOLS[tool].pts !== 0) for (const p of q) { c.setLineDash([]); c.fillStyle = "#10151c"; c.strokeStyle = col; c.lineWidth = 2; c.beginPath(); c.arc(p.x, p.y, 6, 0, 7); c.fill(); c.stroke(); }
    this.hits.push(hit);
  }
}

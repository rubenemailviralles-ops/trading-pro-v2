/**
 * Drawings on a chart, and the prices they stand for. A drawing that has prices of its own (a line, a level, the edges
 * of a zone) can be written into the rules. What only decorates the chart has none, and says so.
 * A drawing counts from its last point on. Before that moment nobody could have drawn it.
 */
import type { BarSeries } from "../types";
import { moment } from "../lang/ast";

export interface Pt { t: number; p: number }
export interface Shape { id: string; tool: ToolId; pts: Pt[]; /** What the person sees, such as "Trend line 2". */ label: string; /** Its name in the rules, such as trendline2. */ ref: string; color?: number; text?: string; source: string; symbol: string; tf: string }
export interface ShapeLine { /** Name in the rules. */ name: string; label: string; def: string }
export interface Tool { name: string; group: Group; /** Points to tap. 0 means drawn freehand, -1 any number until it is finished. */ pts: number; ref: string; hint?: string }
export const GROUPS = ["Lines", "Channels and pitchforks", "Fibonacci", "Gann", "Patterns", "Measure", "Shapes", "Notes"] as const;
export type Group = (typeof GROUPS)[number];
const g = <K extends string>(group: Group, x: Record<K, [name: string, pts: number, ref: string, hint?: string]>) => Object.fromEntries(Object.entries<[string, number, string, string?]>(x).map(([k, [name, pts, ref, hint]]) => [k, { name, group, pts, ref, hint }])) as Record<K, Tool>;
export const TOOLS = {
  ...g("Lines", { trend: ["Trend line", 2, "trendline"], ray: ["Ray", 2, "ray"], extended: ["Extended line", 2, "longline"], hline: ["Horizontal line", 1, "level"], hray: ["Horizontal ray", 1, "hray"], vline: ["Vertical line", 1, "moment"], cross: ["Cross line", 1, "cross"], arrow: ["Arrow", 2, "arrow"], info: ["Info line", 2, "infoline"], angle: ["Trend angle", 2, "angle"], avwap: ["Anchored VWAP", 1, "avwap"] }),
  ...g("Channels and pitchforks", { channel: ["Parallel channel", 3, "channel", "Two points for one side, one for the other"], regression: ["Regression trend", 2, "regression", "Start and end of the stretch"], flat: ["Flat top or bottom", 3, "flat"], disjoint: ["Disjoint channel", 3, "disjoint"], pitchfork: ["Pitchfork", 3, "pitchfork", "The turning point, then the swing on each side"], schiff: ["Schiff pitchfork", 3, "schiff"], mschiff: ["Modified Schiff pitchfork", 3, "mschiff"], inside: ["Inside pitchfork", 3, "insidefork"], pitchfan: ["Pitchfan", 3, "pitchfan"] }),
  ...g("Fibonacci", { fib: ["Fib retracement", 2, "fib", "Start of the move, then its end"], fibext: ["Trend-based fib extension", 3, "fibext"], fibchannel: ["Fib channel", 3, "fibchannel"], fibtime: ["Fib time zone", 2, "fibtime"], trendtime: ["Trend-based fib time", 3, "trendtime"], fibfan: ["Fib speed resistance fan", 2, "fibfan"], fibarcs: ["Fib speed resistance arcs", 2, "fibarcs"], fibcircles: ["Fib circles", 2, "fibcircles"], fibspiral: ["Fib spiral", 2, "fibspiral"], fibwedge: ["Fib wedge", 3, "fibwedge"] }),
  ...g("Gann", { gannbox: ["Gann box", 2, "gannbox"], gannsquare: ["Gann square", 2, "gannsquare"], gannfan: ["Gann fan", 2, "gannfan"] }),
  ...g("Patterns", { xabcd: ["XABCD pattern", 5, "xabcd"], cypher: ["Cypher pattern", 5, "cypher"], abcd: ["ABCD pattern", 4, "abcd"], triangle4: ["Triangle pattern", 4, "wedge", "Four swings, one after the other"], drives: ["Three drives pattern", 7, "drives"], shoulders: ["Head and shoulders", 7, "shoulders", "Start, shoulder, neck, head, neck, shoulder, end"], impulse: ["Elliott impulse wave (12345)", 6, "impulse"], correction: ["Elliott correction wave (ABC)", 4, "correction"], etriangle: ["Elliott triangle wave (ABCDE)", 6, "etriangle"], double: ["Elliott double combo (WXY)", 4, "doublecombo"], triple: ["Elliott triple combo (WXYXZ)", 6, "triplecombo"], cyclic: ["Cyclic lines", 2, "cyclic"], cycles: ["Time cycles", 2, "cycles"], sine: ["Sine line", 2, "sine"] }),
  ...g("Measure", { longpos: ["Long position", 3, "longpos", "Entry, stop, target"], shortpos: ["Short position", 3, "shortpos", "Entry, stop, target"], pricerange: ["Price range", 2, "pricerange"], daterange: ["Date range", 2, "daterange"], both: ["Date and price range", 2, "box"], forecast: ["Forecast", 2, "forecast"], projection: ["Projection", 3, "projection"], barspattern: ["Bars pattern", 3, "barspattern", "Start and end of the bars to copy, then where to put them"], ghost: ["Ghost feed", -1, "ghost"], profile: ["Fixed range volume profile", 2, "profile", "Start and end of the stretch"] }),
  ...g("Shapes", { rect: ["Rectangle", 2, "zone", "Two opposite corners"], rotated: ["Rotated rectangle", 3, "tilted"], triangle: ["Triangle", 3, "triangle"], circle: ["Circle", 2, "circle"], ellipse: ["Ellipse", 3, "ellipse"], path: ["Path", -1, "path"], polyline: ["Polyline", -1, "polyline"], arc: ["Arc", 3, "arc"], curve: ["Curve", 3, "curve"], curve2: ["Double curve", 4, "doublecurve"], brush: ["Brush", 0, "brush"], highlighter: ["Highlighter", 0, "highlighter"] }),
  ...g("Notes", { text: ["Text", 1, "text"], note: ["Note", 1, "note"], callout: ["Callout", 2, "callout"], comment: ["Comment", 1, "comment"], pricelabel: ["Price label", 1, "pricelabel"], pricenote: ["Price note", 2, "pricenote"], signpost: ["Signpost", 1, "signpost"], flag: ["Flag mark", 1, "flag"], up: ["Arrow mark up", 1, "markup"], down: ["Arrow mark down", 1, "markdown"], left: ["Arrow mark left", 1, "markleft"], right: ["Arrow mark right", 1, "markright"], icon: ["Icon", 1, "icon"] }),
} as const satisfies Record<string, Tool>;
export type ToolId = keyof typeof TOOLS;
export const FIB = [0, 0.236, 0.382, 0.5, 0.618, 0.786, 1, 1.618, 2.618] as const, GANN = [0, 0.25, 0.382, 0.5, 0.618, 0.75, 1] as const;
/** Gann angles: how many price units go with one time unit. */
export const GANN_FAN: [string, number][] = [["8x1", 8], ["4x1", 4], ["3x1", 3], ["2x1", 2], ["1x1", 1], ["1x2", 1 / 2], ["1x3", 1 / 3], ["1x4", 1 / 4], ["1x8", 1 / 8]];

const tidy = (x: number) => Number(x.toPrecision(9)), mid = (a: Pt, b: Pt): Pt => ({ t: (a.t + b.t) / 2, p: (a.p + b.p) / 2 });
export interface Raw { key: string; label: string; /** Straight through two points, or flat at one. */ a: Pt; b?: Pt; from: number; kind?: "avwap" | "time" }
/** Median and side lines of a pitchfork: where the handle starts, and its three directions. */
export function fork(tool: string, [a, b, c]: Pt[]): { start: Pt; mid: Pt; b: Pt; c: Pt } {
  const m = mid(b, c), start = tool === "schiff" ? { t: a.t, p: (a.p + b.p) / 2 } : tool === "mschiff" ? mid(a, b) : a;
  return tool === "inside" ? { start: mid(a, b), mid: mid(b, c), b: mid(a, b), c } : { start, mid: m, b, c };
}
export function regression(bars: BarSeries, from: number, to: number): { a: Pt; b: Pt; dev: number } | null {
  let i = 0; while (i < bars.length && bars.t[i] < from) i++; let j = bars.length - 1; while (j >= 0 && bars.t[j] > to) j--;
  const n = j - i + 1; if (n < 3) return null;
  let mt = 0, mp = 0; for (let k = i; k <= j; k++) { mt += bars.t[k] - from; mp += bars.c[k]; } mt /= n; mp /= n;
  let sxy = 0, sxx = 0; for (let k = i; k <= j; k++) { const d = bars.t[k] - from - mt; sxy += d * (bars.c[k] - mp); sxx += d * d; } const m = sxy / sxx, at = (t: number) => mp + m * (t - from - mt);
  let e = 0; for (let k = i; k <= j; k++) e += (bars.c[k] - at(bars.t[k])) ** 2;
  return { a: { t: bars.t[i], p: at(bars.t[i]) }, b: { t: bars.t[j], p: at(bars.t[j]) }, dev: Math.sqrt(e / n) };
}
export interface Profile { bins: { p: number; v: number }[]; step: number; poc: number; high: number; low: number }
/** Volume at each price between two moments. Each bar's volume is spread evenly over its range. */
export function volumeProfile(bars: BarSeries, from: number, to: number, rows = 48): Profile | null {
  let lo = Infinity, hi = -Infinity; const idx: number[] = []; for (let i = 0; i < bars.length; i++) if (bars.t[i] >= from && bars.t[i] <= to) { idx.push(i); lo = Math.min(lo, bars.l[i]); hi = Math.max(hi, bars.h[i]); }
  if (idx.length < 2 || !(hi > lo)) return null;
  const step = (hi - lo) / rows, v = new Array<number>(rows).fill(0);
  for (const i of idx) { const w = bars.v[i] || 1, a = Math.min(rows - 1, Math.floor((bars.l[i] - lo) / step)), b = Math.min(rows - 1, Math.floor((bars.h[i] - lo) / step)); for (let k = a; k <= b; k++) v[k] += w / (b - a + 1); }
  let k = 0; v.forEach((x, i) => { if (x > v[k]) k = i; }); const total = v.reduce((a, b) => a + b, 0); let a = k, b = k, sum = v[k];
  // The value area grows from the busiest price until it holds 70% of the volume.
  while (sum < total * 0.7) { const up = b + 1 < rows ? v[b + 1] : -1, down = a > 0 ? v[a - 1] : -1; if (up >= down) sum += v[++b]; else sum += v[--a]; }
  return { bins: v.map((x, i) => ({ p: lo + (i + 0.5) * step, v: x })), step, poc: lo + (k + 0.5) * step, high: lo + (b + 1) * step, low: lo + a * step };
}

/** The lines and levels a drawing stands for. Also what the chart draws, so the picture and the rules can't differ. */
export function rawLines(s: Pick<Shape, "tool" | "pts">, bars?: BarSeries | null): Raw[] {
  const p = s.pts, tool = s.tool, need = TOOLS[tool].pts; if (p.length < Math.max(1, need)) return [];
  const last = Math.max(...p.map((x) => x.t)), [a, b, c, d] = p, at = (key: string, label: string, price: number): Raw => ({ key, label, a: { t: last, p: price }, from: last }), ln = (key: string, label: string, x: Pt, y: Pt): Raw => ({ key, label, a: x, b: y, from: last });
  const shift = (x: Pt, dp: number): Pt => ({ t: x.t, p: x.p + dp }), slope = (x: Pt, y: Pt) => (y.t === x.t ? 0 : (y.p - x.p) / (y.t - x.t)), names = (xs: string[]) => p.slice(0, xs.length).map((x, i) => at(xs[i].toLowerCase(), xs[i], x.p));
  switch (tool) {
    case "trend": case "ray": case "extended": case "arrow": case "info": case "angle": return [ln("", "The line", a, b)];
    case "hline": case "hray": case "cross": case "pricelabel": return [at("", "The level", a.p)];
    case "pricenote": return [at("", "The level", a.p)];
    case "vline": return [{ key: "", label: "This moment", a, from: a.t, kind: "time" }];
    case "avwap": return [{ key: "", label: "The VWAP", a, from: a.t, kind: "avwap" }];
    case "channel": { const o = c.p - (a.p + slope(a, b) * (c.t - a.t)), [lo, hi] = o < 0 ? [o, 0] : [0, o]; return [ln("top", "Top line", shift(a, hi), shift(b, hi)), ln("mid", "Middle line", shift(a, o / 2), shift(b, o / 2)), ln("bottom", "Bottom line", shift(a, lo), shift(b, lo))]; }
    case "disjoint": { const y2 = c.p - (b.p - a.p), o = ln("line2", "Second line", { t: a.t, p: c.p }, { t: b.t, p: y2 }); return [ln("line1", "First line", a, b), o]; }
    case "flat": return [ln("line", "Sloped line", a, b), at("flat", "Flat line", c.p)];
    case "regression": { const r = bars && regression(bars, Math.min(a.t, b.t), last); return r ? [ln("top", "Top line", shift(r.a, 2 * r.dev), shift(r.b, 2 * r.dev)), ln("mid", "Middle line", r.a, r.b), ln("bottom", "Bottom line", shift(r.a, -2 * r.dev), shift(r.b, -2 * r.dev))] : []; }
    case "pitchfork": case "schiff": case "mschiff": case "inside": { const f = fork(tool, p), m = slope(f.start, f.mid), along = (x: Pt): Pt => ({ t: x.t - 3_600_000, p: x.p - m * 3_600_000 }), [hi, lo] = f.b.p - m * f.b.t > f.c.p - m * f.c.t ? [f.b, f.c] : [f.c, f.b]; return f.mid.t === f.start.t ? [] : [ln("top", "Top line", hi, along(hi)), ln("mid", "Middle line", f.start, f.mid), ln("bottom", "Bottom line", lo, along(lo))]; }
    case "pitchfan": return [0.25, 0.5, 0.75].map((r) => ln(`f${r * 100}`, `Fan line ${r}`, a, { t: b.t + (c.t - b.t) * r, p: b.p + (c.p - b.p) * r }));
    case "fib": return FIB.map((r) => at(String(r).replace(".", "_"), `Level ${r}`, b.p + (a.p - b.p) * r));
    case "fibext": return FIB.map((r) => at(String(r).replace(".", "_"), `Level ${r}`, c.p + (b.p - a.p) * r));
    case "fibchannel": { const o = c.p - (a.p + slope(a, b) * (c.t - a.t)); return FIB.slice(0, 8).map((r) => ln(String(r).replace(".", "_"), `Level ${r}`, shift(a, o * r), shift(b, o * r))); }
    case "fibfan": return FIB.slice(1, 6).map((r) => ln(String(r).replace(".", "_"), `Fan line ${r}`, a, { t: b.t, p: a.p + (b.p - a.p) * (1 - r) }));
    case "fibwedge": return [ln("line1", "First line", a, b), ln("line2", "Second line", a, c)];
    case "gannbox": case "gannsquare": return GANN.map((r) => at(String(r).replace(".", "_"), `Level ${r}`, a.p + (b.p - a.p) * r));
    case "gannfan": return b.t === a.t ? [] : GANN_FAN.map(([n, k]) => ln(`g${n}`, `Angle ${n.replace("x", " × ")}`, a, { t: b.t, p: a.p + (b.p - a.p) * k }));
    case "xabcd": case "cypher": return names(["X", "A", "B", "C", "D"]);
    case "abcd": return names(["A", "B", "C", "D"]);
    case "drives": return names(["Start", "Drive1", "A", "Drive2", "B", "Drive3", "End"]);
    case "impulse": return names(["W0", "W1", "W2", "W3", "W4", "W5"]);
    case "correction": return names(["W0", "WA", "WB", "WC"]);
    case "double": return names(["W0", "W", "X", "Y"]); case "triple": return names(["W0", "W", "X", "Y", "X2", "Z"]);
    case "triangle4": { const x = ln("line1", "First line", a, c), y = ln("line2", "Second line", b, d); return [x, y]; }
    case "etriangle": return [ln("line1", "First line", p[1], p[3]), ln("line2", "Second line", p[2], p[4])];
    case "shoulders": return [ln("neck", "Neckline", p[2], p[4]), at("head", "Head", p[3].p), at("right", "Right shoulder", p[5].p)];
    case "longpos": case "shortpos": return [at("entry", "Entry", a.p), at("stop", "Stop", b.p), at("target", "Target", c.p)];
    case "pricerange": case "both": case "rect": { const [hi, lo] = a.p > b.p ? [a.p, b.p] : [b.p, a.p]; return [at("top", "Top", hi), at("mid", "Middle", (hi + lo) / 2), at("bottom", "Bottom", lo)]; }
    case "rotated": { const o = c.p - (a.p + slope(a, b) * (c.t - a.t)), [lo, hi] = o < 0 ? [o, 0] : [0, o]; return [ln("top", "Top line", shift(a, hi), shift(b, hi)), ln("bottom", "Bottom line", shift(a, lo), shift(b, lo))]; }
    case "daterange": return [{ key: "start", label: "From its start", a: a.t < b.t ? a : b, from: Math.min(a.t, b.t), kind: "time" }, { key: "end", label: "From its end", a: a.t < b.t ? b : a, from: last, kind: "time" }];
    case "profile": { const v = bars && volumeProfile(bars, Math.min(a.t, b.t), last); return v ? [at("poc", "Point of control", v.poc), at("vah", "Value area high", v.high), at("val", "Value area low", v.low)] : []; }
    case "triangle": return [ln("line1", "Side 1", a, b), ln("line2", "Side 2", b, c), ln("line3", "Side 3", a, c)].filter((x) => x.a.t !== x.b!.t);
    default: return [];
  }
}
/** The same lines as text for the rules. */
export function shapeLines(s: Shape, bars?: BarSeries | null): ShapeLine[] {
  return rawLines(s, bars).filter((x) => !x.b || x.a.t !== x.b.t).map((x) => {
    const at = (t: number) => `"${moment(Math.round(t / 60_000) * 60_000)}"`; let def: string;
    if (x.kind === "time") def = `after(${at(x.a.t)})`; else if (x.kind === "avwap") def = `avwap(${at(x.a.t)})`; else if (!x.b) def = `level(${at(x.from)}, ${tidy(x.a.p)})`;
    else { const [a, b] = x.a.t < x.b.t ? [x.a, x.b] : [x.b, x.a]; def = `line(${at(a.t)}, ${tidy(a.p)}, ${at(b.t)}, ${tidy(b.p)}${x.from > b.t ? `, ${at(x.from)}` : ""})`; }
    return { name: x.key ? `${s.ref}_${x.key}` : s.ref, label: x.label, def };
  });
}
/** Top and bottom line, for drawings that enclose something. */
export function shapeEdges(s: Shape, lines: ShapeLine[]): [string, string] | null { const top = lines.find((l) => l.name === `${s.ref}_top`), bottom = lines.find((l) => l.name === `${s.ref}_bottom`); return top && bottom ? [top.name, bottom.name] : null; }
/** Moving or stretching a drawing keeps it in the rules: every one of its lines used there gets its new place. */
export function nameShape(tool: ToolId, others: Pick<Shape, "ref" | "tool">[]): { label: string; ref: string } { const T: Tool = TOOLS[tool], n = Math.max(0, ...others.filter((o) => o.tool === tool).map((o) => Number(/\d+$/.exec(o.ref)?.[0] ?? 0))) + 1; return { label: `${T.name} ${n}`, ref: `${T.ref}${n}` }; }

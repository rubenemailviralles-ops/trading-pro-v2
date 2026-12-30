/**
 * Reads price action strategies told as a series of steps: "4h liquidity sweep, then on 5m wait for a break of structure,
 * enter on the retrace into the fair value gap". Each step has to follow the one before, on its own timeframe.
 * Every definition that the words leave open is listed for the person, never assumed in silence.
 */
import { parse } from "../lang/parser";
import { show } from "../lang/ast";
import { TIMEFRAMES, tfToMs, type Timeframe } from "../types";
import { compile } from "../lang/compile";
import type { Translation } from "./index";

type Kind = "sweep" | "bos" | "ifvg" | "fvg" | "ob" | "eq";
const WORDS: [Kind, RegExp][] = [
  ["ifvg", /\b(?:ifvgs?|inver(?:se|sed|sion|ted)\s+(?:fvgs?|fair\s+value\s+gaps?|gaps?))\b/g],
  ["sweep", /\b(?:(?:liq(?:uidity)?|stop)\s*(?:sweeps?|grabs?|raids?|runs?|hunts?)|sweeps?|swept|sweeping|raids?|raided|(?:takes?|taking|took|grabs?|clears?)\s+(?:out\s+)?(?:the\s+)?(?:(?:buy|sell)[\s-]?side(?:\s+liquidity)?|liquidity|stops|(?:previous\s+|old\s+|asian?\s+|london\s+|session\s+)?(?:highs?|lows?)))\b/g],
  ["bos", /\b(?:bos|mss|msb|cho?ch|(?:breaks?|shifts?)\s+(?:of|in)\s+(?:market\s+)?structure|(?:market\s+)?structure\s+(?:shifts?|breaks?)|change\s+of\s+character)\b/g],
  ["fvg", /\b(?:fvgs?|fair\s+value\s+gaps?|imbalances?)\b/g],
  ["ob", /\b(?:order\s?blocks?|obs?)\b/g],
  ["eq", /\b(?:equilibrium|50\s*%(?=\s*(?:\)|of\s+the|level|retrace|$|[,.;]))|(?:50|fifty)\s+percent\s+(?:retrace\w*|level)|discount|premium)\b/g],
];
const ANY = new RegExp(WORDS.map(([, r]) => r.source).join("|"), "i"), ALONE = /\b(?:sweeps?|swept|liquidity|liq|ifvgs?|fvgs?|fair\s+value|bos|mss|cho?ch|order\s?blocks?|structure|equilibrium|displacement|smc|ict)\b/i;
/** Is this told in the language of liquidity and structure? */
export const isSmart = (text: string): boolean => ALONE.test(text) && ANY.test(tidy(text));

const TF = /\b(\d+)\s*-?\s*(m|h|d)\b/g;
function tidy(text: string): string {
  return text.toLowerCase().replace(/[“”]/g, '"').replace(/[’]/g, "'").replace(/\bafther\b/g, "after").replace(/\bliq(?:uidit|uidty|uity)?\b/g, "liquidity")
    .replace(/\b(\d+)\s*-?\s*(?:min(?:ute|uet|ite|ut|uite)?s?)\b/g, "$1m").replace(/\b(\d+)\s*-?\s*(?:hours?|hrs?|hr)\b/g, "$1h").replace(/\b(?:one|1)[\s-]minute\b/g, "1m").replace(/\bhourly\b/g, "1h").replace(/\bfour[\s-]hour\b/g, "4h").replace(/\bdaily\s+(?=chart|timeframe|tf|candle|swing|sweep)/g, "1d ")
    .replace(/\b([mh])(\d+)\b/g, "$2$1");
}
/** Commas only end a step when a new thought starts after them, and never inside brackets. */
function clauses(text: string): string[] {
  let depth = 0, out = "";
  for (const ch of text) { if (ch === "(") depth++; if (ch === ")") depth = Math.max(0, depth - 1); out += depth && /[,;.]/.test(ch) ? " / " : ch; }
  return out.split(/\n+|[;→]|->|=>|\.(?=\s|$)|\b(?:and\s+)?then\b|\bafter\s+that\b|,\s*(?=(?:and\s+)?(?:risk|stops?\b|sl\b|tp\b|take\s+profit|targets?|only|max|wait|enter|entry|look|on\s+the|trade|move|no\s|avoid|price|go\b|buy|sell|long|short|with\b|if\b|when\b|rsi|ema|we\b|i\b))/).map((x) => x.trim()).filter((x) => /[a-z]/.test(x));
}
/** Ideas the ordinary reader knows. */
const OTHER = /\b(?:rsi|ema|sma|macd|adx|vwap|supertrend|bollinger|volume|engulfing|trend|moving\s+average)\b/;
interface Step { any: { kind: Kind; tf: string | null }[] }

export function smart(typed: string, rest: (text: string) => Translation): (Translation & { tf: Timeframe }) | null {
  if (!isSmart(typed)) return null;
  const text = tidy(typed), said: string[] = [], unread: string[] = [], steps: Step[] = [], left: string[] = [];
  const pools = new Set<string>(), aims = new Set<string>();
  let carry: string | null = null, stopText = "", targetText = "", sweepTf: string | null = null, entryDir = "";
  /** Which highs and lows a phrase names. */
  const levels = (c: string, into: Set<string>, tfs: string[]) => {
    if (/\basian?\b|\btokyo\b/.test(c)) into.add("asia"); if (/\blondon\b/.test(c)) into.add("london"); if (/\bnew\s?york\b|\bny\b/.test(c)) into.add("newyork");
    if (/\bsessions?\b/.test(c) && !/\basian?\b|\blondon\b|\bnew\s?york\b|\bny\b/.test(c)) { into.add("asia"); into.add("london"); }
    if (/\bpd[hl]\b|(?:previous|prior|yesterday'?s?|last)\s+day|\bday(?:'s)?\s+(?:highs?|lows?)|\bdaily\s+(?:highs?|lows?)/.test(c)) into.add("day");
    if (/\bpw[hl]\b|(?:previous|prior|last)\s+week|weekly/.test(c)) into.add("week");
    for (const t of tfs) into.add(t);
  };
  const tfsIn = (c: string) => [...c.matchAll(TF)].map((m) => `${m[1]}${m[2]}`).concat([...c.matchAll(/\b(\d+)\s*\/\s*(\d+)([mhd])\b/g)].map((m) => `${m[1]}${m[3]}`)).filter((t, i, a) => { try { tfToMs(t); } catch { return false; } return a.indexOf(t) === i; });

  for (const c of clauses(text)) {
    const tfs = tfsIn(c), slash = c.replace(/(\d+[mhd])\s*\/\s*(?=\d+[mhd])/g, "$1 ");
    if (/^(?:the\s+)?(?:my\s+)?(?:stops?(?:[\s-]?loss(?:es)?)?|sl)\b(?!\s*hunts?|\s*runs?)/.test(c) || /\bstop[\s-]?loss\b/.test(c)) { stopText = c; continue; }
    if (/^(?:the\s+)?(?:my\s+)?(?:targets?|tp|take[\s-]?profits?|exit)\b/.test(c) || /\btargets?\b|\btake[\s-]?profit\b/.test(c)) { targetText = c; levels(c, aims, tfs); continue; }
    if (/\b(?:mark(?:ing)?|identify|draw|note|map)\b/.test(c) && !/\b(?:sweeps|swept)\b/.test(c)) { levels(slash, pools, tfs); continue; }
    const found: { kind: Kind; at: number; end: number }[] = [];
    let open = c;
    for (const [kind, re] of WORDS) open = open.replace(re, (m, ...a) => { const at = a.at(-2) as number; found.push({ kind, at, end: at + m.length }); return " ".repeat(m.length); });
    found.sort((a, b) => a.at - b.at);
    // A heading, not a rule.
    if (!found.length && !tfs.length && /\b(?:example|sequence|strategy|setup|model|playbook|checklist)\b/.test(c) && !OTHER.test(c)) continue;
    // Other indicators in the same sentence are read by the ordinary reader.
    if (found.length && OTHER.test(open)) for (const part of open.split(/\s+(?:and|with|while|if|when|in)\s+|,|\s\/\s/)) if (OTHER.test(part)) left.push(part.replace(/\b(\d+)\s*(ema|sma)\b(?!\s*(?:cross|is|above|below))/, (m, _n, _k, at: number) => (/above|below|over|under|cross/.test(part.slice(0, at)) ? m : `price above the ${m}`)).trim());
    if (!found.length) { if (tfs.length && !OTHER.test(c)) carry = tfs.at(-1)!; else if (c.split(/\s+/).length > 1) left.push(c); continue; }
    if (/\blongs?\s+only|only\s+(?:long|buy)s?\b/.test(c)) entryDir = "long"; if (/\bshorts?\s+only|only\s+(?:short|sell)s?\b/.test(c)) entryDir = "short";
    let last: { step: Step; end: number } | null = null;
    for (const f of found) {
      // The timeframe named closest to the idea; without one, the last one mentioned goes on.
      const near = [...c.matchAll(TF)].map((m) => ({ t: `${m[1]}${m[2]}`, d: m.index < f.at ? f.at - m.index : (m.index - f.end) * 0.7 })).sort((a, b) => a.d - b.d)[0]?.t ?? null;
      const again = f.kind === "sweep" && steps.some((s) => s.any.some((x) => x.kind === "sweep")), about = /\b(?:after|once|following|if|when|of|below|above|beyond|the)\s+(?:the\s+|a\s+|an\s+|we\s+are\s+thinking\s+)*$/.test(c.slice(0, f.at));
      if (f.kind === "sweep") {
        // "After the sweep" points back at the step before; it is not a second one.
        if (again) continue;
        const named = new Set<string>(); levels(slash, named, []); if (!named.size && near) { named.add(near); sweepTf = near; } named.forEach((x) => pools.add(x));
        steps.unshift({ any: [{ kind: "sweep", tf: near }] }); if (near && !about) carry = near; last = null; continue;
      }
      const tf = near ?? carry; carry = tf;
      const joined = last && /^[\s/,()]*(?:(?:upwards?|downwards?|up|down|bullish|bearish|higher|lower)[\s,]+)?(?:or|\/)[\s/,]*(?:an?\s+|the\s+|on\s+)*(?:bullish\s+|bearish\s+)?(?:\d+[mhd]\s+)?$/.test(c.slice(last.end, f.at)), idea = { kind: f.kind, tf };
      if (joined) last!.step.any.push(idea);
      // "Retrace into the FVG" after an FVG was already named is the same gap.
      else if (steps.at(-1)?.any.some((x) => x.kind === f.kind && x.tf === tf)) { last = { step: steps.at(-1)!, end: f.end }; continue; }
      else {
        // "Enter at the order block after a BOS": the break comes first.
        const step = { any: [idea] }, at = steps.length && last && /\bafter\s+(?:an?\s+|the\s+)?$/.test(c.slice(0, f.at)) ? steps.length - 1 : steps.length;
        steps.splice(at, 0, step); last = { step, end: f.end }; continue;
      }
      last = { step: steps.at(-1)!, end: f.end };
    }
  }
  if (!steps.length) return null;

  // ---------- Which way. Only the steps count: a target at "previous highs" says nothing about shorts.
  const about = clauses(text).filter((c) => !/\b(?:targets?|tp|take[\s-]?profits?|stop[\s-]?loss|sl|mark)\b/.test(c)).join(" . ").replace(/\b(?:highs?\s*(?:\/|and|or|&)\s*lows?|h\/l)\b/g, "").replace(/\bsell[\s-]?side\b/g, "lowside").replace(/\bbuy[\s-]?side\b/g, "highside");
  const wantsLong = /\blows?\b|\blowside\b|\blongs?\b|\bbuys?\b|\bbullish\b|\bupwards?\b/.test(about), wantsShort = /\bhighs?\b|\bhighside\b|\bshorts?\b|\bsells?\b|\bbearish\b|\bdownwards?\b/.test(about);
  const mirrored = /\b(?:vice\s+versa|opposite|both\s+(?:ways|sides|directions)|mirror|example)\b/.test(text);
  let long = entryDir !== "short" && (wantsLong || !wantsShort || mirrored), short = entryDir !== "long" && (wantsShort || !wantsLong || mirrored);
  if (/\blongs?\s+only|only\s+(?:long|buy)s?\b/.test(text)) { long = true; short = false; } if (/\bshorts?\s+only|only\s+(?:short|sell)s?\b/.test(text)) { long = false; short = true; }
  if (long && short && wantsLong !== wantsShort) said.push(`You described the ${wantsLong ? "buy" : "sell"} side. ${wantsLong ? "Sells" : "Buys"} are its mirror image. Add "${wantsLong ? "longs" : "shorts"} only" to leave them out`);
  else if (long !== short) said.push(`Only ${long ? "buys" : "sells"}, because that is the side you described. Add "and the opposite" for both`);
  else if (!wantsLong && steps[0].any[0].kind === "sweep") said.push("A sweep of a low leads to a buy, a sweep of a high to a sell");

  // ---------- Timeframes. The chart is the smallest one named; bigger ones are read from it.
  const named = steps.flatMap((s) => s.any.map((x) => x.tf)).filter((x): x is string => !!x), after = steps.filter((s) => s.any[0].kind !== "sweep").flatMap((s) => s.any.map((x) => x.tf)).filter((x): x is string => !!x);
  let least = named.length ? Math.min(...named.map(tfToMs)) : 5 * 60_000;
  if (!after.length && least > 15 * 60_000) { least = 5 * 60_000; said.push("No entry timeframe was named, so entries are looked for on 5m"); }
  const tf = [...TIMEFRAMES].reverse().find((t) => tfToMs(t) <= least && least % tfToMs(t) === 0) ?? "1m", base = tfToMs(tf);
  const on = (t: string | null) => (t && tfToMs(t) > base ? ` on ${t}` : ""), bars = (t: string | null, k = 60) => Math.min(5000, Math.max(20, Math.round((k * (t ? tfToMs(t) : base)) / base)));
  const deep = Math.min(5000, Math.max(24, Math.round(3_600_000 / base)));

  // ---------- Liquidity: the highs and lows that can be swept or aimed at
  const swept = steps[0].any[0].kind === "sweep";
  if (swept && !pools.size) { pools.add("1h"); pools.add("day"); said.push("Liquidity is the last swing high and low on 1h, plus the previous day's high and low"); }
  const lets = new Map<string, string>(), SES: Record<string, [string, string]> = { asia: ["00:00, 07:00, utc", "Asia"], london: ["08:00, 12:00, london", "London"], newyork: ["08:00, 12:00, newyork", "New York"] };
  const pool = (p: string, high: boolean): string => {
    const side = high ? "high" : "low";
    if (SES[p]) { lets.set(`${p}_${side}`, `range_${side}(${SES[p][0]})`); return `${p}_${side}`; }
    if (p === "day") { lets.set(`yesterday_${side}`, `prev_day_${side}()`); return `yesterday_${side}`; }
    if (p === "week") { lets.set(`week_${side}`, `${side} on 1w`); return `week_${side}`; }
    const t = tfToMs(p) > base ? p : ""; lets.set(`swing_${side}_${t || tf}`, `swing_${side}(3, 3)${t && ` on ${t}`}`); return `swing_${side}_${t || tf}`;
  };
  const drawn = [...pools, ...aims].filter((p) => SES[p]); if (drawn.length) said.push(`Session highs and lows: ${[...new Set(drawn)].map((p) => `${SES[p][1]} ${SES[p][0].replace(/, (\w+)$/, (_m, z: string) => ({ utc: " UTC", london: " London time", newyork: " New York time" })[z]!).replace(", ", " to ")}`).join(", ")}`);
  if ([...pools, ...aims].some((p) => /^\d/.test(p))) said.push("A swing high or low has three lower highs or higher lows on each side, so it counts from three candles later");

  // ---------- The steps
  const seen = new Set<Kind>();
  const side = (up: boolean) => {
    const w = up ? "long" : "short", D = up ? "bull" : "bear", o: string[] = [], put = (n: string, e: string) => { o.push(`${`${w}_${n}`} = ${e}`); return `${w}_${n}`; };
    let start = "", prev = "", ext = "";
    const names = new Map<string, number>(), name = (n: string) => { const k = (names.get(n) ?? 0) + 1; names.set(n, k); return k > 1 ? `${n}${k}` : n; };
    for (const s of steps) {
      const k0 = s.any[0].kind; s.any.forEach((x) => seen.add(x.kind));
      if (k0 === "sweep") { start = prev = put("sweep", [...pools].map((p) => `sweep_${up ? "low" : "high"}(${pool(p, !up)}, ${deep})`).join(" or ")); ext = put("extreme", up ? `lowest_since(${start}, lowest(low, ${deep}))` : `highest_since(${start}, highest(high, ${deep}))`); continue; }
      const wait = bars(s.any[0].tf), event = (x: { kind: Kind; tf: string | null }) => (x.kind === "bos" ? `bos_${up ? "up" : "down"}(2, 2)${on(x.tf)}` : `inverse_fvg_${up ? "up" : "down"}(0.1)${on(x.tf)}`);
      const zones = s.any.filter((x) => x.kind !== "bos" && x.kind !== "ifvg"), events = s.any.filter((x) => x.kind === "bos" || x.kind === "ifvg"), parts: string[] = [];
      if (events.length) parts.push(events.map(event).join(" or "));
      for (const z of zones) {
        if (z.kind === "eq") { if (ext) { const m = put(name("middle"), up ? `(${ext} + highest_since(${start}, high)) / 2` : `(${ext} + lowest_since(${start}, low)) / 2`); parts.push(up ? `low <= ${m}` : `high >= ${m}`); } else { const m = put(name("middle"), `(highest(high, 50) + lowest(low, 50)) / 2`); parts.push(up ? `low <= ${m}` : `high >= ${m}`); } continue; }
        const fn = z.kind === "fvg" ? "fvg" : "ob", arg = z.kind === "fvg" ? "0.1" : "3, 3", top = put(name(z.kind === "fvg" ? "gap_top" : "block_top"), `${D}_${fn}_top(${arg})${on(z.tf)}`), bottom = put(name(z.kind === "fvg" ? "gap_bottom" : "block_bottom"), `${D}_${fn}_bottom(${arg})${on(z.tf)}`);
        const back = up ? `low <= ${top} and close >= ${bottom}` : `high >= ${bottom} and close <= ${top}`;
        if (z.kind === "fvg") {
          const fresh = `new_${D}_fvg(0.1)${on(z.tf)}`;
          // The gap has to be left by the move after the start, not be an old one that happens to be near.
          if (!start) { start = prev = put(name("gap"), fresh); parts.push(back); }
          else { const g = put(name("gap"), `followed(${start}, ${fresh}, ${Math.min(5000, wait * 2)})`); parts.push(zones.length + events.length > 1 ? `(${back} and within(${g}, ${wait * 2 > 5000 ? 5000 : wait * 2})[1])` : `${back} and within(${g}, ${Math.min(5000, wait * 2)})[1]`); }
        } else parts.push(zones.length + events.length > 1 ? `(${back})` : back);
      }
      const both = parts.join(" or ");
      if (!prev) { start = prev = put(name(events.length ? "break" : "zone"), both); continue; }
      prev = put(name(events.length && !zones.length ? (events[0].kind === "bos" ? "break" : "inverse") : "retrace"), `followed(${prev}, ${both}, ${wait})`);
    }
    return { lines: o, start, last: prev, ext };
  };
  const L = long ? side(true) : null, S = short ? side(false) : null;
  if (seen.has("bos")) said.push("A break of structure is a close beyond the last swing point, with two candles either side of it");
  if (seen.has("fvg") || seen.has("ifvg")) said.push("A fair value gap is the space three candles leave open, at least a tenth of the average range. A close through it makes it an inverse gap");
  if (seen.has("ob")) said.push("An order block is the last opposite candle before a break of structure");
  if (swept) said.push(`A sweep dips past the level and closes back within ${deep} candles`);
  if (steps.length > 1) said.push("Each step has 60 candles of its own timeframe to follow the one before. After that the setup is dropped. One setup gives one trade");

  // ---------- Everything else in the description goes through the ordinary reader
  const other = left.join(". "), more = rest([other, /\d/.test(stopText) && !/sweep|extreme|wick/.test(stopText) ? stopText : "", /\d\s*(?:r\b|%|:|to\s)|\brr\b/.test(targetText) ? targetText : ""].filter(Boolean).join(". ") || "risk 1%"), ast = parse(more.script).ast, guess = more.assumptions.some((x) => x.startsWith("No entry rule could be read"));
  unread.push(...more.unread);
  const rule = (d: string) => more.script.split("\n").find((l) => l.startsWith(`${d} `)), plain = (e: Parameters<typeof show>[0]) => { const m = new Map(ast.lets.map((l) => [l.name, l.e])); let s = show(e); for (const [n, x] of [...m].reverse()) s = s.replace(new RegExp(`\\b${n}\\b`, "g"), show(x, 9)); return s; };
  const filter = (up: boolean) => { const e = up ? ast.long : ast.short; return !guess && e ? `\n  and (${plain(e)})` : ""; };

  const gave = !more.assumptions.some((x) => x.startsWith("No stop was described")), out: string[] = [];
  const buffer = "0.1 * atr(14)";
  if (gave && rule("stop")) out.push(rule("stop")!.replace(/\batr14\b/, "atr(14)"));
  else {
    const zoneStop = /fvg|gap|order\s?block|\bob\b/.exec(stopText), kind = zoneStop ? (/fvg|gap/.test(zoneStop[0]) ? "gap" : "block") : null;
    const at = (x: NonNullable<typeof L>, up: boolean) => { const z = kind && x.lines.some((l) => l.startsWith(`${up ? "long" : "short"}_${kind}_`)) ? `${up ? "long" : "short"}_${kind}_${up ? "bottom" : "top"}` : null; return `${z ?? (x.ext || (up ? "lowest(low, 20)" : "highest(high, 20)"))} ${up ? "-" : "+"} ${buffer}`; };
    if (L) out.push(`stop long at ${at(L, true)}`); if (S) out.push(`stop short at ${at(S, false)}`);
    if (!stopText) said.push(swept ? "No stop was given, so it sits just beyond the furthest point of the sweep" : "No stop was given, so it sits beyond the last 20 candles"); else said.push("\"Just beyond\" is a tenth of the average range");
  }
  const pooled = /liquidity|pool|high|low|session|swing/.test(targetText);
  if (rule("target") && !pooled) out.push(rule("target")!);
  else if (pooled || (!targetText && swept)) {
    const all = [...new Set([...(aims.size ? aims : pools), ...pools])], chain = (high: boolean) => { const a = all.map((p) => pool(p, high)); return a.slice(1).reduce((x, y) => `next_${high ? "up" : "down"}(${x}, ${y})`, a[0]); };
    if (L) out.push(`target long at ${chain(true)}`); if (S) out.push(`target short at ${chain(false)}`);
    said.push(`${targetText ? "The" : "No target was given, so the"} target is the nearest of those levels on the other side, however close it is. With none left there, the trade is skipped`);
  } else { out.push("target 2R"); said.push("No target was given, so it is set to 2R"); }
  if (!ast.riskPct || !/risk/.test(text)) said.push("Risk per trade is set to 1% of the account");
  const keep = more.script.split("\n").filter((l) => /^(take|add|breakeven|trail|session|between|avoid|close|max|days|exit after|risk) /.test(l)).map((l) => l.replace(/\batr14\b/g, "atr(14)"));

  const kinds = steps.map((s) => ({ sweep: `${sweepTf ? `${sweepTf} ` : ""}sweep`, bos: "BOS", ifvg: "inverse FVG", fvg: "FVG", ob: "order block", eq: "equilibrium" })[s.any[0].kind]), last = steps.at(-1)!.any[0].tf;
  const title = `${kinds[0][0].toUpperCase()}${kinds[0].slice(1)}${kinds.length > 1 ? ` to ${last && last !== sweepTf ? `${last} ` : ""}${kinds.at(-1)}` : ""}`;
  const script = [`strategy "${title}"`, "", ...[...lets].map(([k, v]) => `${k} = ${v}`), "", ...(L ? [...L.lines, ""] : []), ...(S ? [...S.lines, ""] : []),
    ...(L ? [`long when ${L.start === L.last ? L.last : `first_since(${L.start}, ${L.last})`}${filter(true)}`] : []), ...(S ? [`short when ${S.start === S.last ? S.last : `first_since(${S.start}, ${S.last})`}${filter(false)}`] : []), "", ...out, ...keep].join("\n").replace(/\n{3,}/g, "\n\n") + "\n";
  const check = compile(script); if (!check.ok) said.push(`Line ${check.errors[0].line} needs a look: ${check.errors[0].message}`);
  return { script, assumptions: [...new Set([...said, ...more.assumptions.filter((x) => !/^(No |Risk per|Name)/.test(x))])], unread: [...new Set(unread)], by: "rules", tf };
}

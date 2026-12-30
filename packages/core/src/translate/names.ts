/** What people call the indicators, and how to read a sentence about one. Used by the plain-English reader. */
export interface Named {
  re: string;
  /** The rule text, given the number in front of or behind the name (or its usual setting). */
  text: (n: number) => string; n: number;
  /** For values with their own scale: the middle, so "above 60" on one side is "below 40" on the other. Price lines have none. */
  mid?: number; low?: number; high?: number;
  /** A band has two edges. "Above it" means above the upper one. */
  edges?: [string, string];
  /** Something that points up (above 0) or down. */
  way?: string; pair?: string;
}
const p = (re: string, n: number, text: (n: number) => string, x: Partial<Named> = {}): Named => ({ re, n, text, ...x });
export const NAMED: Named[] = [
  p(String.raw`mich(?:ae|ea)l'?s?'?\s*(?:ema\s*)?(?:bands?|ribbons?|ema|cloud)`, 0, () => "michaels_top()", { edges: ["michaels_top()", "michaels_bottom()"], way: "michaels_trend()" }),
  p(String.raw`(?:ichimoku(?:\s+cloud|\s+kumo)?|kumo|the\s+cloud)`, 0, () => "cloud_top()", { edges: ["cloud_top()", "cloud_bottom()"], way: "ichi_span_a() - ichi_span_b()" }),
  p(String.raw`(?:tenkan(?:[\s-]?sen)?|conversion\s+line)`, 9, (n) => `ichi_conversion(${n})`), p(String.raw`(?:kijun(?:[\s-]?sen)?|base\s+line)`, 26, (n) => `ichi_base(${n})`),
  p(String.raw`(?:hull(?:\s+moving\s+average|\s+ma)?|hma)`, 20, (n) => `hma(close, ${n})`), p("(?:dema|double\\s+ema)", 20, (n) => `dema(close, ${n})`), p("(?:tema|triple\\s+ema)", 20, (n) => `tema(close, ${n})`), p("(?:vwma|volume[\\s-]weighted\\s+moving\\s+average)", 20, (n) => `vwma(close, ${n})`),
  p("(?:smma|smoothed\\s+(?:moving\\s+average|ma))", 20, (n) => `smma(close, ${n})`), p("(?:kama|kaufman\\w*(?:\\s+\\w+){0,3})", 10, (n) => `kama(close, ${n})`), p("alma", 9, (n) => `alma(close, ${n})`), p("(?:lsma|linear\\s+regression(?:\\s+line)?|linreg)", 25, (n) => `lsma(close, ${n})`), p("mcginley(?:\\s+dynamic)?", 14, (n) => `mcginley(close, ${n})`),
  p("(?:parabolic\\s+sar|psar|sar\\b)", 0, () => "psar()"), p("(?:chandelier(?:\\s+exit)?)", 22, (n) => `chandelier_long(${n}, 3)`), p("(?:volatility\\s+stop|vstop)", 20, (n) => `volatility_stop(${n}, 2)`),
  p("(?:(?:upper\\s+)?keltner(?:\\s+channels?|\\s+bands?)?)", 20, (n) => `kc_upper(close, ${n})`, { edges: ["kc_upper(close, #)", "kc_lower(close, #)"] }), p("donchian(?:\\s+channels?)?", 20, (n) => `dc_upper(${n})[1]`, { edges: ["dc_upper(#)[1]", "dc_lower(#)[1]"] }),
  p("(?:pivot(?:\\s+point)?|daily\\s+pivot)", 0, () => "pivot()"), p("r1", 0, () => "pivot_r1()"), p("s1", 0, () => "pivot_s1()"), p("r2", 0, () => "pivot_r2()"), p("s2", 0, () => "pivot_s2()"),
  p("(?:last\\s+|previous\\s+|recent\\s+)?swing\\s+high", 0, () => "swing_high(5, 5)"), p("(?:last\\s+|previous\\s+|recent\\s+)?swing\\s+low", 0, () => "swing_low(5, 5)"),
  p("(?:auto(?:matic)?\\s+)?(?:resistance)(?:\\s+(?:trend\\s?)?line)?", 0, () => "auto_resistance()"), p("(?:auto(?:matic)?\\s+)?(?:support)(?:\\s+(?:trend\\s?)?line)?", 0, () => "auto_support()"),
  p("(?:the\\s+)?twap", 0, () => "twap()"),
  p("(?:stoch(?:astic)?\\s*rsi|stochrsi)", 14, (n) => `stochrsi_k(close, ${n})`, { mid: 50, low: 20, high: 80, pair: "stochrsi_d(close, #)" }), p("(?:stoch(?:astic)?s?(?:\\s+oscillator)?(?:\\s*%?k)?)", 14, (n) => `stoch_k(${n})`, { mid: 50, low: 20, high: 80, pair: "stoch_d(#)" }),
  p("cci", 20, (n) => `cci(hlc3, ${n})`, { mid: 0, low: -100, high: 100 }), p("(?:mfi|money\\s+flow\\s+index)", 14, (n) => `mfi(${n})`, { mid: 50, low: 20, high: 80 }), p("(?:williams\\s*%?\\s*r|%r)", 14, (n) => `williams_r(${n})`, { mid: -50, low: -80, high: -20 }),
  p("(?:awesome\\s+oscillator|\\bao)", 0, () => "ao()", { mid: 0 }), p("(?:cmf|chaikin\\s+money\\s+flow)", 20, (n) => `cmf(${n})`, { mid: 0 }), p("chaikin\\s+oscillator", 0, () => "chaikin_osc()", { mid: 0 }), p("(?:momentum(?:\\s+indicator)?)", 10, (n) => `mom(close, ${n})`, { mid: 0 }), p("(?:roc|rate\\s+of\\s+change)", 10, (n) => `roc(close, ${n})`, { mid: 0 }),
  p("trix", 18, (n) => `trix(close, ${n})`, { mid: 0 }), p("(?:tsi|true\\s+strength(?:\\s+index)?)", 0, () => "tsi()", { mid: 0, pair: "tsi_signal()" }), p("(?:cmo|chande\\s+momentum(?:\\s+oscillator)?)", 9, (n) => `cmo(close, ${n})`, { mid: 0, low: -50, high: 50 }), p("(?:ultimate\\s+oscillator)", 0, () => "uo()", { mid: 50, low: 30, high: 70 }), p("(?:connors\\s+rsi|crsi)", 0, () => "crsi()", { mid: 50, low: 10, high: 90 }),
  p("fisher(?:\\s+transform)?", 9, (n) => `fisher(${n})`, { mid: 0, pair: "fisher_signal(#)" }), p("(?:klinger(?:\\s+oscillator)?)", 0, () => "klinger()", { mid: 0, pair: "klinger_signal()" }), p("(?:kst|know\\s+sure\\s+thing)", 0, () => "kst()", { mid: 0, pair: "kst_signal()" }), p("coppock(?:\\s+curve)?", 0, () => "coppock()", { mid: 0 }), p("ppo", 0, () => "ppo()", { mid: 0, pair: "ppo_signal()" }),
  p("(?:obv|on[\\s-]balance\\s+volume)", 20, () => "obv()", { mid: 0, pair: "ema(obv(), 20)" }), p("aroon(?:\\s+oscillator)?", 14, (n) => `aroon_osc(${n})`, { mid: 0 }), p("(?:balance\\s+of\\s+power|bop)", 14, (n) => `ema(bop(), ${n})`, { mid: 0 }), p("(?:relative\\s+vigor(?:\\s+index)?)", 10, (n) => `vigor(${n})`, { mid: 0, pair: "vigor_signal(#)" }),
  p("vortex", 14, (n) => `vortex_up(${n})`, { mid: 1, pair: "vortex_down(#)" }), p("(?:ease\\s+of\\s+movement|eom)", 14, (n) => `eom(${n})`, { mid: 0 }), p("(?:force\\s+index|elder'?s?\\s+force(?:\\s+index)?)", 13, (n) => `efi(${n})`, { mid: 0 }),
];
/** A drawing on the chart that a description can mention by its name. */
export interface DrawnName { /** Other words for it, understood when only one drawing answers to them. */ also?: string[]; label: string; name: string; def: string; edges?: [string, string] }

/**
 * Scheduled releases that move markets: US rate decisions, jobs and inflation, and the rate decisions
 * of the European Central Bank, the Bank of England and the Bank of Japan.
 *
 * Dates are the published ones, copied on 28 and 29 December 2026 from the official pages:
 *   federalreserve.gov/monetarypolicy/fomccalendars.htm and fomchistorical<year>.htm
 *   bls.gov/bls/news-release/empsit.htm and cpi.htm, and bls.gov/schedule for 2027
 *   ecb.europa.eu/press/govcdec/mopo/<year>, and press/calendars/mgcgc for 2027
 *   bankofengland.co.uk "Monetary Policy Committee dates" releases for each year
 *   boj.or.jp/en/mopo/mpmsche_minu, and its past meetings page
 * Nothing here is estimated. Surprise announcements are left out on purpose: nobody could have avoided
 * them, so avoiding them in a backtest would be cheating. That covers the emergency meetings of 2020, among
 * them the Bank of Japan's of 16 March and 22 May. October 2025 has no US jobs or inflation release because
 * the government shutdown cancelled them, and the Bank of England moved September 2022 by a week.
 */
import { zoneOffset } from "./time";

export type NewsKind = "rates" | "jobs" | "inflation";
export type NewsRegion = "us" | "eu" | "uk" | "jp";
export const REGION_LABEL: Record<NewsRegion, string> = { us: "United States", eu: "Euro area", uk: "United Kingdom", jp: "Japan" };
export interface NewsEvent { t: number; kind: NewsKind; region: NewsRegion; /** End of the possible release window, when no exact time is published. */ until?: number }
const NAMES: Partial<Record<`${NewsRegion}-${NewsKind}`, string>> = { "us-rates": "Fed rate decision", "us-jobs": "US jobs report", "us-inflation": "US inflation (CPI)", "eu-rates": "ECB rate decision", "uk-rates": "Bank of England rate decision", "jp-rates": "Bank of Japan rate decision" };
export const newsName = (e: Pick<NewsEvent, "kind" | "region">) => NAMES[`${e.region}-${e.kind}`]!;

type Rows = Record<number, string>;
/** One entry per year; each date is MMDD. */
const RATES: Rows = {
  2015: "0128 0318 0429 0617 0729 0917 1028 1216", 2016: "0127 0316 0427 0615 0727 0921 1102 1214", 2017: "0201 0315 0503 0614 0726 0920 1101 1213",
  2018: "0131 0321 0502 0613 0801 0926 1108 1219", 2019: "0130 0320 0501 0619 0731 0918 1030 1211", 2020: "0129 0429 0610 0729 0916 1105 1216",
  2021: "0127 0317 0428 0616 0728 0922 1103 1215", 2022: "0126 0316 0504 0615 0727 0921 1102 1214", 2023: "0201 0322 0503 0614 0726 0920 1101 1213",
  2024: "0131 0320 0501 0612 0731 0918 1107 1218", 2025: "0129 0319 0507 0618 0730 0917 1029 1210", 2026: "0128 0318 0429 0617 0729 0916 1028 1209",
  2027: "0127 0317 0428 0609 0728 0915 1027 1117",
};
const JOBS: Rows = {
  2015: "0109 0206 0306 0403 0508 0605 0702 0807 0904 1002 1106 1204", 2016: "0108 0205 0304 0401 0506 0603 0708 0805 0902 1007 1104 1202", 2017: "0106 0203 0310 0407 0505 0602 0707 0804 0901 1006 1103 1208",
  2018: "0105 0202 0309 0406 0504 0601 0706 0803 0907 1005 1102 1207", 2019: "0104 0201 0308 0405 0503 0607 0705 0802 0906 1004 1101 1206", 2020: "0110 0207 0306 0403 0508 0605 0702 0807 0904 1002 1106 1204",
  2021: "0108 0205 0305 0402 0507 0604 0702 0806 0903 1008 1105 1203", 2022: "0107 0204 0304 0401 0506 0603 0708 0805 0902 1007 1104 1202", 2023: "0106 0203 0310 0407 0505 0602 0707 0804 0901 1006 1103 1208",
  2024: "0105 0202 0308 0405 0503 0607 0705 0802 0906 1004 1101 1206", 2025: "0110 0207 0307 0404 0502 0606 0703 0801 0905 1120 1216", 2026: "0109 0211 0306 0403 0508 0605 0702 0807 0904 1002 1106 1204",
  2027: "0108 0205 0305 0402 0507 0604 0702 0806 0903 1008 1105 1203",
};
const INFLATION: Rows = {
  2015: "0116 0226 0324 0417 0522 0618 0717 0819 0916 1015 1117 1215", 2016: "0120 0219 0316 0414 0517 0616 0715 0816 0916 1018 1117 1215", 2017: "0118 0215 0315 0414 0512 0614 0714 0811 0914 1013 1115 1213",
  2018: "0112 0214 0313 0411 0510 0612 0712 0810 0913 1011 1114 1212", 2019: "0111 0213 0312 0410 0510 0612 0711 0813 0912 1010 1113 1211", 2020: "0114 0213 0311 0410 0512 0610 0714 0812 0911 1013 1112 1210",
  2021: "0113 0210 0310 0413 0512 0610 0713 0811 0914 1013 1110 1210", 2022: "0112 0210 0310 0412 0511 0610 0713 0810 0913 1013 1110 1213", 2023: "0112 0214 0314 0412 0510 0613 0712 0810 0913 1012 1114 1212",
  2024: "0111 0213 0312 0410 0515 0612 0711 0814 0911 1010 1113 1211", 2025: "0115 0212 0312 0410 0513 0611 0715 0812 0911 1024 1218", 2026: "0113 0213 0311 0410 0512 0610 0714 0812 0911 1014 1110 1210",
  2027: "0113 0211 0310 0413 0512 0610 0714 0811 0914 1014 1110 1210",
};
const ECB: Rows = {
  2015: "0122 0305 0415 0603 0716 0903 1022 1203", 2016: "0121 0310 0421 0602 0721 0908 1020 1208", 2017: "0119 0309 0427 0608 0720 0907 1026 1214", 2018: "0125 0308 0426 0614 0726 0913 1025 1213",
  2019: "0124 0307 0410 0606 0725 0912 1024 1212", 2020: "0123 0312 0430 0604 0716 0910 1029 1210", 2021: "0121 0311 0422 0610 0722 0909 1028 1216", 2022: "0203 0310 0414 0609 0721 0908 1027 1215",
  2023: "0202 0316 0504 0615 0727 0914 1026 1214", 2024: "0125 0307 0411 0606 0718 0912 1017 1212", 2025: "0130 0306 0417 0605 0724 0911 1030 1218", 2026: "0205 0319 0430 0611 0723 0910 1029 1217",
  2027: "0204 0318 0429 0610 0722 0909 1028 1216",
};
const BOE: Rows = {
  2015: "0108 0205 0305 0409 0511 0604 0709 0806 0910 1008 1105 1210", 2016: "0114 0204 0317 0414 0512 0616 0714 0804 0915 1103 1215", 2017: "0202 0316 0511 0615 0803 0914 1102 1214", 2018: "0208 0322 0510 0621 0802 0913 1101 1220",
  2019: "0207 0321 0502 0620 0801 0919 1107 1219", 2020: "0130 0326 0507 0618 0806 0917 1105 1217", 2021: "0204 0318 0506 0624 0805 0923 1104 1216", 2022: "0203 0317 0505 0616 0804 0922 1103 1215",
  2023: "0202 0323 0511 0622 0803 0921 1102 1214", 2024: "0201 0321 0509 0620 0801 0919 1107 1219", 2025: "0206 0320 0508 0619 0807 0918 1106 1218", 2026: "0205 0319 0430 0618 0730 0917 1105 1217",
  2027: "0204 0318 0429 0617 0729 0916 1104 1216",
};
const BOJ: Rows = {
  2015: "0121 0218 0317 0408 0430 0522 0619 0715 0807 0915 1007 1030 1119 1218", 2016: "0129 0315 0428 0616 0729 0921 1101 1220", 2017: "0131 0316 0427 0616 0720 0921 1031 1221", 2018: "0123 0309 0427 0615 0731 0919 1031 1220",
  2019: "0123 0315 0425 0620 0730 0919 1031 1219", 2020: "0121 0427 0616 0715 0917 1029 1218", 2021: "0121 0319 0427 0618 0716 0922 1028 1217", 2022: "0118 0318 0428 0617 0721 0922 1028 1220",
  2023: "0118 0310 0428 0616 0728 0922 1031 1219", 2024: "0123 0319 0426 0614 0731 0920 1031 1219", 2025: "0124 0319 0501 0617 0731 0919 1030 1219", 2026: "0123 0319 0428 0616 0731 0918 1030 1218",
  2027: "0122 0318 0428 0611 0722 0922 1029 1217",
};

const H = 3_600_000;
/** Offset of the clock each release follows. Frankfurt changes its clocks at the same moment as London. */
const CLOCK: Record<NewsRegion, (t: number) => number> = { us: (t) => zoneOffset("newyork", t), eu: (t) => zoneOffset("london", t) + H, uk: (t) => zoneOffset("london", t), jp: () => 9 * H };
/** Local minutes to UTC. No release falls near a clock change, so the offset at that UTC time of day is the right one. */
const at = (region: NewsRegion, year: number, d: string, minutes: number) => { const local = Date.UTC(year, Number(d.slice(0, 2)) - 1, Number(d.slice(2)), 0, minutes); return local - CLOCK[region](local); };
const build = (rows: Rows, region: NewsRegion, kind: NewsKind, minutes: number | ((year: number, d: string) => number), length = 0) => Object.entries(rows).flatMap(([y, ds]) => ds.split(" ").map((d): NewsEvent => {
  const t = at(region, Number(y), d, typeof minutes === "number" ? minutes : minutes(Number(y), d));
  return { t, kind, region, ...(length && { until: t + length }) };
}));

/**
 * Oldest first. Fed decisions come out at 14:00 New York time and the other US releases at 08:30, the Bank
 * of England's at noon in London. The ECB moved from 13:45 to 14:15 Frankfurt time on 21 July 2022. The Bank
 * of Japan announces when its meeting ends, with no fixed time, so its window is 11:00 to 14:00 in Tokyo.
 */
export const NEWS: readonly NewsEvent[] = [
  ...build(RATES, "us", "rates", 840), ...build(JOBS, "us", "jobs", 510), ...build(INFLATION, "us", "inflation", 510),
  ...build(ECB, "eu", "rates", (y, d) => (y > 2022 || (y === 2022 && d >= "0721") ? 855 : 825)), ...build(BOE, "uk", "rates", 720), ...build(BOJ, "jp", "rates", 660, 3 * H),
].sort((a, b) => a.t - b.t);
/** The stretch of time the calendar covers. Outside it nothing is known, so nothing is avoided. */
export const NEWS_FROM = Date.UTC(2015, 0, 1), NEWS_TO = Date.UTC(2028, 0, 1);

/** US news moves everything. The others are avoided on markets priced in, or built on, their currency. */
export function newsRegions(symbol: string): NewsRegion[] {
  const s = symbol.toUpperCase();
  return ["us", ...(/EUR|DE30|DE40|GER30|GER40|DAX|EU50|EUSTX|STOXX|FRA40|FR40|ESP35|IT40/.test(s) ? ["eu" as const] : []), ...(/GBP|UK100|FTSE/.test(s) ? ["uk" as const] : []), ...(/JPY|JP225|JPN225|NIKKEI|NI225/.test(s) ? ["jp" as const] : [])];
}
const lists = new Map<string, readonly NewsEvent[]>();
export function newsFor(symbol: string): readonly NewsEvent[] {
  const r = newsRegions(symbol), k = r.join();
  let l = lists.get(k);
  if (!l) lists.set(k, (l = NEWS.filter((e) => r.includes(e.region))));
  return l;
}

const from = (t: number, list: readonly NewsEvent[]) => { let lo = 0, hi = list.length; while (lo < hi) { const m = (lo + hi) >> 1; if (list[m].t < t) lo = m + 1; else hi = m; } return lo; };
/** First event at or after a moment. */
export const nextNews = (t: number, list: readonly NewsEvent[] = NEWS): NewsEvent | null => list[from(t, list)] ?? null;
/** Is this moment inside the quiet time around an event? */
export function nearNews(t: number, before: number, after: number, list: readonly NewsEvent[] = NEWS): boolean {
  // A release window can be three hours long, so start that much earlier.
  for (let i = from(t - after - 3 * H, list); i < list.length && list[i].t <= t + before; i++) if ((list[i].until ?? list[i].t) + after >= t) return true;
  return false;
}

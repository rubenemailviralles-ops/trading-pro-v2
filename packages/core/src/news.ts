/**
 * Scheduled US releases that move every major market: Federal Reserve rate decisions, the jobs
 * report and consumer inflation.
 *
 * Dates are the published ones, copied on 28 December 2026 from the official pages:
 *   federalreserve.gov/monetarypolicy/fomccalendars.htm and fomchistorical<year>.htm
 *   bls.gov/bls/news-release/empsit.htm and cpi.htm, and bls.gov/schedule for 2027
 * Nothing here is estimated. Surprise Fed announcements are left out on purpose: nobody could have
 * avoided them, so avoiding them in a backtest would be cheating. October 2025 has no jobs or inflation
 * release because the government shutdown cancelled them.
 */
import { zoneOffset } from "./time";

export type NewsKind = "rates" | "jobs" | "inflation";
export const NEWS_LABEL: Record<NewsKind, string> = { rates: "Fed rate decision", jobs: "US jobs report", inflation: "US inflation (CPI)" };
export interface NewsEvent { t: number; kind: NewsKind }

/** One entry per year; each date is MMDD. */
const RATES: Record<number, string> = {
  2015: "0128 0318 0429 0617 0729 0917 1028 1216", 2016: "0127 0316 0427 0615 0727 0921 1102 1214", 2017: "0201 0315 0503 0614 0726 0920 1101 1213",
  2018: "0131 0321 0502 0613 0801 0926 1108 1219", 2019: "0130 0320 0501 0619 0731 0918 1030 1211", 2020: "0129 0429 0610 0729 0916 1105 1216",
  2021: "0127 0317 0428 0616 0728 0922 1103 1215", 2022: "0126 0316 0504 0615 0727 0921 1102 1214", 2023: "0201 0322 0503 0614 0726 0920 1101 1213",
  2024: "0131 0320 0501 0612 0731 0918 1107 1218", 2025: "0129 0319 0507 0618 0730 0917 1029 1210", 2026: "0128 0318 0429 0617 0729 0916 1028 1209",
  2027: "0127 0317 0428 0609 0728 0915 1027 1117",
};
const JOBS: Record<number, string> = {
  2015: "0109 0206 0306 0403 0508 0605 0702 0807 0904 1002 1106 1204", 2016: "0108 0205 0304 0401 0506 0603 0708 0805 0902 1007 1104 1202", 2017: "0106 0203 0310 0407 0505 0602 0707 0804 0901 1006 1103 1208",
  2018: "0105 0202 0309 0406 0504 0601 0706 0803 0907 1005 1102 1207", 2019: "0104 0201 0308 0405 0503 0607 0705 0802 0906 1004 1101 1206", 2020: "0110 0207 0306 0403 0508 0605 0702 0807 0904 1002 1106 1204",
  2021: "0108 0205 0305 0402 0507 0604 0702 0806 0903 1008 1105 1203", 2022: "0107 0204 0304 0401 0506 0603 0708 0805 0902 1007 1104 1202", 2023: "0106 0203 0310 0407 0505 0602 0707 0804 0901 1006 1103 1208",
  2024: "0105 0202 0308 0405 0503 0607 0705 0802 0906 1004 1101 1206", 2025: "0110 0207 0307 0404 0502 0606 0703 0801 0905 1120 1216", 2026: "0109 0211 0306 0403 0508 0605 0702 0807 0904 1002 1106 1204",
  2027: "0108 0205 0305 0402 0507 0604 0702 0806 0903 1008 1105 1203",
};
const INFLATION: Record<number, string> = {
  2015: "0116 0226 0324 0417 0522 0618 0717 0819 0916 1015 1117 1215", 2016: "0120 0219 0316 0414 0517 0616 0715 0816 0916 1018 1117 1215", 2017: "0118 0215 0315 0414 0512 0614 0714 0811 0914 1013 1115 1213",
  2018: "0112 0214 0313 0411 0510 0612 0712 0810 0913 1011 1114 1212", 2019: "0111 0213 0312 0410 0510 0612 0711 0813 0912 1010 1113 1211", 2020: "0114 0213 0311 0410 0512 0610 0714 0812 0911 1013 1112 1210",
  2021: "0113 0210 0310 0413 0512 0610 0713 0811 0914 1013 1110 1210", 2022: "0112 0210 0310 0412 0511 0610 0713 0810 0913 1013 1110 1213", 2023: "0112 0214 0314 0412 0510 0613 0712 0810 0913 1012 1114 1212",
  2024: "0111 0213 0312 0410 0515 0612 0711 0814 0911 1010 1113 1211", 2025: "0115 0212 0312 0410 0513 0611 0715 0812 0911 1024 1218", 2026: "0113 0213 0311 0410 0512 0610 0714 0812 0911 1014 1110 1210",
  2027: "0113 0211 0310 0413 0512 0610 0714 0811 0914 1014 1110 1210",
};
const at = (year: number, d: string, minutes: number) => {
  const local = Date.UTC(year, Number(d.slice(0, 2)) - 1, Number(d.slice(2)), 0, minutes);
  return local - zoneOffset("newyork", local + 5 * 3_600_000);
};
const build = (rows: Record<number, string>, kind: NewsKind, minutes: number) => Object.entries(rows).flatMap(([y, ds]) => ds.split(" ").map((d): NewsEvent => ({ t: at(Number(y), d, minutes), kind })));

/** Oldest first. Fed decisions come out at 14:00 New York time, the other two at 08:30. */
export const NEWS: readonly NewsEvent[] = [...build(RATES, "rates", 14 * 60), ...build(JOBS, "jobs", 510), ...build(INFLATION, "inflation", 510)].sort((a, b) => a.t - b.t);
/** The stretch of time the calendar covers. Outside it nothing is known, so nothing is avoided. */
export const NEWS_FROM = Date.UTC(2015, 0, 1), NEWS_TO = Date.UTC(2028, 0, 1);

/** First event at or after a moment. */
export function nextNews(t: number): NewsEvent | null {
  let lo = 0, hi = NEWS.length;
  while (lo < hi) { const m = (lo + hi) >> 1; if (NEWS[m].t < t) lo = m + 1; else hi = m; }
  return NEWS[lo] ?? null;
}
/** Is this moment inside the quiet time around an event? */
export function nearNews(t: number, before: number, after: number): boolean {
  const e = nextNews(t - after);
  return e !== null && e.t <= t + before;
}

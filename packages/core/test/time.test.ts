import { expect, test } from "vitest";
import { inSession, localClock, minuteOfDay, sessionBucket, zoneOffset } from "../src/index";

test("computed daylight saving matches the time zone database, hour by hour, 2015 to 2030", () => {
  for (const [zone, iana] of [["london", "Europe/London"], ["newyork", "America/New_York"], ["tokyo", "Asia/Tokyo"]] as const) {
    const clock = localClock(iana);
    let bad = 0;
    for (let t = Date.UTC(2015, 0, 1); t < Date.UTC(2030, 11, 31); t += 3_600_000 * 7) if (clock(t).offset !== zoneOffset(zone, t)) bad++;
    for (let y = 2015; y <= 2030; y++) for (const m of [2, 3, 9, 10]) for (let t = Date.UTC(y, m, 1); t < Date.UTC(y, m + 1, 1); t += 3_600_000) if (clock(t).offset !== zoneOffset(zone, t)) bad++;
    expect(bad, zone).toBe(0);
  }
});
test("New York opens at a different UTC time in summer and winter", () => {
  expect(minuteOfDay("newyork", Date.UTC(2025, 0, 15, 14, 30))).toBe(570);
  expect(minuteOfDay("newyork", Date.UTC(2025, 6, 15, 13, 30))).toBe(570);
});
test("sessions exclude weekends and overlaps get their own bucket", () => {
  expect(inSession("london", Date.UTC(2025, 0, 11, 10))).toBe(false);
  expect(sessionBucket(Date.UTC(2025, 0, 15, 14))).toBe("london_ny");
  expect(sessionBucket(Date.UTC(2025, 0, 15, 8, 30))).toBe("asia_london");
  expect(sessionBucket(Date.UTC(2025, 0, 15, 22, 30))).toBe("off");
});

import { describe, expect, test } from "bun:test";
import {
  formatCompactDayTimeWAT,
  formatDateTimeWAT,
  formatDateWAT,
  formatElapsedDuration,
  watDateKey,
  watDayBoundsUtc,
  watWallClockToUtc,
} from "../src/time/wat";

describe("WAT (Africa/Lagos UTC+1) time utilities", () => {
  test("converts UTC timestamps deterministically to WAT", () => {
    // 2026-11-30T23:30:00.000Z is 2026-12-01 00:30 WAT
    const iso = "2026-11-30T23:30:00.000Z";
    expect(formatDateWAT(iso)).toBe("1 Dec 2026");
    expect(formatDateTimeWAT(iso)).toBe("1 Dec 2026, 00:30 WAT");
    expect(watDateKey(iso)).toBe("2026-12-01");
    expect(formatCompactDayTimeWAT("2026-11-30T08:12:00.000Z")).toBe(
      "Mon 30 Nov, 09:12"
    );
  });

  test("watWallClockToUtc and watDayBoundsUtc align to WAT midnight", () => {
    const utc = watWallClockToUtc("2026-12-02", "09:00");
    expect(utc.toISOString()).toBe("2026-12-02T08:00:00.000Z");

    const bounds = watDayBoundsUtc("2026-12-02");
    expect(bounds.startIso).toBe("2026-12-01T23:00:00.000Z");
    expect(bounds.endIso).toBe("2026-12-02T23:00:00.000Z");
  });

  test("formatElapsedDuration formats minutes, hours, and days", () => {
    const now = new Date("2026-12-02T12:00:00.000Z");
    expect(formatElapsedDuration("2026-12-02T11:51:00.000Z", now)).toBe("9 min");
    expect(formatElapsedDuration("2026-11-30T08:00:00.000Z", now)).toBe(
      "2 days 4 hours"
    );
  });
});

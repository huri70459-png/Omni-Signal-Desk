import { afterEach, describe, expect, it, vi } from "vitest";
import { DAY, HOUR, MINUTE, MONTH, WEEK, YEAR, ageDays, ageMs, dayKey, dayLabel, parseRelative } from "../time";

const NOW = Date.parse("2026-12-06T12:00:00Z");

describe("parseRelative", () => {
  const cases: { text: string; want: number }[] = [
    { text: "Just now", want: NOW },
    { text: "Today, 09:12", want: NOW - 2 * HOUR - 48 * MINUTE },
    { text: "Today", want: NOW - 3 * HOUR },
    { text: "Yesterday, 09:12", want: NOW - DAY - 2 * HOUR - 48 * MINUTE },
    { text: "Yesterday", want: Date.parse("2026-12-05T18:00:00Z") },
    { text: "45m ago", want: NOW - 45 * MINUTE },
    { text: "4h ago", want: NOW - 4 * HOUR },
    { text: "2d ago", want: NOW - 2 * DAY },
    { text: "2 days ago", want: NOW - 2 * DAY },
    { text: "3w ago", want: NOW - 3 * WEEK },
    { text: "2mo ago", want: NOW - 2 * MONTH },
    { text: "1y ago", want: NOW - YEAR },
  ];

  for (const { text, want } of cases) {
    it(`parses ${JSON.stringify(text)}`, () => {
      expect(parseRelative(text, NOW)).toBe(want);
    });
  }

  it("reads an ISO stamp", () => {
    expect(parseRelative("2026-12-01T08:30:00Z", NOW)).toBe(Date.parse("2026-12-01T08:30:00Z"));
  });

  it("falls back to a week ago for an unknown format", () => {
    expect(parseRelative("sometime last spring", NOW)).toBe(NOW - WEEK);
  });
});

describe("ageMs / ageDays", () => {
  it("never returns a negative age", () => {
    expect(ageMs({ updated: "20y ago" }, NOW)).toBeGreaterThanOrEqual(0);
  });

  it("converts hours to days", () => {
    expect(ageDays({ updated: "36h ago" }, NOW)).toBeCloseTo(1.5, 6);
  });

  it("agrees with parseRelative", () => {
    expect(ageMs({ updated: "3w ago" }, NOW)).toBe(3 * WEEK);
  });

  it("prefers the epoch stamp over the label it was rendered from", () => {
    const fixed = { updated: "2d ago", updatedAt: NOW - 2 * DAY };
    expect(ageDays(fixed, NOW)).toBeCloseTo(2, 6);
    expect(ageDays(fixed, NOW + 30 * DAY)).toBeCloseTo(32, 6);
  });
});

// Both cases below are only wrong in a non-UTC zone, so the zone is switched for
// the assertions and restored afterwards (Node honours a runtime TZ change).
describe("local calendar days across DST and non-UTC offsets", () => {
  afterEach(() => vi.unstubAllEnvs());

  it("labels the day after a spring-forward as Yesterday", () => {
    vi.stubEnv("TZ", "America/New_York");
    const now = Date.parse("2026-03-09T12:00:00-04:00");
    expect(dayLabel(Date.parse("2026-03-08T09:00:00-04:00"), now)).toBe("Yesterday");
    expect(dayLabel(Date.parse("2026-03-09T09:00:00-04:00"), now)).toBe("Today");
  });

  it("reads yesterday's clock time across a spring-forward", () => {
    vi.stubEnv("TZ", "America/New_York");
    const now = Date.parse("2026-03-09T12:00:00-04:00");
    expect(parseRelative("Yesterday, 01:30", now)).toBe(Date.parse("2026-03-08T01:30:00-05:00"));
  });

  it("keys local midnight east of UTC to its own local date", () => {
    vi.stubEnv("TZ", "Asia/Kolkata");
    expect(dayKey(new Date(2026, 11, 6, 0, 30).getTime())).toBe("2026-12-06");
    expect(dayKey(new Date(2026, 11, 6, 23, 30).getTime())).toBe("2026-12-06");
  });
});

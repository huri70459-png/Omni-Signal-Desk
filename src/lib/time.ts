/**
 * One relative-time parser and one age function for the whole desk.
 *
 * The vault writes human dates ("Today, 09:12", "2d ago", "3mo ago"). Every
 * module used to carry its own copy of these rules, and two copies disagreed
 * about minutes and about the clock offset inside "Today". They live here now.
 */

export const SECOND = 1_000;
export const MINUTE = 60 * SECOND;
export const HOUR = 60 * MINUTE;
export const DAY = 24 * HOUR;
export const WEEK = 7 * DAY;
export const MONTH = 30 * DAY;
export const YEAR = 365 * DAY;

const UNIT_MS: Record<string, number> = {
  s: SECOND,
  sec: SECOND,
  secs: SECOND,
  second: SECOND,
  seconds: SECOND,
  m: MINUTE,
  min: MINUTE,
  mins: MINUTE,
  minute: MINUTE,
  minutes: MINUTE,
  h: HOUR,
  hr: HOUR,
  hrs: HOUR,
  hour: HOUR,
  hours: HOUR,
  d: DAY,
  day: DAY,
  days: DAY,
  w: WEEK,
  week: WEEK,
  weeks: WEEK,
  mo: MONTH,
  month: MONTH,
  months: MONTH,
  y: YEAR,
  yr: YEAR,
  yrs: YEAR,
  year: YEAR,
  years: YEAR,
};

const ISO = /^\d{4}-\d{2}-\d{2}(?:[t ]\d{2}:\d{2}(?::\d{2})?)?/;

/** 09:12 inside a human date, as a local wall-clock time. */
function clockParts(text: string): { hours: number; minutes: number } | null {
  const match = text.match(/(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (hours > 23 || minutes > 59) return null;
  return { hours, minutes };
}

/**
 * The local wall-clock time `offsetDays` calendar days from `now`, at `clock`
 * if given, else local midnight. Built from calendar fields, never by adding
 * milliseconds: a DST day is 23 or 25 hours long, so `midnight + DAY` and
 * `midnight + 9h12m` both land on the wrong instant around a transition.
 */
function localDay(now: number, offsetDays: number, clock: { hours: number; minutes: number } | null = null): number {
  const base = new Date(now);
  return clock
    ? new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays, clock.hours, clock.minutes).getTime()
    : new Date(base.getFullYear(), base.getMonth(), base.getDate() + offsetDays).getTime();
}

/**
 * Turn the vault's human dates ("Today, 09:12", "Yesterday", "2d ago",
 * "3mo ago") into a timestamp in ms. ISO 8601 strings are read directly.
 * Anything unrecognised falls back to a week ago, matching the old parsers.
 */
export function parseRelative(text: string, now = Date.now()): number {
  const raw = String(text ?? "").trim();
  const lower = raw.toLowerCase();
  if (!lower) return now - WEEK;
  if (lower.startsWith("just now") || lower === "now") return now;
  if (ISO.test(raw)) {
    const parsed = Date.parse(raw.replace(" ", "T"));
    if (Number.isFinite(parsed)) return Math.min(parsed, now);
  }

  const clock = clockParts(lower);
  const midnight = localDay(now, 0);

  if (lower.startsWith("today")) {
    if (clock) return Math.min(localDay(now, 0, clock), now);
    return now - 3 * HOUR;
  }
  if (lower.startsWith("yesterday")) {
    if (clock) return localDay(now, -1, clock);
    return midnight - 6 * HOUR;
  }

  const match = lower.match(/^(\d+)\s*([a-z]+)/);
  if (match && UNIT_MS[match[2]]) return now - Number(match[1]) * UNIT_MS[match[2]];
  return now - WEEK;
}

/** Anything carrying an update time: a Note, or a legacy `{ updated }` object. */
export type Dated = { updatedAt?: number; updated?: string };

/**
 * Epoch ms for when a note was last updated. `updatedAt` is the stored truth;
 * a legacy relative label is parsed exactly once, at the moment it is read, and
 * then frozen into `updatedAt` by `migrateNote`. Never re-parse the label for an
 * age rule: "2d ago" would otherwise still read as two days a month later.
 */
export function updatedAt(note: Dated, now = Date.now()): number {
  if (typeof note.updatedAt === "number" && Number.isFinite(note.updatedAt)) return note.updatedAt;
  return parseRelative(note.updated ?? "", now);
}

/** How long ago the note was updated, clamped at zero. */
export function ageMs(note: Dated, now = Date.now()): number {
  return Math.max(0, now - updatedAt(note, now));
}

/** How old in days, for decay and staleness rules. */
export function ageDays(note: Dated, now = Date.now()): number {
  return ageMs(note, now) / DAY;
}

/**
 * Local midnight `offsetDays` calendar days from `ms` (calendar arithmetic,
 * never `± DAY` — see `localDay`).
 */
export function startOfDay(ms: number): number {
  return localDay(ms, 0);
}

/** The local calendar date as `YYYY-MM-DD`, not the UTC date of local midnight. */
export function dayKey(ms: number): string {
  const date = new Date(ms);
  const month = String(date.getMonth() + 1).padStart(2, "0");
  const day = String(date.getDate()).padStart(2, "0");
  return `${date.getFullYear()}-${month}-${day}`;
}

export function dayLabel(ms: number, now = Date.now()): string {
  const today = localDay(now, 0);
  const day = localDay(ms, 0);
  if (day === today) return "Today";
  if (day === localDay(now, -1)) return "Yesterday";
  return new Date(ms).toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

export function clockLabel(ms: number): string {
  return new Date(ms).toLocaleTimeString(undefined, { hour: "2-digit", minute: "2-digit" });
}

/** The inverse: "2d ago" style, only for older-than-yesterday stamps. */
export function relativeLabel(ms: number, now = Date.now()): string {
  const age = Math.max(0, now - ms);
  if (age < MINUTE) return "Just now";
  if (age < HOUR) return `${Math.max(1, Math.round(age / MINUTE))}m ago`;
  if (age < DAY) return `${Math.round(age / HOUR)}h ago`;
  if (age < WEEK) return `${Math.round(age / DAY)}d ago`;
  if (age < MONTH) return `${Math.round(age / WEEK)}w ago`;
  if (age < YEAR) return `${Math.round(age / MONTH)}mo ago`;
  return `${Math.round(age / YEAR)}y ago`;
}

import { describe, expect, it } from "vitest";
import { migrateNote, migrateNotes, readStamp } from "../migrate";
import { parseMarkdown, serialiseNote } from "../markdown";
import { ageDays, DAY } from "../time";
import type { Note } from "../types";
import { note } from "./fixtures";

const NOW = Date.parse("2026-12-06T12:00:00Z");

/** A note in the old on-disk shape: a relative label and no epoch stamp. */
function legacy(input: Note): Note {
  const { updatedAt, ...rest } = input;
  void updatedAt;
  return rest as Note;
}

describe("readStamp", () => {
  it("keeps ISO 8601 exact", () => {
    expect(readStamp("2026-03-09T04:00:00.000Z", NOW)).toBe(Date.parse("2026-03-09T04:00:00.000Z"));
    expect(readStamp("2026-03-09T09:30:00+05:30", NOW)).toBe(Date.parse("2026-03-09T04:00:00.000Z"));
    expect(readStamp("2026-03-09", NOW)).toBe(Date.parse("2026-03-09T00:00:00Z"));
  });

  it("reads every relative label the old parser accepted, once", () => {
    const labels = ["Just now", "Today", "Today, 09:12", "Yesterday", "Yesterday, 09:12", "2d ago", "3h ago", "3w ago", "3mo ago", "1y ago"];
    for (const label of labels) {
      const stamp = readStamp(label, NOW);
      expect(stamp, label).not.toBeNull();
      expect(Number.isFinite(stamp as number), label).toBe(true);
      expect(stamp as number, label).toBeLessThanOrEqual(NOW);
    }
    expect(readStamp("2d ago", NOW)).toBe(NOW - 2 * DAY);
    expect(readStamp("3w ago", NOW)).toBe(NOW - 21 * DAY);
  });

  it("rejects empty and unparseable values", () => {
    expect(readStamp("", NOW)).toBeNull();
    expect(readStamp(undefined, NOW)).toBeNull();
    expect(readStamp(Number.NaN, NOW)).toBeNull();
  });
});

describe("migrateNote", () => {
  it("freezes a relative label into epoch ms", () => {
    const migrated = migrateNote({ ...legacy(note({ id: "a", title: "A" })), updated: "2d ago" }, NOW);
    expect(migrated.updatedAt).toBe(NOW - 2 * DAY);
    expect(ageDays(migrated, NOW + 30 * DAY)).toBeCloseTo(32, 6);
  });

  it("is idempotent: migrating twice equals migrating once", () => {
    const once = migrateNote({ ...legacy(note({ id: "a", title: "A" })), updated: "2d ago" }, NOW);
    const twice = migrateNote(once, NOW + 10 * DAY);
    expect(twice).toBe(once);
    expect(twice.updatedAt).toBe(once.updatedAt);
  });

  it("prefers the frontmatter stamp over the rendered label", () => {
    const stamped = { ...legacy(note({ id: "a", title: "A" })), updated: "Today, 09:00", meta: { updated: "2026-01-02T03:04:05.000Z" } };
    expect(migrateNote(stamped, NOW).updatedAt).toBe(Date.parse("2026-01-02T03:04:05.000Z"));
  });

  it("returns the same array when nothing needs migrating, so indexes keep reusing", () => {
    const notes = [note({ id: "a", title: "A" }), note({ id: "b", title: "B" })];
    expect(migrateNotes(notes, NOW)).toBe(notes);
  });
});

describe("frontmatter round trip", () => {
  it("writes ISO 8601 and reads back the same instant", () => {
    const source = note({ id: "a", title: "A", updatedAt: NOW, body: ["Alpha body."], raw: "---\ntitle: A\n---\n\nAlpha body.\n" });
    const serialised = serialiseNote(source, [source]);
    expect(serialised).toContain(`updated: ${new Date(NOW).toISOString()}`);
    const reparsed = parseMarkdown("a.md", serialised, NOW, NOW);
    expect(reparsed.updatedAt).toBe(NOW);
    expect(reparsed.meta?.updated).toBeUndefined();
  });

  it("migrates a relative stamp on disk exactly once", () => {
    const file = "---\ntitle: A\nupdated: 2d ago\n---\n\nAlpha body.\n";
    const first = parseMarkdown("a.md", file, NOW, NOW);
    expect(first.updatedAt).toBe(NOW - 2 * DAY);
    expect(serialiseNote(first, [first])).toContain(`updated: ${new Date(NOW - 2 * DAY).toISOString()}`);
  });
});

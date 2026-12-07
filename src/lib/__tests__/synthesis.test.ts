import { describe, expect, it } from "vitest";
import {
  DAY,
  MAX_ACTIVE_PER_DAY,
  MAX_NEW_PER_DAY,
  REVIEW_INTERVALS,
  advanceReview,
  askBrain,
  dueReviews,
  reviewStats,
  seedReview,
  threadOutline,
} from "../synthesis";
import type { ReviewState, Thread } from "../types";
import { note } from "./fixtures";

const NOW = new Date("2026-12-06T12:00:00Z").getTime();

describe("askBrain", () => {
  const strong = note({
    id: "strong",
    title: "Northwind scope note",
    summary: "Scope creep is the risk.",
    body: ["We re-litigated scope twice."],
    type: "client",
  });
  const weak = note({
    id: "weak",
    title: "Cooking ratios",
    summary: "Bread and water.",
    body: ["Scope of a recipe is small."],
  });
  const weakTwin = note({
    id: "weak-twin",
    title: "Cooking ratios",
    summary: "Bread and water.",
    body: ["Scope of a recipe is small."],
  });
  const inboxTwin = note({
    id: "inbox-twin",
    title: "Northwind scope note",
    summary: "Scope creep is the risk.",
    type: "client",
    inbox: true,
  });

  it("ranks the note whose title carries the terms", () => {
    const result = askBrain("scope northwind", [weak, strong]);
    expect(result.passages[0]?.note.id).toBe("strong");
    expect(result.passages.map((p) => p.note.id)).not.toContain("weak");
    expect(result.lead).toContain("One note carries this");
  });

  it("reports terms the vault never mentions", () => {
    const result = askBrain("scope northwind zebra", [strong]);
    expect(result.missing).toEqual(["zebra"]);
    expect(result.terms).toContain("zebra");
  });

  it("demotes inbox notes against an identical filed note", () => {
    const result = askBrain("scope northwind", [inboxTwin, strong]);
    expect(result.passages[0]?.note.id).toBe("strong");
    expect(result.passages[0]?.score).toBeGreaterThan(result.passages[1]?.score ?? 0);
  });

  it("keeps tie order stable", () => {
    const result = askBrain("cooking ratios", [weakTwin, weak]);
    expect(result.passages.map((p) => p.note.id)).toEqual(["weak-twin", "weak"]);
  });

  it("returns an empty answer for an empty question", () => {
    const result = askBrain("   ", [strong]);
    expect(result).toEqual({ question: "", terms: [], missing: [], passages: [], lead: "", topLinked: null });
  });
});

describe("review schedule", () => {
  const entry = { step: 0, due: NOW, reviews: 0 };
  const state: ReviewState = { a: entry };

  it("advances a held note to the next interval", () => {
    const next = advanceReview(state, "a", "true", NOW);
    expect(next.a).toEqual({ step: 1, due: NOW + REVIEW_INTERVALS[1] * DAY, reviews: 1, lastReviewed: NOW });
  });

  it("caps the step at the longest interval", () => {
    let cursor = state;
    for (let i = 0; i < 10; i += 1) cursor = advanceReview(cursor, "a", "true", NOW);
    expect(cursor.a?.step).toBe(REVIEW_INTERVALS.length - 1);
    expect(cursor.a?.due).toBe(NOW + REVIEW_INTERVALS[REVIEW_INTERVALS.length - 1] * DAY);
  });

  it("resets a revised note to one day", () => {
    const next = advanceReview({ a: { ...entry, step: 3, reviews: 4 } }, "a", "revise", NOW);
    expect(next.a).toEqual({ step: 0, due: NOW + DAY, reviews: 5, lastReviewed: NOW });
  });

  it("snoozes without touching the step", () => {
    const next = advanceReview({ a: { ...entry, step: 2, reviews: 2 } }, "a", "snooze", NOW);
    expect(next.a).toEqual({ step: 2, due: NOW + 7 * DAY, reviews: 2 });
  });

  it("leaves unknown notes alone", () => {
    expect(advanceReview(state, "missing", "true", NOW)).toBe(state);
  });

  it("only lists due notes that are still in rotation", () => {
    const notes = [
      note({ id: "a", title: "A" }),
      note({ id: "later", title: "Later" }),
      note({ id: "inbox", title: "Inbox", inbox: true }),
      note({ id: "archived", title: "Archived", path: "archive/old.md" }),
    ];
    const queue: ReviewState = {
      a: { step: 0, due: NOW - DAY, reviews: 0 },
      later: { step: 0, due: NOW + DAY, reviews: 0 },
      inbox: { step: 0, due: NOW - DAY, reviews: 0 },
      archived: { step: 0, due: NOW - DAY, reviews: 0 },
    };
    const due = dueReviews(queue, notes, NOW);
    expect(due.map((d) => d.note.id)).toEqual(["a"]);
    expect(due[0]?.overdueDays).toBe(1);
  });

  it("seeds new notes from their last edit, skipping inbox and archive", () => {
    const notes = [
      note({ id: "old", title: "Old", updated: "2d ago" }),
      note({ id: "inbox", title: "Inbox", inbox: true }),
      note({ id: "archived", title: "Archived", path: "archive/old.md" }),
      note({ id: "known", title: "Known" }),
    ];
    const existing: ReviewState = { known: { step: 2, due: NOW + 5 * DAY, reviews: 1 } };
    const seeded = seedReview(notes, existing, NOW);
    expect(seeded.old).toMatchObject({ step: 0, due: NOW - DAY, reviews: 0, seededAt: NOW });
    expect(seeded.inbox).toBeUndefined();
    expect(seeded.archived).toBeUndefined();
    expect(seeded.known).toBe(existing.known);
  });

  it("paces new cards: eight on the first open, eight more the next day", () => {
    const notes = Array.from({ length: 31 }, (_, index) =>
      note({ id: `n${index}`, title: `Note ${index}`, updated: "Today, 09:00" }),
    );
    const first = seedReview(notes, {}, NOW);
    expect(Object.keys(first)).toHaveLength(MAX_NEW_PER_DAY);
    expect(seedReview(notes, first, NOW + 3_600_000)).toBe(first);
    const nextDay = seedReview(notes, first, NOW + DAY);
    expect(Object.keys(nextDay)).toHaveLength(MAX_NEW_PER_DAY * 2);
  });

  it("hands at most 20 cards a day, oldest first", () => {
    const notes = Array.from({ length: 25 }, (_, index) => note({ id: `n${index}`, title: `Note ${index}` }));
    const queue: ReviewState = Object.fromEntries(
      notes.map((entry, index) => [entry.id, { step: 0, due: NOW - (notes.length - index) * DAY, reviews: 0 }]),
    );
    const due = dueReviews(queue, notes, NOW);
    expect(due).toHaveLength(MAX_ACTIVE_PER_DAY);
    expect(due[0]?.note.id).toBe("n0");
  });

  it("summarises what is due and what was reviewed today", () => {
    const notes = [note({ id: "a", title: "A" }), note({ id: "b", title: "B" })];
    const stats = reviewStats(
      {
        a: { step: 0, due: NOW - DAY, reviews: 1, lastReviewed: NOW - 3_600_000 },
        b: { step: 0, due: NOW + 2 * DAY, reviews: 0 },
      },
      notes,
      NOW,
    );
    expect(stats.dueCount).toBe(1);
    expect(stats.reviewedToday).toBe(1);
    expect(stats.activeCount).toBe(2);
    expect(stats.upcomingWeek).toBe(1);
  });
});

describe("threadOutline", () => {
  it("renders numbered items with links and sources", () => {
    const a = note({ id: "a", title: "A", summary: "First idea.", links: ["b"], path: "notes/a.md" });
    const b = note({ id: "b", title: "B", summary: "Second idea.", path: "notes/b.md" });
    const thread: Thread = {
      id: "t",
      title: "Scope thread",
      question: "Does scope hold?",
      items: ["a", "b", "missing"],
      createdAt: NOW,
      updatedAt: NOW,
    };
    const outline = threadOutline(thread, [a, b]);
    expect(outline).toBe(
      [
        "# Scope thread",
        "",
        "> Does scope hold?",
        "",
        "1. A",
        "   First idea.",
        "   Links: B",
        "   Source: notes/a.md",
        "",
        "2. B",
        "   Second idea.",
        "   Source: notes/b.md",
      ].join("\n"),
    );
  });
});

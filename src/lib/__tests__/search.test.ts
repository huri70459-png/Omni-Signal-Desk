import { describe, expect, it } from "vitest";
import brainJson from "../../../public/brain.json";
import judgedJson from "../../../public/eval/judged-queries.json";
import {
  buildSearchIndex,
  evaluateJudged,
  lexicalOnly,
  ndcgAtK,
  recallAtK,
  searchIndexed,
} from "../search";
import type { Note } from "../types";
import { hydrateIndex, serialiseIndex } from "../indexCache";
import { note } from "./fixtures";

const brain = brainJson as { notes: Note[] };
const judged = judgedJson as unknown as { query: string; relevant: Record<string, number> }[];

describe("hybrid retrieval", () => {
  const index = buildSearchIndex(brain.notes);

  it("ranks the judged set above the lexical-only baseline", () => {
    const report = evaluateJudged(index, brain.notes, judged, 5);
    let ndcg = 0;
    let recall = 0;
    for (const item of judged) {
      const ranked = lexicalOnly(index, brain.notes, item.query, 10);
      ndcg += ndcgAtK(ranked, item.relevant, 5);
      recall += recallAtK(ranked, item.relevant, 5);
    }
    const baseline = { ndcg: ndcg / judged.length, recall: recall / judged.length };
    expect(report.queries).toBe(judged.length);
    expect(report.ndcgAt5).toBeGreaterThan(baseline.ndcg);
    expect(report.recallAt5).toBeGreaterThanOrEqual(baseline.recall);
    expect(report.ndcgAt5).toBeGreaterThan(0.8);
    expect(report.recallAt5).toBeGreaterThan(0.7);
  });

  it("finds an exact phrase with a citation chunk", () => {
    const hits = searchIndexed(index, brain.notes, "markdown over a database", { limit: 3 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].chunk.id).toContain(hits[0].note.id);
    expect(hits[0].score).toBeGreaterThan(0);
  });

  it("returns nothing for a query with no shared or nearby terms", () => {
    const hits = searchIndexed(index, brain.notes, "zzzz qqqq", { limit: 5 });
    expect(hits).toHaveLength(0);
  });

  it("filters by note type", () => {
    const hits = searchIndexed(index, brain.notes, "client retainer", {
      limit: 10,
      types: new Set(["client"]),
    });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.note.type === "client")).toBe(true);
  });
});

describe("incremental indexing", () => {
  it("reuses unchanged notes and rebuilds only the edited one", () => {
    const notes = [
      note({ id: "a", title: "Alpha", body: ["Alpha body about links."] }),
      note({ id: "b", title: "Beta", body: ["Beta body about recall."] }),
    ];
    const first = buildSearchIndex(notes);
    expect(first.incremental.rebuilt).toBe(2);

    const second = buildSearchIndex(notes, first);
    expect(second.incremental.rebuilt).toBe(0);
    expect(second.incremental.reused).toBe(2);

    const edited = [notes[0], { ...notes[1], body: ["Beta body about review queues."] }];
    const third = buildSearchIndex(edited, second);
    expect(third.incremental.rebuilt).toBe(1);
    expect(third.incremental.reused).toBe(1);
    expect(third.byNote.get("b")?.[0].text).toContain("review queues");
  });

  it("survives a serialise/hydrate round trip without re-chunking", () => {
    const notes = [
      note({ id: "a", title: "Alpha", body: ["Alpha body about links."] }),
      note({ id: "b", title: "Beta", body: ["Beta body about recall."] }),
    ];
    const first = buildSearchIndex(notes);
    const hydrated = hydrateIndex(serialiseIndex(first));
    expect(hydrated).not.toBeNull();
    expect(hydrated?.chunks).toHaveLength(first.chunks.length);
    expect(hydrated?.byNote.get("a")?.[0].text).toBe(first.byNote.get("a")?.[0].text);
    const rerun = buildSearchIndex(notes, hydrated ?? undefined);
    expect(rerun.incremental.rebuilt).toBe(0);
    expect(rerun.incremental.reused).toBe(2);
    const hits = searchIndexed(rerun, notes, "links", { limit: 3 });
    expect(hits[0].note.id).toBe("a");
  });
});

describe("relevance metrics", () => {
  it("scores a perfect ranking as 1 and an empty ranking as 0", () => {
    const relevant = { a: 3, b: 2 };
    expect(ndcgAtK(["a", "b"], relevant, 2)).toBeCloseTo(1);
    expect(ndcgAtK([], relevant, 2)).toBe(0);
    expect(recallAtK(["x", "a"], relevant, 2)).toBe(0.5);
    expect(recallAtK(["a", "b"], relevant, 2)).toBe(1);
  });
});

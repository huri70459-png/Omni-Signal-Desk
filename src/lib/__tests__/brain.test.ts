import { afterEach, describe, expect, it, vi } from "vitest";
import {
  buildIndex,
  createCapturedNote,
  loadBrain,
  mergeNotes,
  noteText,
  suggestLinks,
  tokenize,
  typeCounts,
} from "../brain";
import { note } from "./fixtures";

describe("tokenize", () => {
  it("lowercases, drops short words and stopwords", () => {
    expect(tokenize("The APEX client, with scope!")).toEqual(["apex", "client", "scope"]);
  });
});

describe("buildIndex", () => {
  const a = note({ id: "a", title: "A", links: ["b", "c"] });
  const b = note({ id: "b", title: "B", links: ["a", "a"] });
  const c = note({ id: "c", title: "C" });
  const index = buildIndex([a, b, c]);

  it("counts each undirected pair once", () => {
    expect(index.linkCount).toBe(2);
    expect(index.degree.get("a")).toBe(2);
    expect(index.degree.get("b")).toBe(1);
  });

  it("keeps neighbours undirected and backlinks directed", () => {
    expect([...(index.neighbours.get("b") ?? [])]).toEqual(["a"]);
    expect(index.backlinks.get("a")).toEqual(["b"]);
    expect(index.backlinks.get("c")).toEqual(["a"]);
  });

  it("ignores links to missing notes and self links", () => {
    const sparse = buildIndex([note({ id: "x", title: "X", links: ["nope", "x"] })]);
    expect(sparse.linkCount).toBe(0);
    expect(sparse.degree.get("x")).toBe(0);
  });
});

describe("suggestLinks", () => {
  const target = note({
    id: "target",
    title: "Apex intake",
    summary: "scope review for apex",
    type: "client",
    links: ["linked"],
  });
  const strong = note({ id: "strong", title: "Apex scope", type: "client" });
  const alreadyLinked = note({ id: "linked", title: "Apex scope review", type: "client" });
  const unrelated = note({ id: "unrelated", title: "Cooking", type: "content" });
  const router = note({ id: "router", title: "Apex", type: "router" });
  const inboxTwin = note({ id: "inbox-twin", title: "Apex", type: "concept", inbox: true });
  const plainTwin = note({ id: "plain-twin", title: "Apex", type: "concept" });
  const pool = [target, strong, alreadyLinked, unrelated, router, inboxTwin, plainTwin];

  it("ranks the strongest overlap first and drops weak links", () => {
    const result = suggestLinks(target, pool);
    expect(result[0]?.note.id).toBe("strong");
    expect(result.map((s) => s.note.id)).not.toContain("unrelated");
  });

  it("never suggests a note it already links to or itself", () => {
    const ids = suggestLinks(target, pool).map((s) => s.note.id);
    expect(ids).not.toContain("linked");
    expect(ids).not.toContain("target");
  });

  it("demotes inbox candidates against an identical non-inbox note", () => {
    const ids = suggestLinks(target, pool, 6).map((s) => s.note.id);
    expect(ids.indexOf("plain-twin")).toBeLessThan(ids.indexOf("inbox-twin"));
  });

  it("respects the limit", () => {
    expect(suggestLinks(target, pool, 1)).toHaveLength(1);
  });

  it("explains the overlap in the reason", () => {
    const top = suggestLinks(target, pool)[0];
    expect(top?.reason).toMatch(/Shares/);
  });
});

describe("loadBrain skeleton floor", () => {
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  it("paints at 300 ms, not the old 550 ms", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(0);
    vi.stubGlobal("fetch", () =>
      Promise.resolve(new Response(JSON.stringify({ notes: [] }), { status: 200 })),
    );
    let settled = false;
    const pending = loadBrain().then((data) => {
      settled = true;
      return data;
    });
    await vi.advanceTimersByTimeAsync(299);
    expect(settled).toBe(false);
    await vi.advanceTimersByTimeAsync(1);
    const data = await pending;
    expect(settled).toBe(true);
    expect(data.notes).toEqual([]);
  });
});

describe("createCapturedNote", () => {
  afterEach(() => {
    vi.useRealTimers();
  });

  it("creates an inbox note with a dated slug and paragraph body", () => {
    const fixed = new Date("2026-12-06T10:30:00Z");
    vi.useFakeTimers();
    vi.setSystemTime(fixed);
    const captured = createCapturedNote({
      title: "  Apex audit  ",
      body: "First line.\n\nSecond paragraph.",
      type: "client",
    });
    expect(captured.id).toBe(`capture-${fixed.getTime()}`);
    expect(captured.path).toBe("inbox/2026-12-06-apex-audit.md");
    expect(captured.title).toBe("Apex audit");
    expect(captured.inbox).toBe(true);
    expect(captured.body).toEqual(["First line.", "Second paragraph."]);
    expect(captured.summary).toBe("First line.");
  });

  it("falls back to a placeholder summary and slug", () => {
    const captured = createCapturedNote({ title: "???", body: "", type: "concept" });
    expect(captured.summary).toBe("Captured from the desk.");
    expect(captured.path).toMatch(/^inbox\/\d{4}-\d{2}-\d{2}-capture\.md$/);
  });
});

describe("mergeNotes", () => {
  it("keeps seed notes that the stored copy dropped", () => {
    const seed = [note({ id: "a", title: "A" }), note({ id: "b", title: "B" })];
    const stored = [note({ id: "a", title: "A edited" })];
    const merged = mergeNotes(seed, stored);
    expect(merged.map((n) => n.title)).toEqual(["A edited", "B"]);
  });

  it("returns the seed when there is no stored copy", () => {
    const seed = [note({ id: "a", title: "A" })];
    expect(mergeNotes(seed, null)).toBe(seed);
  });
});

describe("helpers", () => {
  it("joins the searchable text of a note", () => {
    const n = note({ id: "a", title: "Title", summary: "Summary", body: ["Body"] });
    expect(noteText(n)).toBe("Title Summary Body");
  });

  it("counts notes per type", () => {
    const counts = typeCounts([
      note({ id: "a", title: "A", type: "client" }),
      note({ id: "b", title: "B", type: "client" }),
      note({ id: "c", title: "C", type: "decision" }),
    ]);
    expect(counts.get("client")).toBe(2);
    expect(counts.get("decision")).toBe(1);
  });
});

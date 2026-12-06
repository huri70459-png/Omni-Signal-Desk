import { describe, expect, it } from "vitest";
import brainJson from "../../../public/brain.json";
import goalsRaw from "../../../public/vault/goals.md?raw";
import { parseGoals } from "../goals";
import { refreshWiki, stalePages } from "../wiki";
import type { Note } from "../types";

const brain = brainJson as { notes: Note[] };
const goals = parseGoals(goalsRaw);
const now = Date.UTC(2026, 11, 6);

describe("wiki compiler", () => {
  it("compiles every page kind from real notes", () => {
    const result = refreshWiki(null, brain.notes, goals, now);
    expect(result.pages.length).toBeGreaterThan(4);
    const kinds = new Set(result.pages.map((page) => page.kind));
    expect(kinds.has("digest")).toBe(true);
    expect(kinds.has("entity")).toBe(true);
    expect(kinds.has("decision")).toBe(true);
    for (const page of result.pages) {
      expect(page.sources.length).toBeGreaterThan(0);
      expect(page.markdown).toContain("---");
      expect(page.markdown).toContain(`# ${page.title}`);
    }
  });

  it("leaves unchanged pages byte-identical on a second pass", () => {
    const first = refreshWiki(null, brain.notes, goals, now);
    const second = refreshWiki(first.pages, brain.notes, goals, now + 60_000);
    expect(second.regenerated).toHaveLength(0);
    expect(second.kept).toBe(first.pages.length);
    expect(second.pages[0].generatedAt).toBe(first.pages[0].generatedAt);
  });

  it("marks a page stale when one of its sources changes, then regenerates it", () => {
    const first = refreshWiki(null, brain.notes, goals, now);
    const page = first.pages.find((entry) => entry.sources.length > 0);
    expect(page).toBeTruthy();
    const changedId = (page as { sources: string[] }).sources[0];
    const edited = brain.notes.map((note) =>
      note.id === changedId
        ? { ...note, body: [...note.body, "A new sentence that is not in the compiled page."] }
        : note,
    );
    const stale = stalePages(first.pages, edited);
    expect(stale.map((entry) => entry.page.id)).toContain((page as { id: string }).id);
    const second = refreshWiki(first.pages, edited, goals, now + 60_000);
    expect(second.regenerated).toContain((page as { id: string }).id);
    expect(stalePages(second.pages, edited)).toHaveLength(0);
  });
});

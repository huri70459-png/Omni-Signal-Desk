import { describe, expect, it } from "vitest";
import brainJson from "../../../public/brain.json";
import goalsRaw from "../../../public/vault/goals.md?raw";
import { parseGoals } from "../goals";
import { linkifyWiki, refreshWiki, stalePages, wikiLinkIndex, wikiSlug } from "../wiki";
import type { Note } from "../types";
import { note } from "./fixtures";

const brain = brainJson as unknown as { notes: Note[] };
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

const linked: Note[] = [
  note({ id: "apex", title: "Apex", type: "client", path: "clients/apex.md" }),
  note({ id: "northwind", title: "Northwind", type: "client", path: "clients/northwind.md" }),
];

describe("wiki links", () => {
  it("renders [[Apex]] as an anchor to that note", () => {
    const segments = linkifyWiki("Hired after the [[Apex]] pilot.", wikiLinkIndex(linked));
    const link = segments.find((segment) => "link" in segment);
    expect(link && "link" in link ? link.link.href : null).toBe("#/note/apex");
    expect(link && "link" in link ? link.link.noteId : null).toBe("apex");
  });

  it("keeps a display label and slugs an unknown target", () => {
    const segments = linkifyWiki("See [[Northwind|the mill account]] and [[Lumen]]", wikiLinkIndex(linked));
    const links = segments.flatMap((segment) => ("link" in segment ? [segment.link] : []));
    expect(links.map((link) => link.label)).toEqual(["the mill account", "Lumen"]);
    expect(links[0].href).toBe("#/note/northwind");
    expect(links[1]).toMatchObject({ noteId: null, slug: "lumen", href: "#/note/lumen" });
  });

  it("slugifies titles and leaves plain text untouched", () => {
    expect(wikiSlug("Apex HVAC — North")).toBe("apex-hvac-north");
    const segments = linkifyWiki("No links here.", wikiLinkIndex(linked));
    expect(segments).toEqual([{ text: "No links here." }]);
  });

  it("never treats a generated page as a link target or a compile source", () => {
    const generated: Note = note({
      id: "generated-digest",
      title: "Digest",
      path: "wiki/digest.md",
      body: ["Compiled output."],
      generated: true,
    });
    const index = wikiLinkIndex([...linked, generated]);
    expect(index.has("digest")).toBe(false);
    expect(linkifyWiki("[[Digest]]", index)[0]).toMatchObject({ link: { noteId: null, href: "#/note/digest" } });

    const result = refreshWiki(null, [...brain.notes, generated], goals, now);
    for (const page of result.pages) expect(page.sources).not.toContain(generated.id);
  });
});

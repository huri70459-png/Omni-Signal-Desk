import { describe, expect, it } from "vitest";
import { renderToStaticMarkup } from "react-dom/server";
import { LibraryView } from "../../components/LibraryView";
import type { Note, NoteType } from "../types";
import { stressNotes } from "./stress";

const note = (over: Partial<Note> = {}): Note => ({
  id: "n1",
  title: "Weekly client review",
  type: "client",
  summary: "What changed for the account this week.",
  body: ["One paragraph."],
  path: "clients/weekly-review.md",
  links: [],
  inbox: false,
  updated: "2026-12-01, 09:00",
  updatedAt: Date.UTC(2026, 11, 1, 9),
  ...over,
});

const ALL_TYPES: NoteType[] = ["router", "concept", "client", "product", "content", "decision", "skill", "file"];

const render = (notes: Note[], filters = new Set<NoteType>(ALL_TYPES)) =>
  renderToStaticMarkup(
    <LibraryView
      notes={notes}
      filters={filters}
      degree={new Map(notes.map((item) => [item.id, 3]))}
      onToggleType={() => {}}
      onResetFilters={() => {}}
      onOpenNote={() => {}}
      onCapture={() => {}}
    />,
  );

describe("LibraryView", () => {
  it("keeps the four-cell desktop header and the two-cell phone header", () => {
    const html = render([note()]);
    expect(html).toContain("grid-cols-[minmax(0,1fr)_auto] gap-3 px-3.5 py-2 md:hidden");
    expect(html).toContain("hidden grid-cols-[minmax(0,1fr)_110px_64px_88px] gap-3 px-4 py-2 md:grid");
    for (const heading of ["Note", "Type", "Links", "Updated"]) {
      expect(html).toContain(`>${heading}</span>`);
    }
  });

  it("renders one row per note inside the notes list", () => {
    const html = render([note(), note({ id: "n2", title: "Decision on pricing", type: "decision" })]);
    expect(html).toContain('aria-label="Notes"');
    expect(html.match(/href="#\/note\//g)).toHaveLength(2);
    expect(html).toContain("Weekly client review");
    expect(html).toContain("Decision on pricing");
  });

  it("hides summaries and type cells below md and keeps link counts", () => {
    const html = render([note({ inbox: true })]);
    expect(html).toContain("hidden truncate text-[11.5px] text-muted md:block");
    expect(html).toContain("hidden md:block");
    expect(html).toContain(">3</span>");
    expect(html).toContain(">inbox</span>");
  });

  it("windows a 2 000-note vault instead of mounting every row", () => {
    const html = render(stressNotes(2000));
    expect(html.match(/href="#\/note\//g)).toHaveLength(150);
    expect(html).toContain("showing 150 of 2000");
    expect(html).toContain("Show 150 more");
  });

  it("shows the empty state when every type is filtered out", () => {
    const html = render([note()], new Set<NoteType>());
    expect(html).toContain("Nothing matches that");
    expect(html).toContain("Every type is filtered out.");
    expect(html).not.toContain('aria-label="Notes"');
  });
});

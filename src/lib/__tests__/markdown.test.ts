import { describe, expect, it } from "vitest";
import {
  basename,
  formatUpdated,
  importMarkdownFiles,
  parseAgainstVault,
  parseMarkdown,
  serialiseNote,
  slugify,
} from "../markdown";
import { note } from "./fixtures";

const NOW = new Date("2026-12-06T12:00:00Z").getTime();

describe("parseMarkdown", () => {
  it("reads frontmatter, keeps unknown keys and drops the H1", () => {
    const parsed = parseMarkdown(
      "decisions/scope.md",
      [
        "---",
        "title: Scope memo",
        "type: decision",
        "summary: Keep it tight.",
        "inbox: true",
        "owner: Apex",
        "---",
        "# Ignored heading",
        "",
        "First paragraph with [[Other Note]].",
        "",
        "Second paragraph.",
      ].join("\n"),
      NOW - 3_600_000,
      NOW,
    );
    expect(parsed.title).toBe("Scope memo");
    expect(parsed.type).toBe("decision");
    expect(parsed.summary).toBe("Keep it tight.");
    expect(parsed.inbox).toBe(true);
    expect(parsed.meta).toEqual({ owner: "Apex" });
    expect(parsed.updated).toBe("1h ago");
    expect(parsed.body).toEqual(["First paragraph with Other Note.", "Second paragraph."]);
  });

  it("infers title, type and inbox from the path", () => {
    const parsed = parseMarkdown("clients/acme-memo.md", "# Acme memo\n\nBody.", NOW, NOW);
    expect(parsed.title).toBe("Acme memo");
    expect(parsed.type).toBe("client");
    expect(parsed.inbox).toBeUndefined();
    expect(parsed.id).toBe("clients-acme-memo");

    const inbox = parseMarkdown("inbox/idea.md", "Just an idea.", NOW, NOW);
    expect(inbox.inbox).toBe(true);
    expect(inbox.title).toBe("idea");
  });

  it("uses the first paragraph as summary when none is declared", () => {
    const parsed = parseMarkdown("notes/a.md", "Only paragraph here.\n\nSecond.", NOW, NOW);
    expect(parsed.summary).toBe("Only paragraph here.");
  });
});

describe("serialiseNote", () => {
  it("writes canonical frontmatter, body and links", () => {
    const other = note({ id: "other", title: "Other Note" });
    const subject = note({
      id: "subject",
      title: "Scope memo",
      type: "decision",
      summary: "Keep it tight.",
      body: ["First paragraph."],
      links: ["other", "missing"],
      meta: { owner: "Apex" },
    });
    const text = serialiseNote(subject, [subject, other]);
    expect(text).toContain("---\ntitle: Scope memo");
    expect(text).toContain("type: decision");
    expect(text).toContain("summary: Keep it tight.");
    expect(text).toContain("owner: Apex");
    expect(text).toContain("# Scope memo");
    expect(text).toContain("First paragraph.");
    expect(text).toContain("## Links\n\n- [[Other Note]]");
    expect(text).not.toContain("missing");
    expect(text.endsWith("\n")).toBe(true);
  });

  it("round-trips title, type, summary, meta and body", () => {
    const other = note({ id: "other", title: "Other Note" });
    const subject = note({
      id: "subject",
      title: "Scope memo",
      type: "decision",
      summary: "Keep it tight.",
      body: ["First paragraph."],
      links: ["other"],
      meta: { owner: "Apex" },
    });
    const parsed = parseMarkdown("decisions/scope.md", serialiseNote(subject, [subject, other]), NOW, NOW);
    expect(parsed.title).toBe("Scope memo");
    expect(parsed.type).toBe("decision");
    expect(parsed.summary).toBe("Keep it tight.");
    expect(parsed.meta).toEqual({ owner: "Apex" });
    expect(parsed.body).toEqual(["First paragraph."]);
  });
});

describe("importMarkdownFiles", () => {
  const files = [
    { path: "Apex Note.md", text: "# Apex Note\n\nBody.", lastModified: NOW },
    { path: "other.md", text: "Links to [[Apex Note]] and [[ghost]].", lastModified: NOW },
    { path: "clients/acme.md", text: "See [[other]].", lastModified: NOW },
    { path: "notes.txt", text: "not markdown", lastModified: NOW },
    { path: "empty.md", text: "   ", lastModified: NOW },
  ];

  it("resolves wiki links by title and file name", () => {
    const result = importMarkdownFiles(files, NOW);
    const other = result.notes.find((n) => n.path === "other.md");
    const acme = result.notes.find((n) => n.path === "clients/acme.md");
    expect(other?.links).toHaveLength(1);
    expect(other?.links[0]).toBe("apex-note");
    expect(acme?.links).toEqual(["other"]);
  });

  it("reports unresolved links and skipped files", () => {
    const result = importMarkdownFiles(files, NOW);
    expect(result.files).toBe(3);
    expect(result.unresolved).toEqual([{ from: "other.md", target: "ghost" }]);
    expect(result.issues.map((i) => i.path)).toEqual(["notes.txt", "empty.md"]);
  });
});

describe("parseAgainstVault", () => {
  it("resolves links against the loaded notes", () => {
    const vault = [note({ id: "apex", title: "Apex HVAC", path: "clients/apex.md" })];
    const parsed = parseAgainstVault("inbox/new.md", "See [[Apex HVAC]].", NOW, vault, NOW);
    expect(parsed.links).toEqual(["apex"]);
  });
});

describe("formatting helpers", () => {
  it("formats elapsed time in readable buckets", () => {
    expect(formatUpdated(NOW - 1000, NOW)).toBe("Just now");
    expect(formatUpdated(NOW - 3 * 3_600_000, NOW)).toBe("3h ago");
    expect(formatUpdated(NOW - 86_400_000, NOW)).toBe("Yesterday");
    expect(formatUpdated(NOW - 3 * 86_400_000, NOW)).toBe("3d ago");
    expect(formatUpdated(NOW - 70 * 86_400_000, NOW)).toBe("2mo ago");
  });

  it("slugifies paths and file names", () => {
    expect(slugify("Clients/Acme Memo.md")).toBe("clients-acme-memo");
    expect(slugify("???")).toBe("note");
    expect(basename("a/b/c.md")).toBe("c.md");
  });
});

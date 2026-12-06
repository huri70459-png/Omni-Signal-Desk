import { describe, expect, it } from "vitest";
import { importMarkdownFiles, type RawFile } from "../markdown";

function files(): RawFile[] {
  return [
    { path: "decisions/scope.md", text: "# Scope\n\nOne.\n", lastModified: 1 },
    { path: "clients/scope.md", text: "# Scope\n\nTwo.\n", lastModified: 1 },
    { path: "inbox/linker.md", text: "# Linker\n\nSee [[Scope]].\n", lastModified: 1 },
  ];
}

describe("P0-07 duplicate titles", () => {
  it("resolves the same way whatever the file order", () => {
    const forward = importMarkdownFiles(files(), 5);
    const reverse = importMarkdownFiles([...files()].reverse(), 5);
    const shape = (result: ReturnType<typeof importMarkdownFiles>) =>
      result.notes
        .map((note) => `${note.path}:${note.id}:${note.links.join(",")}:${note.ambiguous ? "ambiguous" : "clear"}`)
        .sort();
    expect(shape(forward)).toEqual(shape(reverse));
  });

  it("flags the linking note ambiguous instead of guessing", () => {
    const result = importMarkdownFiles(files(), 5);
    const linker = result.notes.find((note) => note.path === "inbox/linker.md");
    expect(linker?.links).toEqual([]);
    expect(linker?.ambiguous).toBe(true);
  });

  it("still links a unique title", () => {
    const result = importMarkdownFiles(
      [
        { path: "a/unique.md", text: "# Unique\n", lastModified: 1 },
        { path: "b/other.md", text: "# Other\n\nSee [[Unique]].\n", lastModified: 1 },
      ],
      5,
    );
    const other = result.notes.find((note) => note.path === "b/other.md");
    expect(other?.links).toHaveLength(1);
    expect(other?.ambiguous).toBeUndefined();
  });

  it("resolves same-directory first and flags only a real tie", () => {
    const result = importMarkdownFiles(
      [
        { path: "a/Notes.md", text: "# Notes\n\nA.\n", lastModified: 1 },
        { path: "b/Notes.md", text: "# Notes\n\nB.\n", lastModified: 1 },
        { path: "a/x.md", text: "# X\n\nSee [[Notes]].\n", lastModified: 1 },
        { path: "root.md", text: "# Root\n\nSee [[Notes]].\n", lastModified: 1 },
      ],
      5,
    );
    const x = result.notes.find((note) => note.path === "a/x.md");
    const aNotes = result.notes.find((note) => note.path === "a/Notes.md")!;
    expect(x?.links).toEqual([aNotes.id]);
    expect(x?.ambiguous).toBeUndefined();
    const root = result.notes.find((note) => note.path === "root.md");
    expect(root?.ambiguous).toBe(true);
  });
});

import { describe, expect, it } from "vitest";
import { collapseDiff, diffCounts, diffLines } from "../diff";

describe("diffLines", () => {
  it("marks a deleted line and keeps the rest aligned", () => {
    const rows = diffLines("alpha\nbeta\ngamma", "alpha\ngamma");
    expect(rows.map((r) => [r.kind, r.text])).toEqual([
      ["same", "alpha"],
      ["remove", "beta"],
      ["same", "gamma"],
    ]);
    expect(rows[1]).toMatchObject({ left: 2, right: null });
    expect(rows[2]).toMatchObject({ left: 3, right: 2 });
  });

  it("marks added and changed lines with both line numbers", () => {
    const rows = diffLines("alpha\nbeta", "alpha\nbeta prime\ndelta");
    expect(diffCounts(rows)).toEqual({ added: 2, removed: 1 });
    expect(rows.at(-1)).toMatchObject({ kind: "add", right: 3 });
  });

  it("treats an empty side as all add or all remove", () => {
    expect(diffCounts(diffLines("", "one\ntwo"))).toEqual({ added: 2, removed: 0 });
    expect(diffCounts(diffLines("one\ntwo", ""))).toEqual({ added: 0, removed: 2 });
  });

  it("returns nothing for identical text", () => {
    const rows = diffLines("same\ntext\n", "same\ntext");
    expect(rows.every((r) => r.kind === "same")).toBe(true);
    expect(diffCounts(rows)).toEqual({ added: 0, removed: 0 });
  });
});

describe("collapseDiff", () => {
  const lines = Array.from({ length: 20 }, (_, i) => `line ${i}`);
  const changed = lines.map((line, i) => (i === 10 ? "line 10 edited" : line));
  const rows = diffLines(lines.join("\n"), changed.join("\n"));

  it("keeps context around a change and folds the rest into gaps", () => {
    const items = collapseDiff(rows, 1);
    const kept = items.filter((item) => item.kind !== "gap").length;
    const hidden = items.reduce((sum, item) => sum + (item.kind === "gap" ? item.count : 0), 0);
    expect(kept).toBe(4);
    expect(hidden + kept).toBe(rows.length);
    expect(items[0]).toEqual({ kind: "gap", count: 9 });
    expect(items.at(-1)?.kind).toBe("gap");
  });

  it("returns every row when there are no changes", () => {
    const plain = diffLines("a\nb", "a\nb");
    expect(collapseDiff(plain, 2)).toEqual(plain);
  });

  it("keeps the whole file when it is shorter than the context", () => {
    const tiny = diffLines("a\nb\nc", "a\nB\nc");
    expect(collapseDiff(tiny, 3).some((item) => item.kind === "gap")).toBe(false);
  });
});

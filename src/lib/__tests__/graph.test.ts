import { describe, expect, it } from "vitest";
import {
  buildGraph,
  depthSet,
  detectCommunities,
  explainPath,
  fitTransform,
  heatColor,
  nodeRadius,
  shortestPath,
  truncate,
  withinDays,
} from "../graph";
import { note } from "./fixtures";

const a = note({ id: "a", title: "A", links: ["b", "c"] });
const b = note({ id: "b", title: "B", links: ["a"] });
const c = note({ id: "c", title: "C", links: ["d"] });
const d = note({ id: "d", title: "D" });

describe("buildGraph", () => {
  const model = buildGraph([a, b, c, d]);

  it("collapses reciprocal links into one edge", () => {
    expect(model.linkCount).toBe(3);
    expect(model.edges.map((e) => `${e.a}~${e.b}`)).toEqual(["a~b", "a~c", "c~d"]);
  });

  it("keeps adjacency symmetric and degree correct", () => {
    expect([...(model.adjacency.get("a") ?? [])].sort()).toEqual(["b", "c"]);
    expect(model.byId.get("a")?.degree).toBe(2);
    expect(model.maxDegree).toBe(2);
  });

  it("ignores links to missing notes and self links", () => {
    const sparse = buildGraph([note({ id: "x", title: "X", links: ["x", "ghost"] })]);
    expect(sparse.linkCount).toBe(0);
    expect(sparse.maxDegree).toBe(0);
  });

  it("sizes nodes from degree with a cap", () => {
    expect(nodeRadius(0)).toBe(8);
    expect(nodeRadius(4)).toBeCloseTo(17.2, 1);
    expect(nodeRadius(10_000)).toBe(28);
  });
});

describe("depthSet", () => {
  const adjacency = new Map([
    ["a", new Set(["b"])],
    ["b", new Set(["a", "c"])],
    ["c", new Set(["b", "d"])],
    ["d", new Set(["c"])],
  ]);

  it("walks out to the requested depth", () => {
    expect([...depthSet(adjacency, "a", 0)]).toEqual(["a"]);
    expect([...depthSet(adjacency, "a", 1)].sort()).toEqual(["a", "b"]);
    expect([...depthSet(adjacency, "a", 2)].sort()).toEqual(["a", "b", "c"]);
  });

  it("stops at the graph edge", () => {
    expect(depthSet(adjacency, "a", 99).size).toBe(4);
  });
});

describe("shortestPath", () => {
  const adjacency = new Map([
    ["a", new Set(["b"])],
    ["b", new Set(["a", "c"])],
    ["c", new Set(["b"])],
    ["d", new Set<string>()],
  ]);

  it("finds the connecting path", () => {
    expect(shortestPath(adjacency, "a", "c")).toEqual(["a", "b", "c"]);
  });

  it("handles the trivial and disconnected cases", () => {
    expect(shortestPath(adjacency, "a", "a")).toEqual(["a"]);
    expect(shortestPath(adjacency, "a", "d")).toBeNull();
    expect(shortestPath(adjacency, "a", "missing")).toBeNull();
  });
});

describe("fitTransform", () => {
  it("returns identity for an empty workspace", () => {
    expect(fitTransform([], 800, 600)).toEqual({ k: 1, x: 0, y: 0 });
  });

  it("fits a spread of nodes inside the viewport and clamps zoom", () => {
    const fit = fitTransform(
      [
        { x: 0, y: 0, r: 10 },
        { x: 1000, y: 1000, r: 10 },
      ],
      800,
      600,
    );
    expect(fit.k).toBeGreaterThanOrEqual(0.4);
    expect(fit.k).toBeLessThanOrEqual(1.55);
    expect(fit.k).toBeCloseTo(0.43, 2);
  });

  it("never zooms past the upper clamp for a tiny cluster", () => {
    expect(fitTransform([{ x: 0, y: 0, r: 1 }], 1200, 900).k).toBe(1.55);
  });
});

describe("heatColor", () => {
  it("clamps the ratio and always returns a colour", () => {
    expect(heatColor(-1)).toBe(heatColor(0));
    expect(heatColor(2)).toBe(heatColor(1));
    expect(heatColor(0.5)).toMatch(/^hsl\(/);
  });
});

describe("truncate", () => {
  it("adds an ellipsis only when the text is too long", () => {
    expect(truncate("short", 10)).toBe("short");
    expect(truncate("a much longer label", 6)).toBe("a muc…");
  });
});

describe("communities, time and path reading", () => {
  const chain = [
    note({ id: "a", title: "Alpha roadmap", links: ["b"] }),
    note({ id: "b", title: "Beta bridge", links: ["c"] }),
    note({ id: "c", title: "Roadmap recap" }),
  ];

  it("assigns every node to exactly one community", () => {
    const model = buildGraph(chain);
    const { byNote, list } = detectCommunities(model);
    expect(byNote.size).toBe(chain.length);
    const seen = new Set([...byNote.values()]);
    expect(seen.size).toBe(list.length);
    expect(list.reduce((sum, community) => sum + community.size, 0)).toBe(chain.length);
  });

  it("filters notes by a recency window without touching the source list", () => {
    const now = Date.UTC(2026, 11, 6);
    const notes = [
      note({ id: "fresh", title: "Fresh", updated: "Today" }),
      note({ id: "old", title: "Old", updated: "120d ago" }),
    ];
    expect(withinDays(notes, 0, now)).toHaveLength(2);
    expect(withinDays(notes, 30, now).map((entry) => entry.id)).toEqual(["fresh"]);
  });

  it("reads each hop's direction from the links", () => {
    const model = buildGraph(chain);
    const steps = explainPath(model, ["a", "b", "c"]);
    expect(steps).toHaveLength(2);
    expect(steps[0].relation).toBe("outgoing");
    expect(steps[1].label).toBe("links to");
  });

  it("adds inferred edges only when asked", () => {
    const plain = buildGraph(chain);
    const inferred = buildGraph(chain, { infer: true });
    expect(plain.edges.every((edge) => edge.kind === "explicit")).toBe(true);
    expect(inferred.edges.some((edge) => edge.kind === "inferred")).toBe(true);
  });
});

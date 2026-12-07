import { describe, expect, it } from "vitest";
import {
  buildGraph,
  buildSceneModel,
  capGraphModel,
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
import type { SceneNode } from "../graph";
import type { NoteType } from "../types";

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

describe("buildSceneModel", () => {
  const model = buildGraph([
    note({ id: "a", title: "Alpha roadmap for the quarter", links: ["b"] }),
    note({ id: "b", title: "Beta bridge" }),
  ]);
  const forces = { repel: 1, linkDistance: 80, gravity: 0.1 };

  it("gives both renderers one node set with both coordinate spaces", () => {
    const scene = buildSceneModel(model, { width: 640, height: 480, forces });
    expect(scene.nodes.map((node) => node.id).sort()).toEqual(["a", "b"]);
    for (const node of scene.nodes) {
      expect(Number.isFinite(node.x) && Number.isFinite(node.y)).toBe(true);
      expect(Number.isFinite(node.world.x) && Number.isFinite(node.world.y) && Number.isFinite(node.world.z)).toBe(
        true,
      );
      expect(node.r).toBeGreaterThan(0);
    }
    expect(scene.stats.nodes).toBe(2);
    expect(scene.stats.edges).toBe(1);
    expect(scene.bounds.maxX).toBeGreaterThanOrEqual(scene.bounds.minX);
    expect(scene.depth.maxZ).toBeGreaterThanOrEqual(scene.depth.minZ);
  });

  it("resolves edge endpoints to scene nodes and measures both lengths", () => {
    const scene = buildSceneModel(model, { width: 640, height: 480, forces });
    const [edge] = scene.edges;
    expect(edge.from).toBe(scene.byId.get(edge.a));
    expect(edge.to).toBe(scene.byId.get(edge.b));
    expect(edge.length).toBeGreaterThan(0);
    expect(edge.worldLength).toBeGreaterThan(0);
  });

  it("cuts labels once, so 2D and 3D cannot drift", () => {
    const scene = buildSceneModel(model, { width: 640, height: 480, forces, labelMax: 10 });
    const alpha = scene.byId.get("a");
    expect(alpha?.label).toBe("Alpha roa…");
    expect(scene.stats.labelMax).toBe(10);
  });

  it("skips the 3D projection when asked and stays deterministic", () => {
    const flat = buildSceneModel(model, { width: 640, height: 480, forces, project3d: false });
    expect(flat.nodes.every((node) => node.world.z === 0)).toBe(true);
    const first = buildSceneModel(model, { width: 640, height: 480, forces });
    const second = buildSceneModel(model, { width: 640, height: 480, forces });
    expect(second.nodes.map((node) => [node.x, node.y])).toEqual(first.nodes.map((node) => [node.x, node.y]));
  });

  it("returns zeroed bounds for an empty graph", () => {
    const empty = buildSceneModel(buildGraph([]), { width: 640, height: 480, forces });
    expect(empty.nodes).toHaveLength(0);
    expect(empty.bounds).toEqual({ minX: 0, maxX: 0, minY: 0, maxY: 0 });
    expect(empty.depth).toEqual({ minZ: 0, maxZ: 0 });
  });
});

describe("capGraphModel", () => {
  const star = note({ id: "hub", title: "Hub", links: ["n1", "n2", "n3"] });
  const leaves = [1, 2, 3].map((index) => note({ id: `n${index}`, title: `Node ${index}`, links: ["hub"] }));
  const model = buildGraph([star, ...leaves]);

  it("returns the same model when it already fits", () => {
    const result = capGraphModel(model, 10);
    expect(result.model).toBe(model);
    expect(result.hidden).toBe(0);
    expect(result.total).toBe(4);
  });

  it("keeps the highest-degree nodes and drops dangling edges", () => {
    const result = capGraphModel(model, 2);
    expect(result.model.nodes.map((node) => node.id).sort()).toEqual(["hub", "n1"]);
    expect(result.model.edges.map((edge) => `${edge.a}~${edge.b}`)).toEqual(["hub~n1"]);
    expect(result.hidden).toBe(2);
  });

  it("recomputes degree inside the drawn model", () => {
    const result = capGraphModel(model, 2);
    expect(result.model.byId.get("n1")?.degree).toBe(1);
    expect(result.model.byId.get("hub")?.degree).toBe(1);
    expect(result.model.maxDegree).toBe(1);
    expect(result.model.adjacency.get("n2")).toBeUndefined();
  });

  it("always draws pinned ids even below the cap", () => {
    const result = capGraphModel(model, 2, ["n3"]);
    const ids = result.model.nodes.map((node) => node.id);
    expect(ids).toContain("n3");
    expect(ids).toHaveLength(2);
  });

  it("is deterministic for equal degrees", () => {
    const tied = buildGraph([
      note({ id: "z", title: "Zulu" }),
      note({ id: "y", title: "Yankee" }),
      note({ id: "x", title: "Xray" }),
    ]);
    expect(capGraphModel(tied, 2).model.nodes.map((node) => node.note.title)).toEqual(["Xray", "Yankee"]);
    expect(capGraphModel(tied, 2).model.nodes.map((node) => node.note.title)).toEqual(["Xray", "Yankee"]);
  });
});

describe("2D and 3D read the same graph (P5-06)", () => {
  const forces = { repel: -240, linkDistance: 90, gravity: 0.08 };
  const allTypes: NoteType[] = ["router", "concept", "client", "product", "content", "decision", "skill", "file"];
  const model = buildGraph([
    note({ id: "hub", title: "Hub", type: "concept", links: ["a", "b", "c"] }),
    note({ id: "a", title: "Alpha", type: "client", links: ["hub"] }),
    note({ id: "b", title: "Beta", type: "decision", links: ["hub", "c"] }),
    note({ id: "c", title: "Gamma", type: "skill", links: ["b"] }),
    note({ id: "d", title: "Delta", type: "file" }),
  ]);

  const scene2d = buildSceneModel(model, { width: 800, height: 600, forces, project3d: false });
  const scene3d = buildSceneModel(model, { width: 0, height: 0, forces });

  type State = {
    filters: Set<NoteType>;
    isolate: boolean;
    depth: number;
    query: string;
    selected: string | null;
  };

  const states: [string, State][] = [
    ["every type, nothing selected", { filters: new Set(allTypes), isolate: false, depth: 2, query: "", selected: null }],
    ["one type switched off", { filters: new Set(allTypes.filter((type) => type !== "client")), isolate: false, depth: 2, query: "", selected: null }],
    ["isolated at depth 1", { filters: new Set(allTypes), isolate: true, depth: 1, query: "", selected: "hub" }],
    ["isolated at depth 2", { filters: new Set(allTypes), isolate: true, depth: 2, query: "", selected: "c" }],
    ["query only dims", { filters: new Set(allTypes), isolate: false, depth: 2, query: "gamma", selected: null }],
  ];

  // The rule both renderers implement: a node is visible when its type is on
  // and, while isolating, it is inside the depth scope of the selection. An
  // edge is visible when both endpoints are. A query only dims, never hides.
  const visibleWith = (rule: (node: SceneNode, state: State, scope: Set<string> | null) => boolean) =>
    (_name: string, state: State) => {
      const scope = state.selected ? depthSet(model.adjacency, state.selected, Math.max(1, state.depth)) : null;
      const ids = new Set(scene2d.nodes.filter((node) => rule(node, state, scope)).map((node) => node.id));
      const edges = model.edges
        .filter((edge) => ids.has(edge.a) && ids.has(edge.b))
        .map((edge) => [edge.a, edge.b].sort().join("~"))
        .sort();
      return { ids: [...ids].sort(), edges };
    };

  const componentRule = (node: SceneNode, state: State, scope: Set<string> | null): boolean =>
    state.filters.has(node.note.type) && !(state.isolate && scope !== null && !scope.has(node.id));

  const genuine = visibleWith(componentRule);

  it("builds identical nodes and edges for the 2D and 3D option sets", () => {
    expect(scene3d.nodes.map((node) => node.id).sort()).toEqual(scene2d.nodes.map((node) => node.id).sort());
    expect(scene3d.edges.map((edge) => [edge.a, edge.b].sort().join("~")).sort()).toEqual(
      scene2d.edges.map((edge) => [edge.a, edge.b].sort().join("~")).sort(),
    );
    for (const node2d of scene2d.nodes) {
      const node3d = scene3d.byId.get(node2d.id);
      expect(node3d).toBeDefined();
      expect(node3d?.degree).toBe(node2d.degree);
      expect(node3d?.r).toBe(node2d.r);
      expect(node3d?.label).toBe(node2d.label);
    }
  });

  it("derives the same visible node and edge sets for five filter/query states", () => {
    const expected: Record<string, { ids: string[]; edges: string[] }> = {
      "every type, nothing selected": { ids: ["a", "b", "c", "d", "hub"], edges: ["a~hub", "b~c", "b~hub", "c~hub"] },
      "one type switched off": { ids: ["b", "c", "d", "hub"], edges: ["b~c", "b~hub", "c~hub"] },
      "isolated at depth 1": { ids: ["a", "b", "c", "hub"], edges: ["a~hub", "b~c", "b~hub", "c~hub"] },
      "isolated at depth 2": { ids: ["a", "b", "c", "hub"], edges: ["a~hub", "b~c", "b~hub", "c~hub"] },
      "query only dims": { ids: ["a", "b", "c", "d", "hub"], edges: ["a~hub", "b~c", "b~hub", "c~hub"] },
    };
    for (const [name, state] of states) {
      expect(genuine(name, state)).toEqual(expected[name]);
    }
    // A query never removes nodes from the scene.
    expect(genuine("query only dims", states[4][1]).ids).toEqual(genuine("every type, nothing selected", states[0][1]).ids);
  });

  it("the comparison notices a renderer that drops the type filter", () => {
    const diverged = visibleWith(
      (node, state, scope) => !(state.isolate && scope !== null && !scope.has(node.id)),
    );
    const failures = states.filter(([name, state]) => JSON.stringify(diverged(name, state)) !== JSON.stringify(genuine(name, state)));
    expect(failures.map(([name]) => name)).toEqual(["one type switched off"]);
  });
});

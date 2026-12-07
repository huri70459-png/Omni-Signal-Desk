import { describe, expect, it } from "vitest";
import {
  buildScene,
  filterGraphByTime,
  graphLoadOutcome,
  nodeLabel,
  playbackRange,
  toMillis,
  visibleLabels,
  type GraphData,
  type GraphNode,
} from "../memoryGraph";

const T0 = Date.UTC(2026, 0, 1, 12, 0, 0);
const DAY = 86_400_000;

const graph: GraphData = {
  nodes: [
    { id: "a", content: "Acme Ltd", type: "client", createdAt: T0 },
    { id: "b", content: "Acme renewal decision", type: "decision", createdAt: T0 + DAY },
    { id: "c", content: "RAG note", type: "project", createdAt: T0 + 2 * DAY },
  ],
  edges: [
    { id: "e1", sourceId: "a", targetId: "b", relation: "RESOLVED_BY", createdAt: T0 + DAY },
    { id: "e2", sourceId: "b", targetId: "c", relation: "RELATED_TO", createdAt: T0 + 2 * DAY },
  ],
};

describe("toMillis", () => {
  it("accepts Date, ISO strings and epoch seconds", () => {
    expect(toMillis(new Date(T0))).toBe(T0);
    expect(toMillis(new Date(T0).toISOString())).toBe(T0);
    expect(toMillis(T0 / 1000)).toBe(T0);
    expect(toMillis(T0)).toBe(T0);
  });

  it("returns null for junk and absence", () => {
    expect(toMillis(null)).toBeNull();
    expect(toMillis(undefined)).toBeNull();
    expect(toMillis("")).toBeNull();
    expect(toMillis("not a date")).toBeNull();
    expect(toMillis(Number.NaN)).toBeNull();
    expect(toMillis(new Date("not a date"))).toBeNull();
  });
});

describe("playbackRange", () => {
  it("spans the earliest to the latest stamp across nodes and edges", () => {
    expect(playbackRange(graph)).toEqual({ min: T0, max: T0 + 2 * DAY });
  });

  it("is zero-width for an empty graph", () => {
    expect(playbackRange({ nodes: [], edges: [] })).toEqual({ min: 0, max: 0 });
  });
});

describe("filterGraphByTime", () => {
  it("shows nothing before the first stamp", () => {
    const at = filterGraphByTime(graph, T0 - 1);
    expect(at.nodes).toEqual([]);
    expect(at.edges).toEqual([]);
  });

  it("shows the first node only at its creation, without dangling edges", () => {
    const at = filterGraphByTime(graph, T0);
    expect(at.nodes.map((n) => n.id)).toEqual(["a"]);
    expect(at.edges).toEqual([]);
  });

  it("brings both endpoints in with the first edge", () => {
    const at = filterGraphByTime(graph, T0 + DAY);
    expect(at.nodes.map((n) => n.id).sort()).toEqual(["a", "b"]);
    expect(at.edges.map((e) => e.id)).toEqual(["e1"]);
  });

  it("shows the whole graph at the last stamp", () => {
    const at = filterGraphByTime(graph, T0 + 3 * DAY);
    expect(at.nodes).toHaveLength(3);
    expect(at.edges).toHaveLength(2);
  });

  it("keeps an isolated node hidden until its own stamp", () => {
    const isolated: GraphData = {
      nodes: [
        { id: "a", content: "A", type: "client", createdAt: T0 },
        { id: "z", content: "Z", type: "idea", createdAt: T0 + 5 * DAY },
      ],
      edges: [],
    };
    const mid = filterGraphByTime(isolated, T0 + DAY);
    expect(mid.nodes.map((n) => n.id)).toEqual(["a"]);
    const late = filterGraphByTime(isolated, T0 + 5 * DAY);
    expect(late.nodes.map((n) => n.id).sort()).toEqual(["a", "z"]);
  });
});

describe("buildScene", () => {
  it("places every node on the canvas and keeps only resolvable edges", () => {
    const scene = buildScene(graph, 800, 600);
    expect(scene.nodes).toHaveLength(3);
    for (const node of scene.nodes) {
      expect(node.point.x).toBeGreaterThanOrEqual(0);
      expect(node.point.x).toBeLessThanOrEqual(800);
      expect(node.point.y).toBeGreaterThanOrEqual(0);
      expect(node.point.y).toBeLessThanOrEqual(600);
    }
    expect(scene.edges).toHaveLength(2);
  });

  it("is deterministic and drops edges whose endpoints are missing", () => {
    const one = buildScene(graph, 800, 600);
    const again = buildScene(graph, 800, 600);
    expect(one).toEqual(again);
    const dangling: GraphData = {
      nodes: [graph.nodes[0]],
      edges: graph.edges,
    };
    expect(buildScene(dangling, 800, 600).edges).toEqual([]);
  });

  it("handles the empty graph", () => {
    expect(buildScene({ nodes: [], edges: [] }, 800, 600)).toEqual({ nodes: [], edges: [] });
  });
});

describe("nodeLabel", () => {
  it("takes the first line and caps long content with an ellipsis", () => {
    expect(nodeLabel({ id: "x", content: "Title\n\nbody", type: "client", createdAt: 0 })).toBe("Title");
    expect(nodeLabel({ id: "x", content: "a".repeat(40), type: "client", createdAt: 0 })).toBe(`${"a".repeat(27)}…`);
    expect(nodeLabel({ id: "fallback", content: "   ", type: "client", createdAt: 0 })).toBe("fallback");
  });
});

describe("visibleLabels", () => {
  const node = (id: string, content: string): GraphNode => ({ id, content, type: "decision", createdAt: 0 });

  it("keeps every label when the nodes are far apart", () => {
    const nodes = [node("a", "Alpha"), node("b", "Beta")];
    const points = new Map([["a", { x: 100, y: 100 }], ["b", { x: 600, y: 100 }]]);
    expect(visibleLabels(nodes, points)).toEqual(new Set(["a", "b"]));
  });

  it("drops the label that would sit on a kept one", () => {
    const nodes = [node("a", "Alpha"), node("b", "Beta")];
    const points = new Map([["a", { x: 100, y: 100 }], ["b", { x: 104, y: 100 }]]);
    expect(visibleLabels(nodes, points)).toEqual(new Set(["a"]));
  });

  it("places the always-labelled node first so it survives a clash", () => {
    const nodes = [node("a", "Alpha"), node("b", "Beta")];
    const points = new Map([["a", { x: 100, y: 100 }], ["b", { x: 104, y: 100 }]]);
    expect(visibleLabels(nodes, points, { always: "b" })).toEqual(new Set(["b"]));
  });

  it("skips nodes the layout has not placed yet", () => {
    const nodes = [node("a", "Alpha"), node("b", "Beta")];
    expect(visibleLabels(nodes, new Map([["b", { x: 10, y: 10 }]]))).toEqual(new Set(["b"]));
  });
});

describe("graphLoadOutcome", () => {
  it("accepts 2xx as a loaded graph", () => {
    expect(graphLoadOutcome(200, { nodes: [], edges: [] } as never)).toEqual({ state: "ok" });
    expect(graphLoadOutcome(204, null)).toEqual({ state: "ok" });
  });

  it("treats any 5xx as the store being unavailable and keeps the server's reason", () => {
    expect(graphLoadOutcome(503, { error: "Graph memory is disabled: no DATABASE_URL." })).toEqual({
      state: "unavailable",
      message: "Graph memory is disabled: no DATABASE_URL.",
    });
    expect(graphLoadOutcome(500, { error: 'relation "GraphNode" does not exist' })).toEqual({
      state: "unavailable",
      message: 'relation "GraphNode" does not exist',
    });
    expect(graphLoadOutcome(502, null)).toEqual({ state: "unavailable", message: "the gateway answered 502" });
  });

  it("treats a 4xx as a request error with the server's message", () => {
    expect(graphLoadOutcome(400, { error: "limit must be a number" })).toEqual({
      state: "error",
      message: "limit must be a number",
    });
    expect(graphLoadOutcome(404, null)).toEqual({ state: "error", message: "the gateway answered 404" });
    expect(graphLoadOutcome(429, { error: "Slow down." })).toEqual({ state: "error", message: "Slow down." });
  });
});

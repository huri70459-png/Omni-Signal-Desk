/**
 * Model and temporal filtering for the memory knowledge graph.
 *
 * Pure functions only: the view (KnowledgeGraphView) renders what
 * filterGraphByTime returns, and the tests pin the filtering contract.
 */

export type GraphNode = {
  id: string;
  content: string;
  type: string;
  createdAt: Date | number | string;
};

export type GraphEdge = {
  id: string;
  sourceId: string;
  targetId: string;
  relation: string;
  weight?: number;
  createdAt: Date | number | string;
};

export type GraphData = { nodes: GraphNode[]; edges: GraphEdge[] };

/** What a fetch of the gateway's graph route means for the view. */
export type GraphLoad =
  | { state: "ok" }
  | { state: "unavailable"; message: string }
  | { state: "error"; message: string };

/**
 * The gateway answers 5xx when graph memory is not available in this
 * deployment (503 without DATABASE_URL, 500 when a query fails) and its body
 * carries the reason; every other non-ok answer is a request error. Both keep
 * the server's own message instead of a status code the view would have to
 * decode.
 */
export function graphLoadOutcome(status: number, body: unknown): GraphLoad {
  if (status >= 200 && status < 300) return { state: "ok" };
  const reported = (body as { error?: unknown } | null)?.error;
  const message = typeof reported === "string" && reported ? reported : `the gateway answered ${status}`;
  return status >= 500 ? { state: "unavailable", message } : { state: "error", message };
}

export type GraphPoint = { x: number; y: number };
export type SceneNode = GraphNode & { point: GraphPoint };
export type Scene = { nodes: SceneNode[]; edges: { edge: GraphEdge; from: GraphPoint; to: GraphPoint }[] };

/** Accepts Date, ISO strings, epoch seconds and epoch millis; null when unknown. */
export function toMillis(value: Date | number | string | null | undefined): number | null {
  if (value == null) return null;
  if (value instanceof Date) return Number.isNaN(value.getTime()) ? null : value.getTime();
  if (typeof value === "number") {
    if (!Number.isFinite(value)) return null;
    // Prisma returns Date objects, raw SQL may return epoch seconds.
    return value < 1e12 ? Math.round(value * 1000) : Math.round(value);
  }
  const text = String(value).trim();
  if (!text) return null;
  const parsed = Date.parse(text);
  if (!Number.isNaN(parsed)) return parsed;
  const numeric = Number(text);
  if (Number.isFinite(numeric)) return toMillis(numeric);
  return null;
}

export type PlaybackRange = { min: number; max: number };

/** The slider's bounds: earliest to latest edge, falling back to node stamps. */
export function playbackRange(graph: GraphData): PlaybackRange {
  const stamps: number[] = [];
  for (const edge of graph.edges) {
    const ms = toMillis(edge.createdAt);
    if (ms != null) stamps.push(ms);
  }
  for (const node of graph.nodes) {
    const ms = toMillis(node.createdAt);
    if (ms != null) stamps.push(ms);
  }
  if (stamps.length === 0) return { min: 0, max: 0 };
  return { min: Math.min(...stamps), max: Math.max(...stamps) };
}

/**
 * The graph as the operator saw it at `cursorMs`: edges stamped at or before
 * the cursor, plus every node that is an endpoint of a visible edge or was
 * itself created by then.
 */
export function filterGraphByTime(graph: GraphData, cursorMs: number): GraphData {
  const edges = graph.edges.filter((edge) => {
    const ms = toMillis(edge.createdAt);
    return ms != null && ms <= cursorMs;
  });
  const visible = new Set<string>();
  for (const edge of edges) {
    visible.add(edge.sourceId);
    visible.add(edge.targetId);
  }
  const nodes = graph.nodes.filter((node) => {
    if (visible.has(node.id)) return true;
    const ms = toMillis(node.createdAt);
    return ms != null && ms <= cursorMs;
  });
  return { nodes, edges };
}

/** Positions for a fixed-size canvas, seeded so the same graph lays out the same. */
export function buildScene(graph: GraphData, width: number, height: number): Scene {
  const count = graph.nodes.length;
  const span = Math.max(1, Math.min(count, 24));
  const radius = Math.min(width, height) * 0.36;
  const cx = width / 2;
  const cy = height / 2;
  const points = new Map<string, GraphPoint>();
  graph.nodes.forEach((node, index) => {
    // Golden-angle spiral: deterministic, no simulation needed at this size.
    const angle = index * 2.399963;
    const r = radius * Math.sqrt((index + 0.7) / span);
    points.set(node.id, { x: cx + r * Math.cos(angle), y: cy + r * Math.sin(angle) });
  });
  const nodes: SceneNode[] = graph.nodes.map((node) => ({ ...node, point: points.get(node.id) ?? { x: cx, y: cy } }));
  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges = graph.edges
    .filter((edge) => byId.has(edge.sourceId) && byId.has(edge.targetId))
    .map((edge) => ({ edge, from: byId.get(edge.sourceId)!.point, to: byId.get(edge.targetId)!.point }));
  return { nodes, edges };
}

/** Human label for a node: first line of the content, capped. */
export function nodeLabel(node: GraphNode, max = 28): string {
  const first = String(node.content ?? "").split("\n")[0].trim();
  if (first.length <= max) return first || node.id;
  return `${first.slice(0, max - 1)}…`;
}

type Box = { x: number; y: number; w: number; h: number };

/**
 * Greedy label declutter: a label is kept unless its box would sit on one
 * already kept, so a dense cluster never prints two captions on top of
 * each other. `always` (the node behind an open menu) is placed first.
 */
export function visibleLabels(
  nodes: GraphNode[],
  points: Map<string, GraphPoint>,
  opts: { dy?: number; charWidth?: number; height?: number; always?: string | null } = {},
): Set<string> {
  const dy = opts.dy ?? 24;
  const charWidth = opts.charWidth ?? 5.4;
  const height = opts.height ?? 12;
  const kept: Box[] = [];
  const shown = new Set<string>();
  const ordered = opts.always
    ? [...nodes].sort((a, b) => Number(b.id === opts.always) - Number(a.id === opts.always))
    : nodes;
  for (const node of ordered) {
    const point = points.get(node.id);
    if (!point) continue;
    const label = nodeLabel(node);
    const w = Math.max(18, label.length * charWidth);
    const box: Box = { x: point.x - w / 2, y: point.y + dy - height + 3, w, h: height };
    const clashes = kept.some(
      (k) => box.x < k.x + k.w && k.x < box.x + box.w && box.y < k.y + k.h && k.y < box.y + box.h,
    );
    if (clashes) continue;
    kept.push(box);
    shown.add(node.id);
  }
  return shown;
}

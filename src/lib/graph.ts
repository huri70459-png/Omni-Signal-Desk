import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { suggestLinks } from "./brain";
import { updatedAt } from "./time";
import type { Note, NoteType } from "./types";

export type GraphNodeInfo = {
  id: string;
  note: Note;
  degree: number;
  r: number;
};

export type EdgeKind = "explicit" | "inferred";
export type GraphEdge = { a: string; b: string; kind?: EdgeKind; weight?: number };

export type GraphModel = {
  nodes: GraphNodeInfo[];
  edges: GraphEdge[];
  byId: Map<string, GraphNodeInfo>;
  adjacency: Map<string, Set<string>>;
  linkCount: number;
  maxDegree: number;
};

export type Position = { x: number; y: number };
export type Vec3 = { x: number; y: number; z: number };
export type ForceSettings = { repel: number; linkDistance: number; gravity: number };

export function nodeRadius(degree: number): number {
  return Math.min(28, 8 + Math.sqrt(degree) * 4.6);
}

export function buildGraph(notes: Note[], options: { infer?: boolean } = {}): GraphModel {
  const byIdNotes = new Map(notes.map((note) => [note.id, note]));
  const adjacency = new Map<string, Set<string>>();
  for (const note of notes) adjacency.set(note.id, new Set());
  const edges: GraphEdge[] = [];
  const seen = new Set<string>();

  for (const note of notes) {
    for (const target of note.links) {
      if (target === note.id || !byIdNotes.has(target)) continue;
      const key = note.id < target ? `${note.id}~${target}` : `${target}~${note.id}`;
      if (seen.has(key)) continue;
      seen.add(key);
      edges.push({ a: note.id, b: target, kind: "explicit", weight: 1 });
      adjacency.get(note.id)?.add(target);
      adjacency.get(target)?.add(note.id);
    }
  }

  if (options.infer) {
    let added = 0;
    for (const note of notes) {
      if (added >= 24) break;
      for (const suggestion of suggestLinks(note, notes, 2)) {
        if (suggestion.score < 6) break;
        const target = suggestion.note.id;
        const key = note.id < target ? `${note.id}~${target}` : `${target}~${note.id}`;
        if (seen.has(key)) continue;
        seen.add(key);
        edges.push({ a: note.id, b: target, kind: "inferred", weight: suggestion.score });
        adjacency.get(note.id)?.add(target);
        adjacency.get(target)?.add(note.id);
        added += 1;
      }
    }
  }

  const nodes: GraphNodeInfo[] = notes.map((note) => {
    const degree = adjacency.get(note.id)?.size ?? 0;
    return { id: note.id, note, degree, r: nodeRadius(degree) };
  });

  return {
    nodes,
    edges,
    byId: new Map(nodes.map((node) => [node.id, node])),
    adjacency,
    linkCount: edges.length,
    maxDegree: nodes.reduce((max, node) => Math.max(max, node.degree), 0),
  };
}

export function layout2d(
  model: GraphModel,
  width: number,
  height: number,
  forces: ForceSettings,
): Map<string, Position> {
  if (width <= 0 || height <= 0) return new Map();
  const cx = width / 2;
  const cy = height / 2;
  const spread = Math.min(width, height) * 0.18;

  type SimNode = SimulationNodeDatum & { id: string; r: number };
  const simNodes: SimNode[] = model.nodes.map((node, index) => {
    const angle = (index / Math.max(1, model.nodes.length)) * Math.PI * 2;
    return {
      id: node.id,
      r: node.r,
      x: cx + Math.cos(angle) * spread + (index % 3) * 3,
      y: cy + Math.sin(angle) * spread,
    };
  });
  const simLinks: SimulationLinkDatum<SimNode>[] = model.edges.map((edge) => ({
    source: edge.a,
    target: edge.b,
  }));

  const simulation = forceSimulation<SimNode>(simNodes)
    .force(
      "link",
      forceLink<SimNode, SimulationLinkDatum<SimNode>>(simLinks)
        .id((node) => node.id)
        .distance(forces.linkDistance)
        .strength(0.52),
    )
    .force(
      "charge",
      forceManyBody<SimNode>()
        .strength(-forces.repel)
        .distanceMax(Math.max(width, height) * 0.9),
    )
    .force("center", forceCenter<SimNode>(cx, cy).strength(0.7))
    .force(
      "collide",
      forceCollide<SimNode>()
        .radius((node) => node.r + 22)
        .strength(0.9),
    )
    .force("x", forceX<SimNode>(cx).strength(forces.gravity))
    .force("y", forceY<SimNode>(cy).strength(forces.gravity))
    .stop();

  // Large vaults get fewer ticks: 340 is about the point where a 30-note seed settles,
  // and a 2 000-note layout has to stay inside a frame budget, not just look right.
  const ticks = Math.max(70, Math.min(340, Math.round(68000 / Math.max(1, model.nodes.length))));
  for (let i = 0; i < ticks; i += 1) simulation.tick();

  const positions = new Map<string, Position>();
  for (const node of simNodes) {
    positions.set(node.id, {
      x: Math.max(52, Math.min(width - 52, node.x ?? cx)),
      y: Math.max(44, Math.min(height - 44, node.y ?? cy)),
    });
  }
  return positions;
}

export function layout3d(model: GraphModel, forces: ForceSettings): Map<string, Vec3> {
  const count = model.nodes.length || 1;
  const points = new Map<string, Vec3>();

  model.nodes.forEach((node, index) => {
    const y = 1 - (index / Math.max(1, count - 1)) * 2;
    const radius = Math.sqrt(Math.max(0, 1 - y * y));
    const theta = index * 2.399963;
    points.set(node.id, {
      x: Math.cos(theta) * radius * 190,
      y: y * 150,
      z: Math.sin(theta) * radius * 190,
    });
  });

  const edges = model.edges.map((edge) => ({ a: edge.a, b: edge.b }));
  const repel = 9000 + forces.repel * 42;
  const target = forces.linkDistance * 1.6;
  const gravity = 0.006 + forces.gravity * 0.05;

  // Full O(n²) repulsion is fine for a seed desk; at 2 000 notes it is 1.1 billion
  // pair updates. Big graphs sample every k-th partner (edges still apply in full).
  const total = model.nodes.length;
  const sample = total > 220 ? Math.ceil(total / 48) : 1;
  const steps = total > 1500 ? 64 : total > 500 ? 110 : total > 220 ? 160 : 280;

  for (let step = 0; step < steps; step += 1) {
    const entries = model.nodes.map((node) => ({ id: node.id, point: points.get(node.id) as Vec3 }));
    const push = new Map<string, Vec3>();
    for (const node of model.nodes) push.set(node.id, { x: 0, y: 0, z: 0 });

    for (let i = 0; i < entries.length; i += 1) {
      for (let j = i + 1; j < entries.length; j += sample) {
        const a = entries[i].point;
        const b = entries[j].point;
        let dx = a.x - b.x;
        let dy = a.y - b.y;
        let dz = a.z - b.z;
        const dist2 = dx * dx + dy * dy + dz * dz + 24;
        const dist = Math.sqrt(dist2);
        const force = Math.min(26, repel / dist2);
        dx /= dist;
        dy /= dist;
        dz /= dist;
        const pa = push.get(entries[i].id);
        const pb = push.get(entries[j].id);
        if (!pa || !pb) continue;
        pa.x += dx * force;
        pa.y += dy * force;
        pa.z += dz * force;
        pb.x -= dx * force;
        pb.y -= dy * force;
        pb.z -= dz * force;
      }
    }

    for (const edge of edges) {
      const a = points.get(edge.a);
      const b = points.get(edge.b);
      if (!a || !b) continue;
      const dx = b.x - a.x;
      const dy = b.y - a.y;
      const dz = b.z - a.z;
      const dist = Math.sqrt(dx * dx + dy * dy + dz * dz) || 1;
      const force = (dist - target) * 0.012;
      const ux = (dx / dist) * force;
      const uy = (dy / dist) * force;
      const uz = (dz / dist) * force;
      const pa = push.get(edge.a);
      const pb = push.get(edge.b);
      if (!pa || !pb) continue;
      pa.x += ux;
      pa.y += uy;
      pa.z += uz;
      pb.x -= ux;
      pb.y -= uy;
      pb.z -= uz;
    }

    let maxRadius = 1;
    for (const node of model.nodes) {
      const point = points.get(node.id);
      const delta = push.get(node.id);
      if (!point || !delta) continue;
      point.x += delta.x * 0.35 - point.x * gravity;
      point.y += delta.y * 0.35 - point.y * gravity;
      point.z += delta.z * 0.35 - point.z * gravity;
      maxRadius = Math.max(maxRadius, Math.abs(point.x), Math.abs(point.y), Math.abs(point.z));
    }

    const scale = 250 / maxRadius;
    for (const node of model.nodes) {
      const point = points.get(node.id);
      if (!point) continue;
      point.x *= scale;
      point.y *= scale;
      point.z *= scale;
    }
  }

  return points;
}

export function depthSet(
  adjacency: Map<string, Set<string>>,
  start: string,
  depth: number,
): Set<string> {
  const seen = new Set<string>([start]);
  let frontier = [start];
  for (let level = 0; level < depth; level += 1) {
    const next: string[] = [];
    for (const id of frontier) {
      for (const neighbour of adjacency.get(id) ?? []) {
        if (seen.has(neighbour)) continue;
        seen.add(neighbour);
        next.push(neighbour);
      }
    }
    frontier = next;
    if (frontier.length === 0) break;
  }
  return seen;
}

/* ---------- visibility, shared by both renderers ---------- */

export type NodeVisibility = {
  filters: Set<NoteType>;
  isolate: boolean;
  scope: Set<string> | null;
};

export type VisibleNode = Pick<GraphNodeInfo, "id" | "note">;

/**
 * A node is visible when its type is on and, while isolating, it sits inside
 * the depth scope of the selection. A query dims; it never hides.
 */
export function isNodeVisible(node: VisibleNode, state: NodeVisibility): boolean {
  if (!state.filters.has(node.note.type)) return false;
  if (state.isolate && state.scope && !state.scope.has(node.id)) return false;
  return true;
}

export function shortestPath(
  adjacency: Map<string, Set<string>>,
  from: string,
  to: string,
): string[] | null {
  if (from === to) return [from];
  const queue = [from];
  const back = new Map<string, string | null>([[from, null]]);
  while (queue.length > 0) {
    const id = queue.shift() as string;
    for (const neighbour of adjacency.get(id) ?? []) {
      if (back.has(neighbour)) continue;
      back.set(neighbour, id);
      if (neighbour === to) {
        const path = [neighbour];
        let cursor: string | null = id;
        while (cursor) {
          path.unshift(cursor);
          cursor = back.get(cursor) ?? null;
        }
        return path;
      }
      queue.push(neighbour);
    }
  }
  return null;
}

const HEAT_STOPS = [
  [47, 191, 160],
  [124, 224, 195],
  [228, 192, 106],
  [240, 131, 122],
] as const;

export function heatColor(ratio: number): string {
  const t = Math.max(0, Math.min(1, ratio)) * (HEAT_STOPS.length - 1);
  const index = Math.min(HEAT_STOPS.length - 2, Math.floor(t));
  const local = t - index;
  const from = HEAT_STOPS[index];
  const to = HEAT_STOPS[index + 1];
  const mix = (a: number, b: number) => Math.round(a + (b - a) * local);
  const r = mix(from[0], to[0]) / 255;
  const g = mix(from[1], to[1]) / 255;
  const b = mix(from[2], to[2]) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const light = (max + min) / 2;
  const delta = max - min;
  let hue = 0;
  if (delta !== 0) {
    if (max === r) hue = ((g - b) / delta) % 6;
    else if (max === g) hue = (b - r) / delta + 2;
    else hue = (r - g) / delta + 4;
    hue *= 60;
    if (hue < 0) hue += 360;
  }
  const saturation = delta === 0 ? 0 : delta / (1 - Math.abs(2 * light - 1));
  return `hsl(${Math.round(hue)}, ${Math.round(saturation * 100)}%, ${Math.round(light * 100)}%)`;
}

export function fitTransform(
  nodes: { x: number; y: number; r: number }[],
  width: number,
  height: number,
  pad = 80,
): { k: number; x: number; y: number } {
  if (nodes.length === 0 || width <= 0 || height <= 0) return { k: 1, x: 0, y: 0 };
  let minX = Infinity;
  let minY = Infinity;
  let maxX = -Infinity;
  let maxY = -Infinity;
  for (const node of nodes) {
    minX = Math.min(minX, node.x - node.r);
    minY = Math.min(minY, node.y - node.r);
    maxX = Math.max(maxX, node.x + node.r);
    maxY = Math.max(maxY, node.y + node.r);
  }
  const spanX = Math.max(1, maxX - minX);
  const spanY = Math.max(1, maxY - minY);
  const k = Math.max(0.4, Math.min(1.55, Math.min((width - pad * 2) / spanX, (height - pad * 2) / spanY)));
  return {
    k,
    x: width / 2 - ((minX + maxX) / 2) * k,
    y: height / 2 - ((minY + maxY) / 2) * k,
  };
}

export function truncate(text: string, max: number): string {
  if (text.length <= max) return text;
  return `${text.slice(0, Math.max(1, max - 1))}…`;
}

/** Nodes the renderers lay out at once. Above this, the graph is capped by degree. */
export const GRAPH_RENDER_CAP = 400;

export type RenderCap = {
  model: GraphModel;
  /** Nodes left out of the drawn model, 0 when nothing was capped. */
  hidden: number;
  total: number;
};

/**
 * Keep the highest-degree nodes for drawing. The full model still backs the
 * inspector, search and hubs; only the canvas gets this, so a 2 000-note vault
 * stays interactive. `pin` ids (selection, path) are always drawn.
 */
export function capGraphModel(
  model: GraphModel,
  limit: number = GRAPH_RENDER_CAP,
  pin: Iterable<string> = [],
): RenderCap {
  const pinned = [...pin].filter((id) => model.byId.has(id));
  if (limit <= 0 || model.nodes.length <= limit) return { model, hidden: 0, total: model.nodes.length };

  const ranked = [...model.nodes].sort(
    (a, b) => b.degree - a.degree || a.note.title.localeCompare(b.note.title) || a.id.localeCompare(b.id),
  );
  const keep = new Set(pinned);
  for (const node of ranked) {
    if (keep.size >= Math.max(limit, pinned.length)) break;
    keep.add(node.id);
  }

  const edges = model.edges.filter((edge) => keep.has(edge.a) && keep.has(edge.b));
  const adjacency = new Map<string, Set<string>>();
  for (const id of keep) adjacency.set(id, new Set());
  for (const edge of edges) {
    adjacency.get(edge.a)?.add(edge.b);
    adjacency.get(edge.b)?.add(edge.a);
  }
  const nodes = ranked
    .filter((node) => keep.has(node.id))
    .map((node) => {
      const degree = adjacency.get(node.id)?.size ?? 0;
      return { ...node, degree, r: nodeRadius(degree) };
    });

  return {
    model: {
      nodes,
      edges,
      byId: new Map(nodes.map((node) => [node.id, node])),
      adjacency,
      linkCount: edges.length,
      maxDegree: nodes.reduce((max, node) => Math.max(max, node.degree), 0),
    },
    hidden: model.nodes.length - nodes.length,
    total: model.nodes.length,
  };
}

/* ---------- one scene for both renderers ---------- */

export type SceneNode = {
  id: string;
  note: Note;
  degree: number;
  r: number;
  /** Screen point produced by the 2D layout. */
  x: number;
  y: number;
  /** World point produced by the 3D layout, centred on the origin. */
  world: Vec3;
  /** The same label cut the 2D and 3D renderers both start from. */
  label: string;
};

export type SceneEdge = GraphEdge & {
  from: SceneNode;
  to: SceneNode;
  /** Planar length in 2D screen units. */
  length: number;
  /** True 3D length in world units. */
  worldLength: number;
};

export type SceneModel = {
  nodes: SceneNode[];
  edges: SceneEdge[];
  byId: Map<string, SceneNode>;
  bounds: { minX: number; maxX: number; minY: number; maxY: number };
  depth: { minZ: number; maxZ: number };
  stats: { nodes: number; edges: number; maxDegree: number; maxRadius: number; labelMax: number };
};

/**
 * The single layout both renderers read: 2D gets `x`/`y`, 3D gets `world`,
 * and labels, radii and degrees are computed once so the two views cannot drift.
 * Pass `width`/`height` 0 to skip the 2D simulation (3D-only callers).
 */
export function buildSceneModel(
  model: GraphModel,
  options: { width?: number; height?: number; forces: ForceSettings; labelMax?: number; project3d?: boolean },
): SceneModel {
  const width = options.width ?? 0;
  const height = options.height ?? 0;
  const labelMax = options.labelMax ?? 28;
  const planar =
    width > 0 && height > 0 ? layout2d(model, width, height, options.forces) : new Map<string, Position>();
  const world = options.project3d === false ? new Map<string, Vec3>() : layout3d(model, options.forces);

  const bounds = { minX: Infinity, maxX: -Infinity, minY: Infinity, maxY: -Infinity };
  const depth = { minZ: Infinity, maxZ: -Infinity };
  let maxRadius = 0;
  let maxDegree = 0;

  const nodes: SceneNode[] = model.nodes.map((node) => {
    const point = planar.get(node.id) ?? { x: 0, y: 0 };
    const space = world.get(node.id) ?? { x: 0, y: 0, z: 0 };
    bounds.minX = Math.min(bounds.minX, point.x);
    bounds.maxX = Math.max(bounds.maxX, point.x);
    bounds.minY = Math.min(bounds.minY, point.y);
    bounds.maxY = Math.max(bounds.maxY, point.y);
    depth.minZ = Math.min(depth.minZ, space.z);
    depth.maxZ = Math.max(depth.maxZ, space.z);
    maxRadius = Math.max(maxRadius, node.r);
    maxDegree = Math.max(maxDegree, node.degree);
    return {
      id: node.id,
      note: node.note,
      degree: node.degree,
      r: node.r,
      x: point.x,
      y: point.y,
      world: space,
      label: truncate(node.note.title, labelMax),
    };
  });

  if (nodes.length === 0) {
    bounds.minX = 0;
    bounds.maxX = 0;
    bounds.minY = 0;
    bounds.maxY = 0;
    depth.minZ = 0;
    depth.maxZ = 0;
  }

  const byId = new Map(nodes.map((node) => [node.id, node]));
  const edges: SceneEdge[] = model.edges.map((edge) => {
    const from = byId.get(edge.a) as SceneNode;
    const to = byId.get(edge.b) as SceneNode;
    return {
      ...edge,
      from,
      to,
      length: Math.hypot(to.x - from.x, to.y - from.y),
      worldLength: Math.hypot(
        to.world.x - from.world.x,
        to.world.y - from.world.y,
        to.world.z - from.world.z,
      ),
    };
  });

  return {
    nodes,
    edges,
    byId,
    bounds,
    depth,
    stats: { nodes: nodes.length, edges: edges.length, maxDegree, maxRadius, labelMax },
  };
}

/* ---------- communities ---------- */

export type CommunityInfo = {
  id: number;
  noteIds: string[];
  label: string;
  color: string;
  size: number;
};

const COMMUNITY_COLORS = [
  "#2fbfa0",
  "#7c8cf8",
  "#e8c06a",
  "#ef8a7e",
  "#6fc2e8",
  "#b687f0",
  "#8fbf6a",
  "#e39ac8",
] as const;

export function communityColor(index: number): string {
  return COMMUNITY_COLORS[index % COMMUNITY_COLORS.length];
}

/**
 * Deterministic label propagation. Nodes are visited by degree, adopt the most
 * common neighbour label, and communities are renumbered by size, so the same
 * vault always produces the same colouring.
 */
export function detectCommunities(model: GraphModel): {
  byNote: Map<string, number>;
  list: CommunityInfo[];
} {
  const labels = new Map<string, number>();
  model.nodes.forEach((node, index) => labels.set(node.id, index));
  const order = [...model.nodes].sort(
    (a, b) => b.degree - a.degree || a.note.title.localeCompare(b.note.title),
  );

  for (let round = 0; round < 12; round += 1) {
    let changed = false;
    for (const node of order) {
      const counts = new Map<number, number>();
      for (const neighbour of model.adjacency.get(node.id) ?? []) {
        const label = labels.get(neighbour);
        if (label === undefined) continue;
        counts.set(label, (counts.get(label) ?? 0) + 1);
      }
      if (counts.size === 0) continue;
      let best = labels.get(node.id) as number;
      let bestCount = counts.get(best) ?? 0;
      for (const [label, count] of [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0] - b[0])) {
        if (count > bestCount) {
          best = label;
          bestCount = count;
        }
      }
      if (best !== labels.get(node.id)) {
        labels.set(node.id, best);
        changed = true;
      }
    }
    if (!changed) break;
  }

  const groups = new Map<number, string[]>();
  for (const node of model.nodes) {
    const label = labels.get(node.id) ?? 0;
    groups.set(label, [...(groups.get(label) ?? []), node.id]);
  }
  const sorted = [...groups.entries()].sort(
    (a, b) => b[1].length - a[1].length || a[0] - b[0],
  );
  const byNote = new Map<string, number>();
  const list: CommunityInfo[] = sorted.map(([, noteIds], index) => {
    for (const id of noteIds) byNote.set(id, index);
    const hub = [...noteIds]
      .map((id) => model.byId.get(id))
      .filter((node): node is GraphNodeInfo => Boolean(node))
      .sort((a, b) => b.degree - a.degree || a.note.title.localeCompare(b.note.title))[0];
    return {
      id: index,
      noteIds,
      label: hub ? hub.note.title : `Cluster ${index + 1}`,
      color: communityColor(index),
      size: noteIds.length,
    };
  });
  return { byNote, list };
}

/* ---------- ego and time ---------- */

export function egoGraph(model: GraphModel, start: string, depth: number): Set<string> {
  return depthSet(model.adjacency, start, depth);
}

/** Notes touched within `days`; 0 means the whole vault. */
export function withinDays(notes: Note[], days: number, now = Date.now()): Note[] {
  if (days <= 0) return notes;
  return notes.filter((note) => now - updatedAt(note, now) <= days * 86_400_000);
}

export type PathStep = {
  from: string;
  to: string;
  relation: "outgoing" | "incoming" | "mutual";
  label: string;
};

/** Readable relation for each hop, using the actual note links. */
export function explainPath(model: GraphModel, path: string[]): PathStep[] {
  const steps: PathStep[] = [];
  for (let i = 0; i < path.length - 1; i += 1) {
    const from = model.byId.get(path[i]);
    const to = model.byId.get(path[i + 1]);
    if (!from || !to) continue;
    const forward = from.note.links.includes(to.id);
    const back = to.note.links.includes(from.id);
    steps.push({
      from: from.note.title,
      to: to.note.title,
      relation: forward && back ? "mutual" : forward ? "outgoing" : "incoming",
      label: forward && back ? "links both ways to" : forward ? "links to" : "is linked from",
    });
  }
  return steps;
}

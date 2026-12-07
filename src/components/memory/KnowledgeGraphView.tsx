import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Expand,
  GitMerge,
  Link2,
  Pause,
  Play,
  RefreshCw,
  Trash2,
  X,
} from "lucide-react";
import {
  forceCenter,
  forceCollide,
  forceLink,
  forceManyBody,
  forceSimulation,
  forceX,
  forceY,
  type Simulation,
  type SimulationLinkDatum,
  type SimulationNodeDatum,
} from "d3-force";
import { baseUrl } from "../../lib/base";
import {
  filterGraphByTime,
  nodeLabel,
  playbackRange,
  toMillis,
  visibleLabels,
  type GraphData,
  type GraphPoint,
  type GraphEdge,
  type GraphNode,
} from "../../lib/memoryGraph";
import { subscribeTelemetry } from "../../lib/telemetryBus";

type MenuState = { nodeId: string; x: number; y: number };
type DetailState = { node: GraphNode; neighbours: GraphNode[]; edges: GraphEdge[] };

const SPEEDS = [1, 4, 16] as const;

type SimNode = { id: string } & SimulationNodeDatum;

/** One live simulation per rendered graph, positioned in an SVG viewBox. */
function useSimulation(
  nodes: { id: string }[],
  links: { source: string; target: string }[],
  width: number,
  height: number,
): Map<string, GraphPoint> {
  const [positions, setPositions] = useState<Map<string, GraphPoint>>(() => new Map());
  const simRef = useRef<Simulation<SimNode, undefined> | null>(null);

  useEffect(() => {
    if (width === 0 || height === 0) return;
    const simNodes: SimNode[] = nodes.map((n) => ({ ...n }));
    const simLinks: SimulationLinkDatum<SimNode>[] = links.map((l) => ({ ...l }));
    const simulation = forceSimulation<SimNode>(simNodes)
      .force("center", forceCenter(width / 2, height / 2))
      .force("charge", forceManyBody().strength(-180))
      .force("collide", forceCollide(26))
      .force("x", forceX(width / 2).strength(0.05))
      .force("y", forceY(height / 2).strength(0.05))
      .force(
        "link",
        forceLink<SimNode, SimulationLinkDatum<SimNode>>(simLinks).id((d) => d.id).distance(90).strength(0.5),
      )
      .stop();
    simRef.current = simulation;
    // Bounded tick count: no perpetual rAF loop, the layout settles once.
    for (let i = 0; i < 180; i += 1) simulation.tick();
    const next = new Map<string, GraphPoint>();
    for (const node of simNodes) next.set(node.id, { x: node.x ?? width / 2, y: node.y ?? height / 2 });
    setPositions(next);
    return () => {
      simulation.stop();
      simRef.current = null;
    };
  }, [nodes, links, width, height]);

  return positions;
}

// Event types that a merge or delete is announced with on the telemetry bus.
// Kept as a named list so a test can pin it to what the server emits.
export const LIVE_GRAPH_EVENTS: readonly string[] = [
  "GRAPH_NODES_MERGED",
  "GRAPH_NODE_DELETED",
  "ENTITY_MERGED",
];

export function KnowledgeGraphView() {
  const [graph, setGraph] = useState<GraphData | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [disabled, setDisabled] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  const [menu, setMenu] = useState<MenuState | null>(null);
  const [detail, setDetail] = useState<DetailState | null>(null);
  const [mergeSource, setMergeSource] = useState<string | null>(null);
  const [linkSource, setLinkSource] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  // Temporal playback state.
  const [range, setRange] = useState<{ min: number; max: number }>({ min: 0, max: 0 });
  const [cursor, setCursor] = useState<number | null>(null); // null = live (no filter)
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState<(typeof SPEEDS)[number]>(4);

  const containerRef = useRef<HTMLDivElement>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });

  const load = useCallback(async () => {
    setLoading(true);
    setLoadError(null);
    try {
      const response = await fetch(baseUrl("/librarian/graph?limit=2000"));
      const body = (await response.json().catch(() => null)) as
        | (GraphData & { prisma?: boolean })
        | { error?: string }
        | null;
      if (response.status === 503) {
        setDisabled((body as { error?: string })?.error || "Graph memory needs DATABASE_URL.");
        setGraph(null);
        setLoadError(null);
        return;
      }
      setDisabled(null);
      if (!response.ok) throw new Error((body as { error?: string })?.error || `the gateway answered ${response.status}`);
      const data = body as GraphData;
      setGraph(data);
      const next = playbackRange(data);
      setRange(next);
      setCursor(null);
      setPlaying(false);
    } catch (err) {
      setLoadError(err instanceof Error ? err.message : String(err));
      setGraph(null);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  // Measure the container so the SVG and simulation track the viewport.
  useEffect(() => {
    const element = containerRef.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ width: rect.width, height: rect.height });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  // Live repaint: a merge or delete from the entity resolver or another tab is
  // announced on the shared telemetry bus, so refresh instead of going stale.
  useEffect(() => {
    return subscribeTelemetry((event) => {
      if (LIVE_GRAPH_EVENTS.includes(event.type)) void load();
    });
  }, [load]);

  // Playback: advancing cursors stop at the range's end and pause.
  useEffect(() => {
    if (!playing || range.max === 0) return;
    const step = Math.max(1, (range.max - range.min) / 120) * speed;
    const timer = setInterval(() => {
      setCursor((current) => Math.min(range.max, (current ?? range.min) + step));
    }, 120);
    return () => clearInterval(timer);
  }, [playing, speed, range]);

  useEffect(() => {
    if (playing && cursor != null && cursor >= range.max) setPlaying(false);
  }, [playing, cursor, range.max]);

  const visible = useMemo(() => {
    if (!graph) return { nodes: [], edges: [] } as GraphData;
    if (cursor == null) return graph;
    return filterGraphByTime(graph, cursor);
  }, [graph, cursor]);

  const links = useMemo(
    () => visible.edges.map((edge) => ({ source: edge.sourceId, target: edge.targetId })),
    [visible.edges],
  );
  const nodeKey = useMemo(() => visible.nodes.map((n) => n.id).join(","), [visible.nodes]);
  const positions = useSimulation(
    useMemo(() => visible.nodes.map((n) => ({ id: n.id })), [nodeKey]),
    links,
    size.width,
    size.height,
  );

  const nodeById = useMemo(() => new Map((graph?.nodes ?? []).map((n) => [n.id, n])), [graph]);
  const labels = useMemo(
    () => visibleLabels(visible.nodes, positions, { always: menu?.nodeId ?? null }),
    [visible.nodes, positions, menu?.nodeId],
  );

  function openMenu(event: React.MouseEvent, nodeId: string): void {
    event.preventDefault();
    const rect = containerRef.current?.getBoundingClientRect();
    setMenu({ nodeId, x: event.clientX - (rect?.left ?? 0), y: event.clientY - (rect?.top ?? 0) });
  }
  async function nodeAction(nodeId: string, op: "delete" | "expand"): Promise<void> {
    if (busy) return;
    setBusy(true);
    setActionError(null);
    setMenu(null);
    try {
      const response = await fetch(baseUrl(`/librarian/graph/node/${encodeURIComponent(nodeId)}/${op}`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({}),
      });
      const body = (await response.json().catch(() => null)) as
        | { node?: GraphNode; neighbours?: GraphNode[]; edges?: GraphEdge[]; error?: string }
        | null;
      if (!response.ok) throw new Error(body?.error || `the gateway answered ${response.status}`);
      if (op === "delete") {
        setGraph((current) =>
          current
            ? {
                nodes: current.nodes.filter((n) => n.id !== nodeId),
                edges: current.edges.filter((e) => e.sourceId !== nodeId && e.targetId !== nodeId),
              }
            : current,
        );
      } else if (body?.node && body.neighbours && body.edges) {
        setDetail({ node: body.node, neighbours: body.neighbours, edges: body.edges });
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  async function pairAction(nodeId: string, op: "merge" | "link"): Promise<void> {
    const targetId = op === "merge" ? mergeSource : linkSource;
    if (busy || !targetId || targetId === nodeId) return;
    setBusy(true);
    setActionError(null);
    setMenu(null);
    try {
      const response = await fetch(baseUrl(`/librarian/graph/node/${encodeURIComponent(nodeId)}/${op}`), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ targetId }),
      });
      const body = (await response.json().catch(() => null)) as
        | { id?: string; sourceId?: string; targetId?: string; relation?: string; weight?: number; createdAt?: string; error?: string }
        | null;
      if (!response.ok) throw new Error(body?.error || `the gateway answered ${response.status}`);
      if (op === "merge") {
        // Reload: the merge rewrites edges server-side.
        await load();
      } else if (body?.id && body.sourceId && body.targetId) {
        const created: GraphEdge = {
          id: body.id,
          sourceId: body.sourceId,
          targetId: body.targetId,
          relation: body.relation ?? "RELATED_TO",
          weight: body.weight,
          createdAt: body.createdAt ?? new Date().toISOString(),
        };
        setGraph((current) =>
          current
            ? { ...current, edges: [...current.edges.filter((e) => e.id !== created.id), created] }
            : current,
        );
      }
    } catch (err) {
      setActionError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
      setMergeSource(null);
      setLinkSource(null);
    }
  }

  const cursorMs = cursor == null ? null : toMillis(cursor);
  const sliderValue = cursor ?? range.max;

  if (disabled) {
    return (
      <div className="p-6 text-sm text-muted">
        <p>Graph memory needs a database. Set <code>DATABASE_URL</code> and restart the gateway.</p>
        <p className="mt-2 text-xs text-faint">{disabled}</p>
      </div>
    );
  }

  return (
    <div className="flex min-h-0 flex-1 flex-col">
      <div className="flex flex-wrap items-center gap-2 px-3 py-2">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => void load()} disabled={loading}>
          <RefreshCw className={`h-3.5 w-3.5${loading ? " animate-spin" : ""}`} aria-hidden="true" />
          Refresh
        </button>
        <button
          type="button"
          className="btn btn-secondary btn-sm"
          onClick={() => {
            setPlaying((p) => !p);
            if (!playing && cursor == null && range.max) setCursor(range.min);
          }}
          disabled={range.max === 0}
          aria-pressed={playing}
        >
          {playing ? <Pause className="h-3.5 w-3.5" aria-hidden="true" /> : <Play className="h-3.5 w-3.5" aria-hidden="true" />}
          {playing ? "Pause" : "Play"}
        </button>
        <div className="flex items-center gap-1" role="group" aria-label="Playback speed">
          {SPEEDS.map((s) => (
            <button
              key={s}
              type="button"
              className={`btn btn-sm ${speed === s ? "btn-primary" : "btn-secondary"}`}
              onClick={() => setSpeed(s)}
              aria-pressed={speed === s}
            >
              {s}×
            </button>
          ))}
        </div>
        {cursorMs != null ? (
          <span className="text-xs text-muted">
            at {new Date(cursorMs).toLocaleDateString()} — {visible.nodes.length} nodes · {visible.edges.length} edges
          </span>
        ) : (
          <span className="text-xs text-muted">live</span>
        )}
        {cursor != null ? (
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCursor(null)}>
            Back to live
          </button>
        ) : null}
      </div>

      <div className="px-3 pb-2">
        <label className="sr-only" htmlFor="graph-playback">
          Playback position
        </label>
        <input
          id="graph-playback"
          type="range"
          className="w-full"
          min={range.min}
          max={range.max}
          step={Math.max(1, Math.floor((range.max - range.min) / 400))}
          value={sliderValue}
          disabled={range.max === 0}
          onChange={(event) => {
            setPlaying(false);
            setCursor(Number(event.target.value));
          }}
        />
      </div>

      {actionError ? (
        <p role="alert" className="mx-3 mb-2 rounded border border-red-500/40 bg-red-950/40 px-2 py-1 text-xs text-red-300">
          {actionError}
        </p>
      ) : null}

      <div ref={containerRef} className="relative min-h-0 flex-1 overflow-hidden">
        {loadError ? (
          <div className="p-6 text-sm text-red-300">{loadError}</div>
        ) : visible.nodes.length === 0 ? (
          <div className="p-6 text-sm text-muted">
            {loading ? "Loading graph…" : "No memories to graph yet."}
          </div>
        ) : (
          <svg width="100%" height="100%" role="img" aria-label={`Memory graph, ${visible.nodes.length} nodes`}>
            {visible.edges.map((edge) => {
              const from = positions.get(edge.sourceId);
              const to = positions.get(edge.targetId);
              if (!from || !to) return null;
              return (
                <line
                  key={edge.id}
                  x1={from.x}
                  y1={from.y}
                  x2={to.x}
                  y2={to.y}
                  className="stroke-zinc-600"
                  strokeWidth={1 + (edge.weight ?? 1) * 0.25}
                />
              );
            })}
            {visible.nodes.map((node) => {
              const point = positions.get(node.id);
              if (!point) return null;
              return (
                <g
                  key={node.id}
                  transform={`translate(${point.x},${point.y})`}
                  onContextMenu={(event) => openMenu(event, node.id)}
                  onClick={(event) => openMenu(event, node.id)}
                  className="cursor-pointer"
                >
                  <circle r={10} className="fill-sky-500/30 stroke-sky-400" strokeWidth={1.5} />
                  {labels.has(node.id) ? (
                    <text dy={24} textAnchor="middle" className="fill-muted text-[10px]">
                      {nodeLabel(node)}
                    </text>
                  ) : null}
                </g>
              );
            })}
          </svg>
        )}

        {menu ? (
          <>
            <button type="button" className="fixed inset-0 z-40 cursor-default" aria-label="Close menu" onClick={() => setMenu(null)} />
            <div
              role="menu"
              aria-label={`Actions for ${nodeLabel(nodeById.get(menu.nodeId) ?? { id: menu.nodeId, content: menu.nodeId, type: "", createdAt: 0 })}`}
              className="panel absolute z-50 w-52 p-1 text-sm"
              style={{ left: Math.min(menu.x, size.width - 220), top: Math.min(menu.y, size.height - 180) }}
            >
              {mergeSource ? (
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-purple-300 hover:bg-purple-950/50"
                  onClick={() => void pairAction(menu.nodeId, "merge")}
                >
                  <GitMerge className="h-4 w-4" aria-hidden="true" />
                  Merge “{nodeLabel(nodeById.get(mergeSource) ?? { id: mergeSource, content: mergeSource, type: "", createdAt: 0 }, 14)}” into this
                </button>
              ) : linkSource ? (
                <button
                  type="button"
                  role="menuitem"
                  className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sky-300 hover:bg-sky-950/50"
                  onClick={() => void pairAction(menu.nodeId, "link")}
                >
                  <Link2 className="h-4 w-4" aria-hidden="true" />
                  Link from “{nodeLabel(nodeById.get(linkSource) ?? { id: linkSource, content: linkSource, type: "", createdAt: 0 }, 14)}”
                </button>
              ) : (
                <>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-zinc-200 hover:bg-zinc-800"
                    onClick={() => void nodeAction(menu.nodeId, "expand")}
                  >
                    <Expand className="h-4 w-4" aria-hidden="true" />
                    Expand
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-purple-300 hover:bg-purple-950/50"
                    onClick={() => {
                      setMergeSource(menu.nodeId);
                      setMenu(null);
                    }}
                  >
                    <GitMerge className="h-4 w-4" aria-hidden="true" />
                    Merge with…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-sky-300 hover:bg-sky-950/50"
                    onClick={() => {
                      setLinkSource(menu.nodeId);
                      setMenu(null);
                    }}
                  >
                    <Link2 className="h-4 w-4" aria-hidden="true" />
                    Link to…
                  </button>
                  <button
                    type="button"
                    role="menuitem"
                    className="flex w-full items-center gap-2 rounded px-2 py-1.5 text-red-300 hover:bg-red-950/50"
                    onClick={() => void nodeAction(menu.nodeId, "delete")}
                  >
                    <Trash2 className="h-4 w-4" aria-hidden="true" />
                    Delete
                  </button>
                </>
              )}
            </div>
          </>
        ) : null}

        {detail ? (
          <div className="panel absolute right-3 top-3 z-40 max-h-full w-72 overflow-auto p-3 text-sm" role="dialog" aria-label="Node detail">
            <div className="flex items-start justify-between gap-2">
              <h3 className="text-sm font-semibold text-zinc-100">{nodeLabel(detail.node, 40)}</h3>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setDetail(null)} aria-label="Close detail">
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            </div>
            <p className="mt-1 text-xs text-muted">
              {detail.node.type} · created {toMillis(detail.node.createdAt) != null ? new Date(toMillis(detail.node.createdAt)!).toLocaleDateString() : "unknown"}
            </p>
            <p className="mt-2 line-clamp-4 whitespace-pre-wrap text-xs text-zinc-300">{detail.node.content}</p>
            <h4 className="mt-3 text-xs font-medium uppercase tracking-wide text-muted">
              Neighbours ({detail.neighbours.length})
            </h4>
            <ul className="mt-1 space-y-1">
              {detail.neighbours.map((neighbour) => (
                <li key={neighbour.id} className="text-xs text-zinc-300">
                  {nodeLabel(neighbour, 30)}
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </div>
    </div>
  );
}

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Brain,
  Building2,
  FileText,
  Lightbulb,
  Maximize2,
  Minus,
  Package,
  Plus,
  Scale,
  Video,
  Wrench,
  type LucideIcon,
} from "lucide-react";
import { ellipsizeLabel, measureLabel } from "../../lib/measure";
import {
  buildSceneModel,
  depthSet,
  fitTransform,
  heatColor,
  truncate,
  type ForceSettings,
  type GraphModel,
  type Position,
} from "../../lib/graph";
import { TYPE_COLOR, type NoteType } from "../../lib/types";

const TYPE_ICON: Record<NoteType, LucideIcon> = {
  router: Brain,
  concept: Lightbulb,
  client: Building2,
  product: Package,
  content: Video,
  decision: Scale,
  skill: Wrench,
  file: FileText,
};

export type Viewport = { k: number; x: number; y: number };

type Props = {
  model: GraphModel;
  filters: Set<NoteType>;
  selectedId: string | null;
  path: string[] | null;
  isolate: boolean;
  depth: number;
  query: string;
  labels: number;
  glow: boolean;
  heatmap: boolean;
  forces: ForceSettings;
  onSelect: (id: string, options: { shift: boolean }) => void;
  onClear: () => void;
  onOpenNote: (id: string) => void;
  onContextMenu: (id: string, x: number, y: number) => void;
  onHoverChange?: (id: string | null) => void;
  fitSignal: number;
  nodeColors?: Map<string, string> | null;
};

type LabelPlacement = "above" | "below";

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

export function GraphCanvas2D({
  model,
  filters,
  selectedId,
  path,
  isolate,
  depth,
  query,
  labels,
  glow,
  heatmap,
  forces,
  onSelect,
  onClear,
  onOpenNote,
  onContextMenu,
  onHoverChange,
  fitSignal,
  nodeColors,
}: Props) {
  const { ref, size } = useElementSize<HTMLDivElement>();
  const [view, setView] = useState<Viewport>({ k: 1, x: 0, y: 0 });
  const [hovered, setHovered] = useState<string | null>(null);
  const [phase, setPhase] = useState(0);

  const scene = useMemo(
    () =>
      buildSceneModel(model, { width: size.width, height: size.height, forces, project3d: false, labelMax: 120 }),
    [model, size.width, size.height, forces],
  );
  const base = useMemo(
    () => new Map<string, Position>(scene.nodes.map((node) => [node.id, { x: node.x, y: node.y }])),
    [scene],
  );
  const [positions, setPositions] = useState<Map<string, Position>>(base);

  useEffect(() => {
    setPositions(base);
  }, [base]);

  const nodesArray = useMemo(
    () =>
      model.nodes.map((node) => {
        const position = positions.get(node.id) ?? { x: 0, y: 0 };
        return { ...node, x: position.x, y: position.y };
      }),
    [model, positions],
  );

  const fit = useCallback(() => {
    const visible = model.nodes
      .filter((node) => filters.has(node.note.type))
      .map((node) => {
        const position = base.get(node.id) ?? { x: 0, y: 0 };
        return { x: position.x, y: position.y, r: node.r };
      });
    setView(fitTransform(visible, size.width, size.height));
  }, [base, model, filters, size.width, size.height]);

  useEffect(() => {
    if (fitSignal > 0) fit();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [fitSignal]);

  useEffect(() => {
    if (size.width > 0 && size.height > 0) fit();
    // Fit on the first measurement and whenever layout inputs change.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [base, size.width, size.height]);

  useEffect(() => {
    const element = ref.current;
    if (!element) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      const rect = element.getBoundingClientRect();
      const px = event.clientX - rect.left;
      const py = event.clientY - rect.top;
      const factor = Math.exp(-event.deltaY * 0.0016);
      setView((prev) => {
        const k = Math.min(4, Math.max(0.32, prev.k * factor));
        const gx = (px - prev.x) / prev.k;
        const gy = (py - prev.y) / prev.k;
        return { k, x: px - gx * k, y: py - gy * k };
      });
    };
    element.addEventListener("wheel", onWheel, { passive: false });
    return () => element.removeEventListener("wheel", onWheel);
  }, [ref]);

  const zoomAt = (factor: number, px = size.width / 2, py = size.height / 2) => {
    setView((prev) => {
      const k = Math.min(4, Math.max(0.32, prev.k * factor));
      const gx = (px - prev.x) / prev.k;
      const gy = (py - prev.y) / prev.k;
      return { k, x: px - gx * k, y: py - gy * k };
    });
  };

  const matches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return null;
    const set = new Set<string>();
    for (const node of model.nodes) {
      const haystack = `${node.note.title} ${node.note.summary} ${node.note.body.join(" ")}`.toLowerCase();
      if (haystack.includes(term)) set.add(node.id);
    }
    return set;
  }, [model, query]);

  const pathSet = useMemo(() => new Set(path ?? []), [path]);
  const pathEdges = useMemo(() => {
    const set = new Set<string>();
    if (!path) return set;
    for (let i = 0; i < path.length - 1; i += 1) {
      const a = path[i];
      const b = path[i + 1];
      set.add(a < b ? `${a}~${b}` : `${b}~${a}`);
    }
    return set;
  }, [path]);

  const localScope = useMemo(() => {
    if (!selectedId) return null;
    return depthSet(model.adjacency, selectedId, Math.max(1, depth));
  }, [model, selectedId, depth]);

  const visibleNodes = useMemo(() => {
    return nodesArray.filter((node) => {
      if (!filters.has(node.note.type)) return false;
      if (isolate && localScope && !localScope.has(node.id)) return false;
      return true;
    });
  }, [nodesArray, filters, isolate, localScope]);

  const visibleIds = useMemo(() => new Set(visibleNodes.map((node) => node.id)), [visibleNodes]);

  const visibleEdges = useMemo(
    () => model.edges.filter((edge) => visibleIds.has(edge.a) && visibleIds.has(edge.b)),
    [model, visibleIds],
  );

  const isDimmed = (id: string): boolean => {
    if (path) return !pathSet.has(id);
    if (selectedId && localScope) {
      if (id === selectedId) return false;
      if (!localScope.has(id)) return true;
    }
    if (matches) return !matches.has(id) && id !== selectedId;
    return false;
  };

  const labelCache = useRef(new Map<string, string>()).current;
  const labelFont = (id: string) =>
    id === selectedId || id === hovered || pathSet.has(id)
      ? '600 12px "Inter Variable", Inter, system-ui, sans-serif'
      : '500 10.5px "Inter Variable", Inter, system-ui, sans-serif';

  const labelText = useMemo(() => {
    const fitted = new Map<string, string>();
    for (const node of visibleNodes) {
      fitted.set(node.id, ellipsizeLabel(node.note.title, 168, labelFont(node.id), labelCache));
    }
    return fitted;
    // labelFont reads selectedId/hovered/pathSet, listed below.
  }, [visibleNodes, selectedId, hovered, pathSet, labelCache]);

  const labelPlacement = useMemo(() => {
    const placed = new Map<string, LabelPlacement>();
    const boxes: { x: number; y: number; w: number; h: number }[] = visibleNodes.map((node) => ({
      x: node.x - node.r - 2,
      y: node.y - node.r - 2,
      w: node.r * 2 + 4,
      h: node.r * 2 + 4,
    }));
    const threshold = Math.max(
      (1 - labels / 100) * 7,
      size.width < 640 ? 6.5 : 0,
    );
    const ordered = [...visibleNodes].sort((a, b) => {
      if (a.id === selectedId) return -1;
      if (b.id === selectedId) return 1;
      if (a.id === hovered) return -1;
      if (b.id === hovered) return 1;
      return b.degree - a.degree;
    });
    const intersects = (a: (typeof boxes)[number], b: (typeof boxes)[number]) =>
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
    let used = 0;
    for (const node of ordered) {
      const forced =
        node.id === selectedId ||
        node.id === hovered ||
        pathSet.has(node.id) ||
        Boolean(matches?.has(node.id));
      if (!forced) {
        if (used >= 26) continue;
        if (node.degree < threshold) continue;
        if (isDimmed(node.id)) continue;
      }
      const label = labelText.get(node.id) ?? truncate(node.note.title, 24);
      const measured = measureLabel(label, labelFont(node.id));
      const width = Math.min(210, (measured || label.length * 6.2) + 8);
      const below = { x: node.x - width / 2, y: node.y + node.r + 3, w: width, h: 15 };
      const above = { x: node.x - width / 2, y: node.y - node.r - 18, w: width, h: 15 };
      let chosen: LabelPlacement | null = null;
      for (const position of ["below", "above"] as const) {
        const box = position === "below" ? below : above;
        if (box.x < 4 || box.x + box.w > size.width - 4) continue;
        if (box.y < 6 || box.y + box.h > size.height - 6) continue;
        if (!boxes.some((existing) => intersects(existing, box))) {
          chosen = position;
          break;
        }
      }
      if (!chosen && forced) chosen = node.y > size.height / 2 ? "above" : "below";
      if (chosen) {
        placed.set(node.id, chosen);
        boxes.push(chosen === "below" ? below : above);
        if (!forced) used += 1;
      }
    }
    return placed;
  }, [visibleNodes, selectedId, hovered, labels, size, pathSet, matches, model]);

  useEffect(() => {
    const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    if (reduce) return;
    let frame = 0;
    let last = 0;
    const tick = (time: number) => {
      if (time - last > 46) {
        last = time;
        setPhase((prev) => (prev + 0.006) % 1);
      }
      frame = window.requestAnimationFrame(tick);
    };
    frame = window.requestAnimationFrame(tick);
    return () => window.cancelAnimationFrame(frame);
  }, []);

  const panRef = useRef<{ x: number; y: number; vx: number; vy: number; moved: number } | null>(null);
  const dragRef = useRef<{ id: string; startX: number; startY: number; nx: number; ny: number; moved: number } | null>(
    null,
  );

  const toGraph = (clientX: number, clientY: number) => {
    const rect = ref.current?.getBoundingClientRect();
    if (!rect) return { x: 0, y: 0 };
    return {
      x: (clientX - rect.left - view.x) / view.k,
      y: (clientY - rect.top - view.y) / view.k,
    };
  };

  const onPointerDownBackground = (event: React.PointerEvent<SVGSVGElement>) => {
    if (event.button !== 0) return;
    panRef.current = { x: event.clientX, y: event.clientY, vx: view.x, vy: view.y, moved: 0 };
    event.currentTarget.setPointerCapture(event.pointerId);
  };

  const onPointerMove = (event: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current) {
      const drag = dragRef.current;
      const graph = toGraph(event.clientX, event.clientY);
      const dx = graph.x - drag.startX;
      const dy = graph.y - drag.startY;
      drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
      setPositions((prev) => {
        const next = new Map(prev);
        next.set(drag.id, { x: drag.nx + dx, y: drag.ny + dy });
        return next;
      });
      return;
    }
    if (!panRef.current) return;
    const pan = panRef.current;
    const dx = event.clientX - pan.x;
    const dy = event.clientY - pan.y;
    pan.moved = Math.max(pan.moved, Math.abs(dx) + Math.abs(dy));
    setView((prev) => ({ ...prev, x: pan.vx + dx, y: pan.vy + dy }));
  };

  const onPointerUp = (event: React.PointerEvent<SVGSVGElement>) => {
    if (dragRef.current) {
      const drag = dragRef.current;
      if (drag.moved < 4) {
        onSelect(drag.id, { shift: event.shiftKey });
      }
      dragRef.current = null;
      return;
    }
    if (panRef.current) {
      const moved = panRef.current.moved;
      panRef.current = null;
      if (moved < 4) onClear();
    }
  };

  const minimap = useMemo(() => {
    if (visibleNodes.length === 0 || size.width === 0) return null;
    const pad = 22;
    let minX = Infinity;
    let minY = Infinity;
    let maxX = -Infinity;
    let maxY = -Infinity;
    for (const node of nodesArray) {
      minX = Math.min(minX, node.x - node.r - pad);
      minY = Math.min(minY, node.y - node.r - pad);
      maxX = Math.max(maxX, node.x + node.r + pad);
      maxY = Math.max(maxY, node.y + node.r + pad);
    }
    const w = 168;
    const h = 104;
    const scale = Math.min((w - 12) / Math.max(1, maxX - minX), (h - 12) / Math.max(1, maxY - minY));
    const ox = (w - (maxX - minX) * scale) / 2 - minX * scale;
    const oy = (h - (maxY - minY) * scale) / 2 - minY * scale;
    return { scale, ox, oy, w, h };
  }, [nodesArray, visibleNodes, size.width]);

  const minimapJump = (event: React.PointerEvent<SVGSVGElement>) => {
    if (!minimap) return;
    const rect = event.currentTarget.getBoundingClientRect();
    const gx = (event.clientX - rect.left - minimap.ox) / minimap.scale;
    const gy = (event.clientY - rect.top - minimap.oy) / minimap.scale;
    setView((prev) => ({ ...prev, x: size.width / 2 - gx * prev.k, y: size.height / 2 - gy * prev.k }));
  };

  const viewRect = minimap
    ? {
        x: (0 - view.x) / view.k,
        y: (0 - view.y) / view.k,
        w: size.width / view.k,
        h: size.height / view.k,
      }
    : null;

  return (
    <div ref={ref} className="graph-surface absolute inset-0 overflow-hidden">
      <svg
        className="graph-canvas h-full w-full touch-none select-none"
        onPointerDown={onPointerDownBackground}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onPointerCancel={onPointerUp}
        onContextMenu={(event) => event.preventDefault()}
        aria-label={`Graph of ${model.nodes.length} notes and ${model.linkCount} connections`}
        role="img"
      >
        <defs>
          {[...new Set(model.nodes.map((node) => node.note.type))].map((type) => (
            <radialGradient key={type} id={`halo-${type}`}>
              <stop offset="0%" stopColor={TYPE_COLOR[type]} stopOpacity="0.4" />
              <stop offset="55%" stopColor={TYPE_COLOR[type]} stopOpacity="0.12" />
              <stop offset="100%" stopColor={TYPE_COLOR[type]} stopOpacity="0" />
            </radialGradient>
          ))}
        </defs>

        <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
          {visibleEdges.map((edge) => {
            const a = positions.get(edge.a);
            const b = positions.get(edge.b);
            if (!a || !b) return null;
            const key = edge.a < edge.b ? `${edge.a}~${edge.b}` : `${edge.b}~${edge.a}`;
            const onPath = pathEdges.has(key);
            const near =
              hovered === edge.a ||
              hovered === edge.b ||
              (selectedId !== null && (edge.a === selectedId || edge.b === selectedId));
            return (
              <line
                key={key}
                x1={a.x}
                y1={a.y}
                x2={b.x}
                y2={b.y}
                stroke={onPath ? "#7CE0C3" : near ? "#9ff3dc" : "#7CE0C3"}
                strokeOpacity={onPath ? 0.85 : near ? 0.32 : 0.115}
                strokeWidth={onPath ? 1.9 : 1}
              />
            );
          })}

          {visibleEdges.map((edge, index) => {
            const a = positions.get(edge.a);
            const b = positions.get(edge.b);
            if (!a || !b) return null;
            const key = edge.a < edge.b ? `${edge.a}~${edge.b}` : `${edge.b}~${edge.a}`;
            if (path && !pathEdges.has(key)) return null;
            const t = (phase + (index % 7) * 0.142) % 1;
            return (
              <circle
                key={`p-${key}`}
                cx={a.x + (b.x - a.x) * t}
                cy={a.y + (b.y - a.y) * t}
                r={1.5}
                fill="#b8ffe9"
                opacity={0.55}
              />
            );
          })}

          {visibleNodes.map((node) => {
            const color = heatmap
              ? heatColor(model.maxDegree ? node.degree / model.maxDegree : 0)
              : nodeColors?.get(node.id) ?? TYPE_COLOR[node.note.type];
            const selected = node.id === selectedId;
            const hover = node.id === hovered;
            const onPath = pathSet.has(node.id);
            const dim = isDimmed(node.id);
            const placement = labelPlacement.get(node.id);
            const Icon = TYPE_ICON[node.note.type];
            const iconSize = Math.max(9, node.r * 0.98);
            return (
              <g
                key={node.id}
                transform={`translate(${node.x} ${node.y})`}
                opacity={dim ? 0.18 : 1}
                className="node"
                data-node={node.id}
                tabIndex={0}
                role="button"
                aria-label={`${node.note.title} — ${node.note.type}, ${node.degree} connections`}
                aria-pressed={selected}
                onPointerDown={(event) => {
                  if (event.button !== 0) return;
                  event.stopPropagation();
                  const graph = toGraph(event.clientX, event.clientY);
                  const position = positions.get(node.id) ?? { x: node.x, y: node.y };
                  dragRef.current = {
                    id: node.id,
                    startX: graph.x,
                    startY: graph.y,
                    nx: position.x,
                    ny: position.y,
                    moved: 0,
                  };
                  event.currentTarget.ownerSVGElement?.setPointerCapture(event.pointerId);
                }}
                onPointerEnter={() => {
                  setHovered(node.id);
                  onHoverChange?.(node.id);
                }}
                onPointerLeave={() => {
                  setHovered((current) => (current === node.id ? null : current));
                  onHoverChange?.(null);
                }}
                onDoubleClick={(event) => {
                  event.stopPropagation();
                  onOpenNote(node.id);
                }}
                onContextMenu={(event) => {
                  event.preventDefault();
                  event.stopPropagation();
                  onContextMenu(node.id, event.clientX, event.clientY);
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter" || event.key === " ") {
                    event.preventDefault();
                    onSelect(node.id, { shift: event.shiftKey });
                  }
                }}
              >
                {glow ? <circle r={node.r * 2.4} fill={`url(#halo-${node.note.type})`} /> : null}
                {(selected || onPath) && (
                  <circle
                    r={node.r + 6}
                    fill="none"
                    stroke={onPath ? "#7CE0C3" : color}
                    strokeWidth={1.6}
                    strokeDasharray={onPath ? "3 3" : undefined}
                    opacity={0.9}
                  />
                )}
                <circle
                  r={hover ? node.r + 2 : node.r}
                  fill={color}
                  stroke="#07110f"
                  strokeWidth={1.5}
                />
                <circle r={node.r * 0.78} fill="#ffffff" opacity={0.07} />
                <Icon
                  x={-iconSize / 2}
                  y={-iconSize / 2}
                  width={iconSize}
                  height={iconSize}
                  color="#07110f"
                  strokeWidth={2.1}
                  aria-hidden="true"
                />
                {placement ? (
                  <text
                    className={`node-label ${selected || onPath ? "node-label-strong" : ""}`}
                    y={placement === "above" ? -(node.r + 6) : node.r + 15}
                    textAnchor="middle"
                  >
                    {labelText.get(node.id) ?? truncate(node.note.title, 24)}
                  </text>
                ) : null}
              </g>
            );
          })}
        </g>
      </svg>

      <div className="absolute bottom-[70px] right-3 z-[3] hidden items-center gap-1 rounded-lg border border-white/10 bg-black/55 p-1 backdrop-blur sm:flex">
        <button
          type="button"
          className="graph-icon-btn"
          onClick={() => zoomAt(1 / 1.25)}
          aria-label="Zoom out"
        >
          <Minus className="h-3.5 w-3.5" />
        </button>
        <button
          type="button"
          className="mono min-w-[46px] text-center text-[11px] text-muted hover:text-ink"
          onClick={fit}
          title="Fit graph"
        >
          {Math.round(view.k * 100)}%
        </button>
        <button
          type="button"
          className="graph-icon-btn"
          onClick={() => zoomAt(1.25)}
          aria-label="Zoom in"
        >
          <Plus className="h-3.5 w-3.5" />
        </button>
        <button type="button" className="graph-icon-btn" onClick={fit} aria-label="Fit graph">
          <Maximize2 className="h-3.5 w-3.5" />
        </button>
      </div>

      {minimap && viewRect ? (
        <div className="absolute bottom-[74px] left-3 z-[3] hidden overflow-hidden rounded-lg border border-white/10 bg-black/55 p-2 backdrop-blur sm:block lg:left-[300px]">
          <svg
            width={minimap.w}
            height={minimap.h}
            onPointerDown={minimapJump}
            className="cursor-pointer touch-none"
            aria-label="Minimap — click to move the view"
            role="application"
          >
            {visibleNodes.map((node) => (
              <circle
                key={node.id}
                cx={node.x * minimap.scale + minimap.ox}
                cy={node.y * minimap.scale + minimap.oy}
                r={Math.max(1.1, node.r * minimap.scale * 0.8)}
                fill={heatmap ? heatColor(model.maxDegree ? node.degree / model.maxDegree : 0) : nodeColors?.get(node.id) ?? TYPE_COLOR[node.note.type]}
                opacity={0.75}
              />
            ))}
            <rect
              x={viewRect.x * minimap.scale + minimap.ox}
              y={viewRect.y * minimap.scale + minimap.oy}
              width={Math.max(6, viewRect.w * minimap.scale)}
              height={Math.max(6, viewRect.h * minimap.scale)}
              fill="rgba(124,224,195,0.12)"
              stroke="rgba(124,224,195,0.65)"
              strokeWidth={1}
            />
          </svg>
        </div>
      ) : null}

      <div className="graph-canvas-status pointer-events-none absolute left-3 top-14 z-[2] flex flex-wrap items-center gap-1.5 lg:left-[300px] lg:top-3">
        <span className="chip border-white/10 bg-black/45 text-[10px] backdrop-blur-sm">
          <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
          {truncate(selectedId ? model.byId.get(selectedId)?.note.title ?? "Selection" : "Live index", 28)}
        </span>
        {path ? (
          <span className="chip border-accent/30 bg-accent/10 text-[10px] text-accent">
            Path · {path.length} notes
          </span>
        ) : null}
        {isolate ? (
          <span className="chip border-amber/30 bg-amber/10 text-[10px] text-amber">Isolated</span>
        ) : null}
        {matches ? (
          <span className="chip border-white/10 bg-black/45 text-[10px] text-muted">
            {matches.size} match{matches.size === 1 ? "" : "es"}
          </span>
        ) : null}
      </div>

      <div className="pointer-events-none absolute bottom-[74px] left-1/2 z-[2] hidden -translate-x-1/2 text-center text-[10px] leading-relaxed text-faint sm:block">
        <span className="mono uppercase tracking-[0.1em]">Drag pan</span> · scroll zoom · grab nodes
        <br />
        click focus · shift-click path · right-click menu · I isolate · Esc clear
      </div>

    </div>
  );
}

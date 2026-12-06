import { useEffect, useMemo, useRef, useState } from "react";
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
import { Crosshair, Maximize2, Minus, Network, Plus, RotateCcw } from "lucide-react";
import { TYPE_COLOR, type Note, type NoteType } from "../lib/types";

type LayoutNode = SimulationNodeDatum & {
  id: string;
  note: Note;
  degree: number;
  r: number;
  x: number;
  y: number;
};

type LayoutLink = SimulationLinkDatum<LayoutNode>;

type GraphCanvasProps = {
  notes: Note[];
  filters: Set<NoteType>;
  selectedId: string | null;
  focusActive: boolean;
  onSelect: (id: string) => void;
  onToggleFocus: () => void;
  onResetFilters: () => void;
  onOpenGraph: () => void;
};

function useElementSize<T extends HTMLElement>() {
  const ref = useRef<T | null>(null);
  const [size, setSize] = useState({ width: 0, height: 0 });
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) setSize({ width: Math.round(rect.width), height: Math.round(rect.height) });
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, []);
  return { ref, size };
}

export function GraphCanvas({
  notes,
  filters,
  selectedId,
  focusActive,
  onSelect,
  onToggleFocus,
  onResetFilters,
  onOpenGraph,
}: GraphCanvasProps) {
  const { ref, size } = useElementSize<HTMLDivElement>();
  const [hovered, setHovered] = useState<string | null>(null);
  const [view, setView] = useState({ x: 0, y: 0, k: 1 });
  const drag = useRef({ active: false, moved: 0, startX: 0, startY: 0, ox: 0, oy: 0 });

  const degree = useMemo(() => {
    const map = new Map<string, number>();
    for (const note of notes) map.set(note.id, 0);
    const seen = new Set<string>();
    for (const note of notes) {
      for (const target of note.links) {
        if (!map.has(target) || target === note.id) continue;
        const key = [note.id, target].sort().join("::");
        if (seen.has(key)) continue;
        seen.add(key);
        map.set(note.id, (map.get(note.id) ?? 0) + 1);
        map.set(target, (map.get(target) ?? 0) + 1);
      }
    }
    return map;
  }, [notes]);

  const layout = useMemo(() => {
    const width = size.width || 760;
    const height = size.height || 440;
    const cx = width / 2;
    const cy = height / 2;
    const spread = Math.min(width, height) * 0.34;

    const nodes: LayoutNode[] = notes.map((note, index) => {
      const angle = index * 2.399963;
      const radius = spread * (0.35 + ((index * 37) % 65) / 100);
      return {
        id: note.id,
        note,
        degree: degree.get(note.id) ?? 0,
        r: 6 + Math.min(degree.get(note.id) ?? 0, 7) * 1.55,
        x: cx + Math.cos(angle) * radius,
        y: cy + Math.sin(angle) * radius,
      };
    });
    const byId = new Map(nodes.map((n) => [n.id, n]));

    const links: LayoutLink[] = [];
    const seen = new Set<string>();
    for (const note of notes) {
      for (const target of note.links) {
        if (!byId.has(target) || target === note.id) continue;
        const key = [note.id, target].sort().join("::");
        if (seen.has(key)) continue;
        seen.add(key);
        links.push({
          source: byId.get(note.id)!,
          target: byId.get(target)!,
        });
      }
    }

    const simulation = forceSimulation<LayoutNode>(nodes)
      .force(
        "link",
        forceLink<LayoutNode, LayoutLink>(links)
          .id((d) => d.id)
          .distance((link) => 58 + Math.min((link.source as LayoutNode).degree ?? 0, 8) * 2)
          .strength(0.42),
      )
      .force("charge", forceManyBody<LayoutNode>().strength(-210).distanceMax(360))
      .force("center", forceCenter(cx, cy).strength(0.9))
      .force("collide", forceCollide<LayoutNode>().radius((d) => d.r + 16).strength(0.85))
      .force("x", forceX<LayoutNode>(cx).strength(0.045))
      .force("y", forceY<LayoutNode>(cy).strength(0.06))
      .stop();

    for (let i = 0; i < 320; i += 1) simulation.tick();

    for (const node of nodes) {
      node.x = Math.max(node.r + 14, Math.min(width - node.r - 14, node.x));
      node.y = Math.max(node.r + 22, Math.min(height - node.r - 18, node.y));
    }

    return { nodes, links, byId, width, height };
  }, [notes, degree, size.width, size.height]);

  const visibleTypes = filters;
  const visibleNodes = layout.nodes.filter((n) => visibleTypes.has(n.note.type));
  const visibleIds = new Set(visibleNodes.map((n) => n.id));

  const neighbours = useMemo(() => {
    const set = new Set<string>();
    if (!selectedId) return set;
    for (const note of notes) {
      if (note.id === selectedId) note.links.forEach((id) => set.add(id));
      else if (note.links.includes(selectedId)) set.add(note.id);
    }
    set.add(selectedId);
    return set;
  }, [notes, selectedId]);

  const focusMode = focusActive && Boolean(selectedId);
  const isDimmed = (id: string) => focusMode && !neighbours.has(id);

  const visibleLinks = layout.links.filter(
    (link) =>
      visibleIds.has((link.source as LayoutNode).id) && visibleIds.has((link.target as LayoutNode).id),
  );

  const labels = useMemo(() => {
    const boxes: { x: number; y: number; w: number; h: number }[] = layout.nodes.map((node) => ({
      x: node.x - node.r - 2,
      y: node.y - node.r - 2,
      w: node.r * 2 + 4,
      h: node.r * 2 + 4,
    }));
    const placed = new Map<string, "above" | "below">();
    const ordered = [...visibleNodes].sort((a, b) => {
      if (a.id === selectedId) return -1;
      if (b.id === selectedId) return 1;
      if (a.id === hovered) return -1;
      if (b.id === hovered) return 1;
      return b.degree - a.degree;
    });
    const small = layout.width < 560;
    let count = 0;
    const max = small ? 6 : 20;
    const intersects = (a: (typeof boxes)[number], b: (typeof boxes)[number]) =>
      a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;

    for (const node of ordered) {
      const forced = node.id === selectedId || node.id === hovered;
      if (!forced) {
        if (count >= max) continue;
        if (small && node.degree < 6) continue;
        if (!small && node.degree < 3 && visibleNodes.length > 14) continue;
      }
      const label = node.note.title.length > 22 ? `${node.note.title.slice(0, 21)}…` : node.note.title;
      const width = Math.min(176, label.length * 5.9 + 10);
      const below = { x: node.x - width / 2, y: node.y + node.r + 2, w: width, h: 14 };
      const above = { x: node.x - width / 2, y: node.y - node.r - 16, w: width, h: 14 };
      let chosen: "above" | "below" | null = null;
      for (const position of ["below", "above"] as const) {
        const box = position === "below" ? below : above;
        if (box.x < 2 || box.x + box.w > layout.width - 2) continue;
        if (box.y < 34 || box.y + box.h > layout.height - 40) continue;
        if (!boxes.some((existing) => intersects(existing, box))) {
          chosen = position;
          break;
        }
      }
      if (!chosen && forced) chosen = "below";
      if (chosen) {
        placed.set(node.id, chosen);
        boxes.push(chosen === "below" ? below : above);
        if (!forced) count += 1;
      }
    }
    return placed;
  }, [visibleNodes, selectedId, hovered, layout]);

  const zoomBy = (delta: number) =>
    setView((prev) => ({ ...prev, k: Math.min(2.2, Math.max(0.55, Number((prev.k + delta).toFixed(2)))) }));

  const resetView = () => setView({ x: 0, y: 0, k: 1 });

  const selectedNote = selectedId ? layout.byId.get(selectedId)?.note : undefined;

  return (
    <section className="panel flex flex-col overflow-hidden" aria-labelledby="graph-title">
      <div className="flex items-center justify-between gap-2 border-b border-line px-4 py-3">
        <div className="flex min-w-0 items-center gap-2">
          <h2 id="graph-title" className="text-[13px] font-semibold tracking-[-0.01em]">
            Graph
          </h2>
          <span className="mono truncate text-[10px] text-faint">
            {visibleNodes.length} notes · {visibleLinks.length} connections
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            className="btn btn-secondary btn-sm mr-1 hidden h-7 px-2 sm:inline-flex"
            onClick={onOpenGraph}
          >
            <Network className="h-3 w-3" aria-hidden="true" />
            <span className="ml-1 text-[10.5px]">Open graph</span>
          </button>
          <button
            type="button"
            className="icon-btn h-7 w-7"
            onClick={() => zoomBy(-0.15)}
            aria-label="Zoom out"
          >
            <Minus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <span className="mono w-9 text-center text-[10px] text-faint">{Math.round(view.k * 100)}%</span>
          <button type="button" className="icon-btn h-7 w-7" onClick={() => zoomBy(0.15)} aria-label="Zoom in">
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button type="button" className="icon-btn h-7 w-7" onClick={resetView} aria-label="Fit graph">
            <Maximize2 className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      </div>

      <div ref={ref} className="graph-surface relative h-[330px] w-full touch-none select-none sm:h-[420px] lg:h-[460px]">
        {visibleNodes.length === 0 ? (
          <div className="absolute inset-0 z-10 flex flex-col items-center justify-center px-6 text-center">
            <p className="text-[13px] font-medium">No types visible</p>
            <p className="mt-1 max-w-[240px] text-[11.5px] leading-relaxed text-muted">
              Every filter is off, so the graph has nothing to draw.
            </p>
            <button type="button" className="btn btn-secondary btn-sm mt-3" onClick={onResetFilters}>
              <RotateCcw className="h-3 w-3" aria-hidden="true" />
              Restore all types
            </button>
          </div>
        ) : (
          <svg
            role="group"
            aria-label={`Note graph with ${visibleNodes.length} notes and ${visibleLinks.length} connections`}
            width="100%"
            height="100%"
            viewBox={`0 0 ${layout.width} ${layout.height}`}
            className={`relative z-[1] ${drag.current.active ? "cursor-grabbing" : "cursor-grab"}`}
            onPointerDown={(event) => {
              drag.current = {
                active: true,
                moved: 0,
                startX: event.clientX,
                startY: event.clientY,
                ox: view.x,
                oy: view.y,
              };
              event.currentTarget.setPointerCapture(event.pointerId);
            }}
            onPointerMove={(event) => {
              if (!drag.current.active) return;
              const dx = event.clientX - drag.current.startX;
              const dy = event.clientY - drag.current.startY;
              drag.current.moved = Math.max(drag.current.moved, Math.abs(dx) + Math.abs(dy));
              setView((prev) => ({ ...prev, x: drag.current.ox + dx, y: drag.current.oy + dy }));
            }}
            onPointerUp={() => {
              drag.current.active = false;
            }}
            onPointerCancel={() => {
              drag.current.active = false;
            }}
          >
            <g transform={`translate(${view.x} ${view.y}) scale(${view.k})`}>
              {visibleLinks.map((link) => {
                const source = link.source as LayoutNode;
                const target = link.target as LayoutNode;
                const highlighted =
                  selectedId !== null &&
                  (source.id === selectedId || target.id === selectedId || (!focusMode && neighbours.has(source.id) && neighbours.has(target.id)));
                const dim = focusMode && !(source.id === selectedId || target.id === selectedId);
                return (
                  <line
                    key={`${source.id}-${target.id}`}
                    x1={source.x}
                    y1={source.y}
                    x2={target.x}
                    y2={target.y}
                    stroke={highlighted ? "#7CE0C3" : "#5d8f80"}
                    strokeOpacity={dim ? 0.05 : highlighted ? 0.55 : 0.2}
                    strokeWidth={highlighted ? 1.3 : 0.9}
                  />
                );
              })}

              {visibleNodes.map((node) => {
                const selected = node.id === selectedId;
                const hover = node.id === hovered;
                const dim = isDimmed(node.id);
                const color = TYPE_COLOR[node.note.type];
                const labelPlacement = labels.get(node.id);
                return (
                  <g
                    key={node.id}
                    className="node"
                    transform={`translate(${node.x} ${node.y})`}
                    opacity={dim ? 0.16 : 1}
                    tabIndex={0}
                    role="button"
                    aria-label={`${node.note.title} — ${node.note.type}, ${node.degree} connections`}
                    aria-pressed={selected}
                    onClick={(event) => {
                      event.stopPropagation();
                      if (drag.current.moved < 5) onSelect(node.id);
                    }}
                    onPointerDown={(event) => {
                      event.stopPropagation();
                      drag.current.active = false;
                      drag.current.moved = 0;
                    }}
                    onPointerEnter={() => setHovered(node.id)}
                    onPointerLeave={() => setHovered((current) => (current === node.id ? null : current))}
                    onFocus={() => setHovered(node.id)}
                    onBlur={() => setHovered((current) => (current === node.id ? null : current))}
                    onKeyDown={(event) => {
                      if (event.key === "Enter" || event.key === " ") {
                        event.preventDefault();
                        onSelect(node.id);
                      }
                    }}
                  >
                    {selected ? (
                      <circle r={node.r + 6} fill="none" stroke={color} strokeOpacity={0.45} strokeWidth={1} />
                    ) : null}
                    <circle
                      r={hover && !selected ? node.r + 2 : node.r}
                      fill={color}
                      fillOpacity={0.92}
                      stroke="#0b1214"
                      strokeWidth={2}
                    />
                    {node.degree >= 6 ? (
                      <circle r={2} fill="#0b1214" fillOpacity={0.55} />
                    ) : null}
                    {labelPlacement ? (
                      <text
                        className="node-label"
                        y={labelPlacement === "above" ? -(node.r + 6) : node.r + 12}
                        textAnchor="middle"
                      >
                        {node.note.title.length > 22 ? `${node.note.title.slice(0, 21)}…` : node.note.title}
                      </text>
                    ) : null}
                  </g>
                );
              })}
            </g>
          </svg>
        )}

        <div className="pointer-events-none absolute left-3 top-3 z-[2] flex flex-wrap items-center gap-1.5">
          <span className="chip border-white/10 bg-black/40 text-[10px] backdrop-blur-sm">
            <span className="h-1.5 w-1.5 rounded-full bg-accent" aria-hidden="true" />
            {selectedNote ? selectedNote.title : "Live index"}
          </span>
          {focusMode ? (
            <span className="chip border-accent/30 bg-accent/10 text-[10px] text-accent">Focus on</span>
          ) : null}
        </div>

        <div className="pointer-events-none absolute bottom-3 left-3 z-[2] hidden items-center gap-2 text-[10px] text-faint sm:flex">
          <span>Drag to pan</span>
          <span aria-hidden="true">·</span>
          <span>Click to inspect</span>
          <span aria-hidden="true">·</span>
          <span className="flex items-center gap-1">
            <Crosshair className="h-3 w-3" aria-hidden="true" /> F to focus
          </span>
        </div>

        {selectedNote ? (
          <div className="absolute bottom-3 right-3 z-[2] flex items-center gap-1.5">
            <button
              type="button"
              onClick={onToggleFocus}
              className={`btn btn-sm border backdrop-blur-sm ${
                focusActive
                  ? "border-accent/40 bg-accent/15 text-accent"
                  : "border-white/10 bg-black/40 text-muted hover:text-ink"
              }`}
              aria-pressed={focusActive}
            >
              <Crosshair className="h-3 w-3" aria-hidden="true" />
              {focusActive ? "Unfocus" : "Focus"}
            </button>
          </div>
        ) : null}
      </div>
    </section>
  );
}

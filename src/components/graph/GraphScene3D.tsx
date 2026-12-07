import { useCallback, useEffect, useMemo, useRef } from "react";
import {
  buildSceneModel,
  depthSet,
  heatColor,
  isNodeVisible,
  truncate,
  type ForceSettings,
  type GraphModel,
  type NodeVisibility,
  type Vec3,
} from "../../lib/graph";
import { TYPE_COLOR, type NoteType } from "../../lib/types";

type Props = {
  model: GraphModel;
  filters: Set<NoteType>;
  selectedId: string | null;
  path: string[] | null;
  isolate: boolean;
  depth: number;
  query: string;
  heatmap: boolean;
  hubLabels: boolean;
  particleFlow: boolean;
  autoRotate: boolean;
  starfield: boolean;
  forces: ForceSettings;
  onSelect: (id: string, options: { shift: boolean }) => void;
  onClear: () => void;
  onOpenNote: (id: string) => void;
  onContextMenu: (id: string, x: number, y: number) => void;
  fitSignal: number;
  nodeColors?: Map<string, string> | null;
};

type Projected = { id: string; x: number; y: number; radius: number; depth: number };

function mulberry32(seed: number) {
  let value = seed;
  return () => {
    value |= 0;
    value = (value + 0x6d2b79f5) | 0;
    let t = Math.imul(value ^ (value >>> 15), 1 | value);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

const STARS = (() => {
  const random = mulberry32(42);
  return Array.from({ length: 420 }, () => ({
    x: (random() - 0.5) * 2400,
    y: (random() - 0.5) * 1600,
    z: (random() - 0.5) * 2200,
    r: 0.4 + random() * 1.2,
    a: 0.18 + random() * 0.55,
  }));
})();

export function GraphScene3D({
  model,
  filters,
  selectedId,
  path,
  isolate,
  depth,
  query,
  heatmap,
  hubLabels,
  particleFlow,
  autoRotate,
  starfield,
  forces,
  onSelect,
  onClear,
  onOpenNote,
  onContextMenu,
  fitSignal,
  nodeColors,
}: Props) {
  const wrapRef = useRef<HTMLDivElement | null>(null);
  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const sizeRef = useRef({ width: 0, height: 0 });
  const camera = useRef({ yaw: -0.45, pitch: 0.34, distance: 780 });
  const projectedRef = useRef<Projected[]>([]);
  const hoverRef = useRef<string | null>(null);
  const selectedRef = useRef(selectedId);
  const optionsRef = useRef({ heatmap, hubLabels, particleFlow, autoRotate, starfield, filters, query, depth, path, isolate });
  const dragRef = useRef<{ x: number; y: number; moved: number; active: boolean } | null>(null);
  const lastInteraction = useRef(0);

  selectedRef.current = selectedId;
  optionsRef.current = { heatmap, hubLabels, particleFlow, autoRotate, starfield, filters, query, depth, path, isolate };

  const scene = useMemo(() => buildSceneModel(model, { forces, labelMax: 120 }), [model, forces]);
  const positions = useMemo(
    () => new Map<string, Vec3>(scene.nodes.map((node) => [node.id, node.world])),
    [scene],
  );

  const queryMatches = useMemo(() => {
    const term = query.trim().toLowerCase();
    if (!term) return null;
    const set = new Set<string>();
    for (const node of model.nodes) {
      const haystack = `${node.note.title} ${node.note.summary}`.toLowerCase();
      if (haystack.includes(term)) set.add(node.id);
    }
    return set;
  }, [model, query]);

  const fit = useCallback(() => {
    camera.current = { yaw: -0.45, pitch: 0.34, distance: 780 };
    lastInteraction.current = 0;
  }, []);

  useEffect(() => {
    if (fitSignal > 0) fit();
  }, [fitSignal, fit]);

  useEffect(() => {
    const wrap = wrapRef.current;
    const canvas = canvasRef.current;
    if (!wrap || !canvas) return;
    const observer = new ResizeObserver((entries) => {
      const rect = entries[0]?.contentRect;
      if (rect) sizeRef.current = { width: rect.width, height: rect.height };
    });
    observer.observe(wrap);
    const rect = wrap.getBoundingClientRect();
    sizeRef.current = { width: rect.width, height: rect.height };
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const onWheel = (event: WheelEvent) => {
      event.preventDefault();
      camera.current.distance = Math.min(1500, Math.max(330, camera.current.distance * Math.exp(event.deltaY * 0.0012)));
    };
    canvas.addEventListener("wheel", onWheel, { passive: false });
    return () => canvas.removeEventListener("wheel", onWheel);
  }, []);

  useEffect(() => {
    const canvas = canvasRef.current;
    const context = canvas?.getContext("2d");
    if (!canvas || !context) return;
    let frame = 0;
    let phase = 0;

    const rotate = (point: Vec3) => {
      const { yaw, pitch } = camera.current;
      const cosY = Math.cos(yaw);
      const sinY = Math.sin(yaw);
      const cosP = Math.cos(pitch);
      const sinP = Math.sin(pitch);
      const x1 = point.x * cosY - point.z * sinY;
      const z1 = point.x * sinY + point.z * cosY;
      const y1 = point.y * cosP - z1 * sinP;
      const z2 = point.y * sinP + z1 * cosP;
      return { x: x1, y: y1, z: z2 };
    };

    const draw = () => {
      const { width, height } = sizeRef.current;
      const dpr = Math.min(2, window.devicePixelRatio || 1);
      if (canvas.width !== Math.round(width * dpr) || canvas.height !== Math.round(height * dpr)) {
        canvas.width = Math.round(width * dpr);
        canvas.height = Math.round(height * dpr);
      }
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.clearRect(0, 0, width, height);

      const options = optionsRef.current;
      const distance = camera.current.distance;
      const focal = 860;
      const cx = width / 2;
      const cy = height / 2;

      const project = (point: Vec3) => {
        const rotated = rotate(point);
        const depthValue = rotated.z + distance;
        if (depthValue < 40) return null;
        const scale = focal / depthValue;
        return {
          x: cx + rotated.x * scale,
          y: cy + rotated.y * scale,
          scale,
          depth: depthValue,
        };
      };

      // starfield
      if (options.starfield) {
        for (const star of STARS) {
          const projected = project({ x: star.x, y: star.y, z: star.z });
          if (!projected) continue;
          const alpha = star.a * Math.min(1, 900 / projected.depth);
          if (projected.x < -20 || projected.x > width + 20 || projected.y < -20 || projected.y > height + 20) continue;
          context.beginPath();
          context.fillStyle = `rgba(214, 236, 230, ${alpha})`;
          context.arc(projected.x, projected.y, Math.max(0.35, star.r * projected.scale * 0.7), 0, Math.PI * 2);
          context.fill();
        }
      }

      // background bloom
      const bloom = context.createRadialGradient(cx, cy, 20, cx, cy, Math.max(width, height) * 0.55);
      bloom.addColorStop(0, "rgba(124,224,195,0.09)");
      bloom.addColorStop(0.45, "rgba(124,224,195,0.03)");
      bloom.addColorStop(1, "rgba(0,0,0,0)");
      context.fillStyle = bloom;
      context.fillRect(0, 0, width, height);

      const selected = selectedRef.current;
      const hovered = hoverRef.current;
      const scope = selected ? depthSet(model.adjacency, selected, Math.max(1, options.depth)) : null;
      const visibility: NodeVisibility = { filters: options.filters, isolate: options.isolate, scope };
      const visibleNodes = model.nodes.filter((node) => isNodeVisible(node, visibility));
      const visibleIds = new Set(visibleNodes.map((node) => node.id));
      const pathSet = new Set(options.path ?? []);
      const matches = options.query ? queryMatches : null;

      const isDim = (id: string) => {
        if (options.path) return !pathSet.has(id);
        if (selected && scope) return !scope.has(id);
        if (matches) return !matches.has(id) && id !== selected;
        return false;
      };

      const links = model.edges.filter((edge) => visibleIds.has(edge.a) && visibleIds.has(edge.b));

      // links
      for (const edge of links) {
        const from = positions.get(edge.a);
        const to = positions.get(edge.b);
        if (!from || !to) continue;
        const a = project(from);
        const b = project(to);
        if (!a || !b) continue;
        const dim = isDim(edge.a) && isDim(edge.b);
        const near = edge.a === selected || edge.b === selected || edge.a === hovered || edge.b === hovered;
        context.beginPath();
        context.strokeStyle = near ? "rgba(159,243,220,0.42)" : "rgba(124,224,195,0.13)";
        context.globalAlpha = dim ? 0.25 : 1;
        context.lineWidth = near ? 1.4 : 0.9;
        context.moveTo(a.x, a.y);
        context.lineTo(b.x, b.y);
        context.stroke();
        context.globalAlpha = 1;

        if (options.particleFlow) {
          for (let k = 0; k < 2; k += 1) {
            const t = (phase + k * 0.5 + edge.a.length * 0.013) % 1;
            const point = project({
              x: from.x + (to.x - from.x) * t,
              y: from.y + (to.y - from.y) * t,
              z: from.z + (to.z - from.z) * t,
            });
            if (!point) continue;
            context.beginPath();
            context.fillStyle = "rgba(184,255,233,0.75)";
            context.arc(point.x, point.y, Math.max(0.7, point.scale * 1.15), 0, Math.PI * 2);
            context.fill();
          }
        }
      }

      // nodes
      const drawList: (Projected & { color: string; degree: number; title: string })[] = [];
      for (const node of visibleNodes) {
        const point = positions.get(node.id);
        if (!point) continue;
        const projected = project(point);
        if (!projected) continue;
        const color = options.heatmap
          ? heatColor(model.maxDegree ? node.degree / model.maxDegree : 0)
          : nodeColors?.get(node.id) ?? TYPE_COLOR[node.note.type];
        drawList.push({
          id: node.id,
          x: projected.x,
          y: projected.y,
          radius: Math.max(3, node.r * projected.scale * 1.25),
          depth: projected.depth,
          color,
          degree: node.degree,
          title: node.note.title,
        });
      }
      drawList.sort((a, b) => b.depth - a.depth);
      projectedRef.current = drawList;

      for (const item of drawList) {
        const dim = isDim(item.id);
        const alpha = dim ? 0.2 : 1;
        const isSelected = item.id === selected;
        const onPath = pathSet.has(item.id);

        const halo = context.createRadialGradient(item.x, item.y, 0, item.x, item.y, item.radius * 2.5);
        halo.addColorStop(0, `${hexToRgba(item.color, 0.42 * alpha)}`);
        halo.addColorStop(0.55, `${hexToRgba(item.color, 0.14 * alpha)}`);
        halo.addColorStop(1, hexToRgba(item.color, 0));
        context.fillStyle = halo;
        context.beginPath();
        context.arc(item.x, item.y, item.radius * 2.5, 0, Math.PI * 2);
        context.fill();

        context.globalAlpha = alpha;
        context.beginPath();
        context.fillStyle = item.color;
        context.arc(item.x, item.y, item.radius, 0, Math.PI * 2);
        context.fill();
        context.strokeStyle = "rgba(7,17,15,0.9)";
        context.lineWidth = 1.2;
        context.stroke();

        context.beginPath();
        context.fillStyle = "rgba(255,255,255,0.14)";
        context.arc(item.x, item.y, Math.max(0.6, item.radius * 0.62), 0, Math.PI * 2);
        context.fill();

        if (isSelected || onPath) {
          context.beginPath();
          context.strokeStyle = onPath ? "rgba(124,224,195,0.95)" : hexToRgba(item.color, 0.95);
          context.lineWidth = 1.4;
          context.setLineDash(onPath ? [4, 3] : []);
          context.arc(item.x, item.y, item.radius + 5, 0, Math.PI * 2);
          context.stroke();
          context.setLineDash([]);
        }

        context.globalAlpha = 1;
      }

      const intersects = (
        a: { x: number; y: number; w: number; h: number },
        b: { x: number; y: number; w: number; h: number },
      ) => a.x < b.x + b.w && a.x + a.w > b.x && a.y < b.y + b.h && a.y + a.h > b.y;
      const occupied = drawList.map((item) => ({
        x: item.x - item.radius - 3,
        y: item.y - item.radius - 3,
        w: item.radius * 2 + 6,
        h: item.radius * 2 + 6,
      }));
      const rank = (id: string) => (id === selected ? 1000 : id === hovered ? 900 : 0);
      const candidates = [...drawList].sort(
        (a, b) => rank(b.id) - rank(a.id) || b.degree - a.degree || a.depth - b.depth,
      );
      let placedLabels = 0;
      for (const item of candidates) {
        const isSelected = item.id === selected;
        const isHovered = item.id === hovered;
        const onPath = pathSet.has(item.id);
        const show =
          isSelected ||
          isHovered ||
          onPath ||
          (options.hubLabels && item.degree >= 4 && !isDim(item.id)) ||
          Boolean(matches?.has(item.id));
        if (!show) continue;
        if (!isSelected && !isHovered && placedLabels >= 9) continue;
        const text = truncate(item.title, 22);
        context.font = `${isSelected || isHovered ? 600 : 500} ${isSelected ? 15 : 12.5}px "Inter Variable", Inter, system-ui, sans-serif`;
        const textWidth = context.measureText(text).width;
        const above = { x: item.x - textWidth / 2 - 3, y: item.y - item.radius - 25, w: textWidth + 6, h: 17 };
        const below = { x: item.x - textWidth / 2 - 3, y: item.y + item.radius + 8, w: textWidth + 6, h: 17 };
        let box = [above, below].find(
          (candidate) =>
            candidate.x > 4 &&
            candidate.x + candidate.w < width - 4 &&
            !occupied.some((existing) => intersects(existing, candidate)),
        );
        if (!box && (isSelected || isHovered)) box = below;
        if (!box) continue;
        context.textAlign = "center";
        context.textBaseline = "middle";
        context.lineWidth = 3;
        context.strokeStyle = "rgba(4,10,9,0.9)";
        context.strokeText(text, item.x, box.y + box.h / 2);
        context.fillStyle = isSelected || isHovered ? "#f1fbf7" : "rgba(231,241,238,0.86)";
        context.fillText(text, item.x, box.y + box.h / 2);
        occupied.push(box);
        if (!isSelected && !isHovered) placedLabels += 1;
      }
    };

    const animate = () => {
      const options = optionsRef.current;
      if (options.autoRotate && !dragRef.current) {
        camera.current.yaw += 0.0014;
      }
      phase = (phase + 0.007) % 1;
      draw();
      frame = window.requestAnimationFrame(animate);
    };
    frame = window.requestAnimationFrame(animate);
    return () => window.cancelAnimationFrame(frame);
  }, [model, positions, queryMatches]);

  const pick = (clientX: number, clientY: number): Projected | null => {
    const rect = canvasRef.current?.getBoundingClientRect();
    if (!rect) return null;
    const x = clientX - rect.left;
    const y = clientY - rect.top;
    let best: Projected | null = null;
    let bestDepth = Infinity;
    for (const item of projectedRef.current) {
      const dx = x - item.x;
      const dy = y - item.y;
      if (dx * dx + dy * dy <= (item.radius + 8) ** 2 && item.depth < bestDepth) {
        best = item;
        bestDepth = item.depth;
      }
    }
    return best;
  };

  return (
    <div ref={wrapRef} className="absolute inset-0 overflow-hidden bg-[#050b0a]">
      <canvas
        ref={canvasRef}
        className="h-full w-full touch-none"
        aria-label={`3D graph of ${model.nodes.length} notes and ${model.linkCount} connections`}
        onPointerDown={(event) => {
          if (event.button !== 0) return;
          dragRef.current = { x: event.clientX, y: event.clientY, moved: 0, active: true };
          event.currentTarget.setPointerCapture(event.pointerId);
        }}
        onPointerMove={(event) => {
          const drag = dragRef.current;
          if (drag && drag.active) {
            const dx = event.clientX - drag.x;
            const dy = event.clientY - drag.y;
            drag.moved = Math.max(drag.moved, Math.abs(dx) + Math.abs(dy));
            if (drag.moved > 3) {
              camera.current.yaw += dx * 0.0055;
              camera.current.pitch = Math.max(-1.25, Math.min(1.25, camera.current.pitch + dy * 0.004));
              drag.x = event.clientX;
              drag.y = event.clientY;
              lastInteraction.current = Date.now();
            }
            return;
          }
          const hit = pick(event.clientX, event.clientY);
          hoverRef.current = hit?.id ?? null;
          if (canvasRef.current) {
            canvasRef.current.style.cursor = hit ? "pointer" : "grab";
          }
        }}
        onPointerUp={(event) => {
          const drag = dragRef.current;
          dragRef.current = null;
          if (!drag) return;
          if (drag.moved < 5) {
            const hit = pick(event.clientX, event.clientY);
            if (hit) onSelect(hit.id, { shift: event.shiftKey });
            else onClear();
          }
        }}
        onDoubleClick={(event) => {
          const hit = pick(event.clientX, event.clientY);
          if (hit) onOpenNote(hit.id);
        }}
        onContextMenu={(event) => {
          event.preventDefault();
          const hit = pick(event.clientX, event.clientY);
          if (hit) onContextMenu(hit.id, event.clientX, event.clientY);
        }}
      />
    </div>
  );
}

function hexToRgba(color: string, alpha: number): string {
  if (color.startsWith("rgb")) {
    const [r, g, b] = color.replace(/[^0-9,]/g, "").split(",").map(Number);
    return `rgba(${r}, ${g}, ${b}, ${alpha})`;
  }
  const hex = color.replace("#", "");
  const r = parseInt(hex.slice(0, 2), 16);
  const g = parseInt(hex.slice(2, 4), 16);
  const b = parseInt(hex.slice(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

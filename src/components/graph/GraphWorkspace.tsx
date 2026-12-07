import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  Box,
  ChevronLeft,
  Copy,
  Crosshair,
  Eye,
  Filter,
  HelpCircle,
  Maximize2,
  MousePointer2,
  PanelLeft,
  Play,
  Search,
  Square,
  X,
} from "lucide-react";
import { Logo } from "../ui";
import {
  GRAPH_RENDER_CAP,
  buildGraph,
  capGraphModel,
  detectCommunities,
  explainPath,
  shortestPath,
  truncate,
  withinDays,
  type ForceSettings,
} from "../../lib/graph";
import {
  NOTE_TYPES,
  TYPE_COLOR,
  TYPE_LABEL,
  type Note,
  type NoteType,
} from "../../lib/types";
import { GraphCanvas2D } from "./GraphCanvas2D";
import { GraphScene3D } from "./GraphScene3D";
import type { ToastTone } from "../Toasts";

type Props = {
  notes: Note[];
  filters: Set<NoteType>;
  selectedId: string | null;
  onSelect: (id: string | null) => void;
  onOpenNote: (id: string) => void;
  onToggleType: (type: NoteType) => void;
  onResetFilters: () => void;
  onToast: (tone: ToastTone, title: string, description?: string) => void;
  onDesk: () => void;
};

type Mode = "2d" | "3d";
type ContextMenu = { id: string; x: number; y: number };

const MODE_KEY = "signal-desk.graph.mode.v1";

export function GraphWorkspace({
  notes,
  filters,
  selectedId,
  onSelect,
  onOpenNote,
  onToggleType,
  onResetFilters,
  onToast,
  onDesk,
}: Props) {
  const counts = useMemo(() => {
    const map = new Map<NoteType, number>();
    for (const note of notes) map.set(note.type, (map.get(note.type) ?? 0) + 1);
    return map;
  }, [notes]);

  const [mode, setMode] = useState<Mode>(() => {    try {
      const stored = window.localStorage.getItem(MODE_KEY);
      return stored === "3d" ? "3d" : "2d";
    } catch {
      return "2d";
    }
  });
  const [query, setQuery] = useState("");
  const [labels, setLabels] = useState(55);
  const [glow, setGlow] = useState(true);
  const [heatmap, setHeatmap] = useState(false);
  const [forces, setForces] = useState<ForceSettings>({ repel: 285, linkDistance: 86, gravity: 0.07 });
  const [depth, setDepth] = useState(1);
  const [isolate, setIsolate] = useState(false);
  const [path, setPath] = useState<string[] | null>(null);
  const [tour, setTour] = useState(false);
  const [help, setHelp] = useState(false);
  const [menu, setMenu] = useState<ContextMenu | null>(null);
  const [expanded, setExpanded] = useState(false);
  const [railCollapsed, setRailCollapsed] = useState(false);
  const [mobileRail, setMobileRail] = useState(false);
  const [mobileFilter, setMobileFilter] = useState(false);
  const [fitSignal, setFitSignal] = useState(0);
  const [hubLabels, setHubLabels] = useState(true);
  const [particles, setParticles] = useState(true);
  const [autoRotate, setAutoRotate] = useState(true);
  const [starfield, setStarfield] = useState(true);
  const [community, setCommunity] = useState(false);
  const [inferred, setInferred] = useState(false);
  const [span, setSpan] = useState(0);

  const viewNotes = useMemo(() => withinDays(notes, span), [notes, span]);
  const model = useMemo(() => buildGraph(viewNotes, { infer: inferred }), [viewNotes, inferred]);
  const [renderAll, setRenderAll] = useState(false);
  const drawn = useMemo(
    () =>
      renderAll
        ? { model, hidden: 0, total: model.nodes.length }
        : capGraphModel(model, GRAPH_RENDER_CAP, path ?? (selectedId ? [selectedId] : [])),
    [model, renderAll, path, selectedId],
  );
  const clusters = useMemo(() => detectCommunities(model), [model]);
  const nodeColors = useMemo(() => {
    if (!community || heatmap) return null;
    const map = new Map<string, string>();
    for (const [id, index] of clusters.byNote) {
      map.set(id, clusters.list[index]?.color ?? "#2fbfa0");
    }
    return map;
  }, [community, heatmap, clusters]);
  const pathSteps = useMemo(() => (path ? explainPath(model, path) : []), [path, model]);

  const searchRef = useRef<HTMLInputElement>(null);
  const selectRef = useRef(onSelect);
  selectRef.current = onSelect;

  useEffect(() => {
    try {
      window.localStorage.setItem(MODE_KEY, mode);
    } catch {
      /* storage can be unavailable; the mode still works for this session */
    }
  }, [mode]);

  const selected = selectedId ? model.byId.get(selectedId) ?? null : null;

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

  const hubs = useMemo(
    () => [...model.nodes].sort((a, b) => b.degree - a.degree || a.note.title.localeCompare(b.note.title)),
    [model],
  );

  const related = useMemo(() => {
    if (!selected) return [];
    return [...(model.adjacency.get(selected.id) ?? [])]
      .map((id) => model.byId.get(id))
      .filter((node): node is NonNullable<typeof node> => Boolean(node))
      .sort((a, b) => b.degree - a.degree)
      .slice(0, 6);
  }, [model, selected]);

  const focus = useCallback(() => {
    selectRef.current(null);
    setPath(null);
    setIsolate(false);
    setMenu(null);
  }, []);

  const handleSelect = useCallback(
    (id: string, options: { shift: boolean }) => {
      setTour(false);
      setMenu(null);
      if (options.shift) {
        if (!selectedId) {
          selectRef.current(id);
          return;
        }
        if (selectedId === id) return;
        const route = shortestPath(model.adjacency, selectedId, id);
        if (route) {
          setPath(route);
          setIsolate(false);
          setMenu(null);
        } else {
          onToast(
            "info",
            "No path between these notes",
            `“${truncate(model.byId.get(selectedId)?.note.title ?? "Note", 26)}” and “${truncate(
              model.byId.get(id)?.note.title ?? "note",
              26,
            )}” are not connected yet.`,
          );
        }
        return;
      }
      setPath(null);
      selectRef.current(id);
    },
    [model, selectedId, onToast],
  );

  const toggleIsolate = useCallback(() => {
    if (!selectedId) {
      onToast("info", "Pick a note first", "Click a node, then press I to isolate its neighbourhood.");
      return;
    }
    setIsolate((value) => !value);
  }, [selectedId, onToast]);

  const fit = () => setFitSignal((value) => value + 1);

  const clear = useCallback(() => {
    if (menu) {
      setMenu(null);
      return;
    }
    if (path) {
      setPath(null);
      return;
    }
    if (isolate) {
      setIsolate(false);
      return;
    }
    if (selectedId) {
      selectRef.current(null);
    }
  }, [menu, path, isolate, selectedId]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        Boolean(target) &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(target!.tagName) || target!.isContentEditable);
      if (event.key === "Escape") {
        if (typing) {
          (target as HTMLInputElement).blur();
          return;
        }
        clear();
        return;
      }
      if (typing || event.metaKey || event.ctrlKey || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === "i") {
        event.preventDefault();
        toggleIsolate();
      }
      if (key === "f") {
        event.preventDefault();
        fit();
      }
      if (key === "g") {
        event.preventDefault();
        setMode((value) => (value === "2d" ? "3d" : "2d"));
      }
      if (event.key === "/") {
        event.preventDefault();
        setMobileRail(true);
        window.setTimeout(() => searchRef.current?.focus(), 60);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [clear, toggleIsolate]);

  useEffect(() => {
    if (!tour) return;
    const tourNodes = hubs.slice(0, 7);
    if (tourNodes.length === 0) return;
    let index = 0;
    const step = () => {
      const node = tourNodes[index % tourNodes.length];
      index += 1;
      setPath(null);
      selectRef.current(node.id);
    };
    step();
    const timer = window.setInterval(step, 2600);
    return () => window.clearInterval(timer);
  }, [tour, hubs]);

  useEffect(() => {
    setExpanded(false);
  }, [selectedId]);

  const copyLink = async (id: string) => {
    const note = model.byId.get(id)?.note;
    if (!note) return;
    try {
      await navigator.clipboard.writeText(`[[${note.title}]]`);
      onToast("success", "Wiki-link copied", `[[${truncate(note.title, 32)}]]`);
    } catch {
      onToast("info", "Could not copy", "The clipboard is blocked in this browser.");
    }
    setMenu(null);
  };

  const bodyPreview = selected
    ? truncate(selected.note.body.join(" ").replace(/\s+/g, " "), expanded ? 2200 : 260)
    : "";

  const modeToggle = (
    <div className="flex items-center gap-0.5 rounded-full border border-white/10 bg-white/[0.03] p-0.5">
      {(["2d", "3d"] as const).map((value) => (
        <button
          key={value}
          type="button"
          onClick={() => setMode(value)}
          aria-pressed={mode === value}
          className={`rounded-full px-2.5 py-1 text-[11px] font-medium uppercase tracking-[0.06em] transition-colors ${
            mode === value ? "bg-accent/20 text-accent" : "text-muted hover:text-ink"
          }`}
        >
          {value}
        </button>
      ))}
    </div>
  );

  const rail = (
    <aside
      className={`graph-rail graph-rail-left ${railCollapsed ? "graph-rail-collapsed" : ""} ${
        mobileRail ? "graph-rail-open" : ""
      }`}
      aria-label="Graph controls"
    >
      <div className="flex items-start justify-between gap-2 px-3.5 pt-3.5">
        <div className="flex min-w-0 items-center gap-2.5">
          <Logo size={32} />
          <div className="min-w-0">
            <div className="truncate text-[13px] font-semibold tracking-[-0.01em]">Signal Desk</div>
            <div className="mono truncate text-[9.5px] text-faint">
              {notes.length} notes · {model.linkCount} connections
            </div>
          </div>
        </div>
        <button
          type="button"
          className="graph-icon-btn -mr-1"
          onClick={() => {
            setRailCollapsed(true);
            setMobileRail(false);
          }}
          aria-label="Collapse the controls panel"
        >
          <ChevronLeft className="h-4 w-4" />
        </button>
      </div>

      <div className="mt-3 px-3">
        <div className="graph-search">
          <Search className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
          <input
            ref={searchRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search the brain..."
            aria-label="Search the graph"
            className="min-w-0 flex-1 bg-transparent text-[12px] text-ink outline-none placeholder:text-faint"
          />
          {query ? (
            <button
              type="button"
              onClick={() => {
                setQuery("");
                searchRef.current?.focus();
              }}
              className="text-faint hover:text-ink"
              aria-label="Clear search"
            >
              <X className="h-3.5 w-3.5" />
            </button>
          ) : null}
        </div>
        <div className="mt-2 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={onDesk}
            className="text-[11px] text-muted transition-colors hover:text-accent"
          >
            ← Desk
          </button>
          {mode === "3d" ? (
            <button
              type="button"
              onClick={() => setMode("2d")}
              className="text-[11px] text-muted transition-colors hover:text-accent"
            >
              back to 2D
            </button>
          ) : (
            <button
              type="button"
              onClick={() => setMode("3d")}
              className="text-[11px] text-muted transition-colors hover:text-accent"
            >
              Open 3D view →
            </button>
          )}
        </div>
        {matches ? (
          <div className="mono mt-1 text-[9.5px] text-faint">
            {matches.size} matching {matches.size === 1 ? "note" : "notes"}
          </div>
        ) : null}
      </div>

      <div className="mt-3 min-h-0 flex-1 overflow-y-auto px-3 pb-3">
        <div className="graph-section-label">Inspector</div>
        {selected ? (
          <div className="rounded-lg border border-white/10 bg-white/[0.035] p-3">
            <div className="flex items-start gap-2">
              <span
                className="mt-1.5 h-2 w-2 shrink-0 rounded-full"
                style={{ background: TYPE_COLOR[selected.note.type] }}
                aria-hidden="true"
              />
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={() => onOpenNote(selected.note.id)}
                  className="block max-w-full truncate text-left text-[13px] font-medium text-ink hover:text-accent"
                  title={selected.note.title}
                >
                  {selected.note.title}
                </button>
                <div className="mono mt-0.5 text-[9.5px] uppercase tracking-[0.08em] text-faint">
                  {TYPE_LABEL[selected.note.type]} · {selected.degree} connection{selected.degree === 1 ? "" : "s"}
                </div>
              </div>
            </div>
            <p className="mt-2 text-[11.5px] leading-[1.55] text-muted">{bodyPreview || "No body text in this note yet."}</p>
            {selected.note.body.join(" ").length > 260 ? (
              <button
                type="button"
                onClick={() => setExpanded((value) => !value)}
                className="mt-1 text-[10.5px] text-accent underline-offset-2 hover:underline"
              >
                {expanded ? "Show less" : "Show more"}
              </button>
            ) : null}

            <div className="mt-3 flex items-center gap-1.5">
              <span className="mono mr-1 text-[9px] uppercase tracking-[0.12em] text-faint">Depth</span>
              {[1, 2, 3].map((value) => (
                <button
                  key={value}
                  type="button"
                  onClick={() => setDepth(value)}
                  aria-pressed={depth === value}
                  className={`mono h-[22px] w-[22px] rounded border text-[10.5px] transition-colors ${
                    depth === value
                      ? "border-accent/50 bg-accent/15 text-accent"
                      : "border-white/10 text-muted hover:text-ink"
                  }`}
                >
                  {value}
                </button>
              ))}
              <button
                type="button"
                onClick={toggleIsolate}
                aria-pressed={isolate}
                className={`ml-auto flex items-center gap-1 rounded border px-1.5 py-0.5 text-[10px] transition-colors ${
                  isolate
                    ? "border-accent/40 bg-accent/12 text-accent"
                    : "border-white/10 text-muted hover:text-ink"
                }`}
              >
                <Eye className="h-3 w-3" aria-hidden="true" />
                Isolate
              </button>
            </div>

            {related.length > 0 ? (
              <ul className="mt-3 space-y-0.5 border-t border-white/8 pt-2">
                {related.map((node) => (
                  <li key={node.id}>
                    <button
                      type="button"
                      onClick={() => handleSelect(node.id, { shift: false })}
                      className="flex w-full items-center gap-1.5 rounded px-1 py-1 text-left text-[11px] text-muted transition-colors hover:bg-white/[0.05] hover:text-ink"
                    >
                      <span
                        className="h-1.5 w-1.5 shrink-0 rounded-full"
                        style={{ background: TYPE_COLOR[node.note.type] }}
                        aria-hidden="true"
                      />
                      <span className="truncate">{node.note.title}</span>
                      <span className="mono ml-auto text-[9.5px] text-faint">{node.degree}</span>
                    </button>
                  </li>
                ))}
              </ul>
            ) : null}
          </div>
        ) : (
          <p className="rounded-lg border border-dashed border-white/10 px-3 py-2.5 text-[11px] leading-[1.6] text-faint">
            Click a node to inspect it — and read its actual note. Right-click for actions, shift-click a second node for
            the path.
          </p>
        )}

        <div className="graph-section-label mt-3">Top hubs</div>
        <ul className="space-y-0.5">
          {hubs.slice(0, 6).map((node) => (
            <li key={node.id}>
              <button
                type="button"
                onClick={() => handleSelect(node.id, { shift: false })}
                className={`flex w-full items-center gap-2 rounded px-1.5 py-1 text-left text-[11.5px] transition-colors hover:bg-white/[0.05] ${
                  node.id === selectedId ? "bg-white/[0.06] text-ink" : "text-muted hover:text-ink"
                }`}
              >
                <span
                  className="h-[7px] w-[7px] shrink-0 rounded-full"
                  style={{ background: TYPE_COLOR[node.note.type], boxShadow: `0 0 0 3px ${TYPE_COLOR[node.note.type]}18` }}
                  aria-hidden="true"
                />
                <span className="truncate">{node.note.title}</span>
                <span className="mono ml-auto text-[10px] text-faint">{node.degree}</span>
              </button>
            </li>
          ))}
        </ul>

        <div className="graph-section-label mt-3">Forces</div>
        <div className="graph-card space-y-2 px-3 py-2">
          <RangeControl
            label="Repel"
            value={forces.repel}
            min={60}
            max={420}
            step={10}
            onChange={(value) => setForces((prev) => ({ ...prev, repel: value }))}
          />
          <RangeControl
            label="Link length"
            value={forces.linkDistance}
            min={36}
            max={160}
            step={2}
            onChange={(value) => setForces((prev) => ({ ...prev, linkDistance: value }))}
          />
          <RangeControl
            label="Gravity"
            value={forces.gravity}
            min={0.02}
            max={0.3}
            step={0.01}
            onChange={(value) => setForces((prev) => ({ ...prev, gravity: value }))}
          />
        </div>

        <div className="graph-section-label mt-3">Display</div>
        <div className="graph-card space-y-1.5 px-3 py-2">
          {mode === "2d" ? (
            <>
              <RangeControl label="Labels" value={labels} min={0} max={100} step={1} onChange={setLabels} />
              <CheckControl label="Glow" checked={glow} onChange={setGlow} />
            </>
          ) : (
            <>
              <CheckControl label="Hub labels" checked={hubLabels} onChange={setHubLabels} />
              <CheckControl label="Particle flow" checked={particles} onChange={setParticles} />
              <CheckControl label="Auto-rotate" checked={autoRotate} onChange={setAutoRotate} />
              <CheckControl label="Starfield" checked={starfield} onChange={setStarfield} />
            </>
          )}
        </div>

        <div className="graph-section-label mt-3">Theme</div>
        <div className="graph-card px-3 py-2">
          <div className="flex gap-1.5" aria-hidden="true">
            {[0, 1, 2, 3].map((index) => (
              <span key={index} className="graph-swatch" data-swatch={index} />
            ))}
          </div>
          <div className="mt-2 flex items-center gap-0.5 rounded-md border border-white/10 bg-white/[0.03] p-0.5">
            <button
              type="button"
              onClick={() => setHeatmap(false)}
              aria-pressed={!heatmap}
              className={`flex-1 rounded px-2 py-1 text-[10.5px] transition-colors ${
                !heatmap ? "bg-accent/18 text-accent" : "text-muted hover:text-ink"
              }`}
            >
              By type
            </button>
            <button
              type="button"
              onClick={() => setHeatmap(true)}
              aria-pressed={heatmap}
              className={`flex-1 rounded px-2 py-1 text-[10.5px] transition-colors ${
                heatmap ? "bg-accent/18 text-accent" : "text-muted hover:text-ink"
              }`}
            >
              Heatmap
            </button>
          </div>
        </div>

        <div className="mt-3 hidden border-t border-white/8 pt-2 text-[9.5px] leading-[1.7] text-faint lg:block">
          {mode === "2d" ? (
            <>
              <span className="mono uppercase tracking-[0.08em]">Drag pan · scroll zoom · grab nodes · click focus</span>
              <br />
              right-click menu · shift-click path · I isolate · Esc clear
            </>
          ) : (
            <>
              <span className="mono uppercase tracking-[0.08em]">Drag orbit · scroll zoom · click focus</span>
              <br />
              right-click menu · shift-click path · I isolate · Esc clear
            </>
          )}
        </div>
      </div>
    </aside>
  );

  const filterRail = (
    <aside
      className={`graph-rail graph-rail-right ${mobileFilter ? "graph-rail-open" : ""}`}
      aria-label="Filter by note type"
    >
      <div className="flex items-center justify-between px-3.5 pt-3.5">
        <span className="mono text-[9.5px] uppercase tracking-[0.16em] text-faint">Filter</span>
        <div className="flex items-center gap-1">
          <button
            type="button"
            onClick={onResetFilters}
            className="text-[10px] text-muted transition-colors hover:text-accent"
          >
            Show all
          </button>
          <button
            type="button"
            className="graph-icon-btn -mr-1 lg:hidden"
            onClick={() => setMobileFilter(false)}
            aria-label="Close filters"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>
      <div className="graph-section-label mt-3 px-3.5">Retrieval &amp; time</div>
      <div className="graph-card mx-2 space-y-1.5 px-3 py-2">
        <CheckControl label="Colour by community" checked={community} onChange={setCommunity} />
        <CheckControl label="Inferred edges" checked={inferred} onChange={setInferred} />
        <div className="flex gap-1 pt-1" role="group" aria-label="Time window">
          {[
            { days: 0, label: "All" },
            { days: 365, label: "1y" },
            { days: 90, label: "90d" },
            { days: 30, label: "30d" },
          ].map((option) => (
            <button
              key={option.days}
              type="button"
              onClick={() => setSpan(option.days)}
              aria-pressed={span === option.days}
              className={`flex-1 rounded border px-1.5 py-1 text-[10px] transition-colors ${
                span === option.days
                  ? "border-accent/40 bg-accent/18 text-accent"
                  : "border-white/10 text-muted hover:text-ink"
              }`}
            >
              {option.label}
            </button>
          ))}
        </div>
        <p className="mono text-[9px] leading-[1.6] text-faint">
          {viewNotes.length} of {notes.length} notes · {model.edges.filter((edge) => edge.kind === "inferred").length} inferred edges
        </p>
      </div>

      {community ? (
        <>
          <div className="graph-section-label mt-3 px-3.5">Communities</div>
          <ul className="space-y-0.5 px-1.5">
            {clusters.list.slice(0, 5).map((cluster) => (
              <li key={cluster.id} className="flex items-center gap-2 px-1.5 py-0.5 text-[11px] text-muted">
                <span
                  className="h-[7px] w-[7px] shrink-0 rounded-full"
                  style={{ background: cluster.color, boxShadow: `0 0 0 3px ${cluster.color}18` }}
                  aria-hidden="true"
                />
                <span className="truncate">{cluster.label}</span>
                <span className="mono ml-auto text-[10px] text-faint">{cluster.size}</span>
              </li>
            ))}
          </ul>
        </>
      ) : null}

      <ul className="mt-2 px-1.5 pb-2">
        {NOTE_TYPES.map((type) => {
          const count = counts.get(type.id) ?? 0;
          const active = filters.has(type.id);
          return (
            <li key={type.id}>
              <button
                type="button"
                onClick={() => onToggleType(type.id)}
                aria-pressed={active}
                className={`flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-[11.5px] transition-colors hover:bg-white/[0.05] ${
                  active ? "text-ink" : "text-faint"
                }`}
              >
                <span
                  className="h-[7px] w-[7px] shrink-0 rounded-full transition-opacity"
                  style={{ background: TYPE_COLOR[type.id], opacity: active ? 1 : 0.3 }}
                  aria-hidden="true"
                />
                <span className={active ? "" : "line-through decoration-white/20"}>{type.label}</span>
                <span className="mono ml-auto text-[10px] text-faint">{count}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <div className="border-t border-white/8 px-3.5 py-2 text-[10px] text-faint">
        {notes.filter((note) => filters.has(note.type)).length} of {notes.length} notes visible
      </div>
    </aside>
  );

  const toolbar = (
    <div className="graph-toolbar" role="toolbar" aria-label="Graph view controls">
      <span className="mono hidden items-center gap-1 px-2 text-[10.5px] text-muted sm:flex">
        <span className="text-accent">{notes.length}</span> notes
        <span className="text-faint">·</span>
        <span className="text-accent">{model.linkCount}</span> links
      </span>
      <button
        type="button"
        onClick={() => setTour((value) => !value)}
        aria-pressed={tour}
        className={`graph-tool-btn ${tour ? "graph-tool-btn-active" : ""}`}
      >
        {tour ? <Square className="h-3.5 w-3.5" /> : <Play className="h-3.5 w-3.5" />}
        <span>{tour ? "Stop" : "Tour"}</span>
      </button>
      <button type="button" onClick={fit} className="graph-tool-btn">
        <Maximize2 className="h-3.5 w-3.5" />
        <span className="hidden sm:inline">Fit</span>
      </button>
      {modeToggle}
      <button
        type="button"
        onClick={() => {
          setMobileFilter(true);
          setMobileRail(false);
        }}
        className="graph-tool-btn lg:hidden"
        aria-label="Filter notes"
      >
        <Filter className="h-3.5 w-3.5" />
      </button>
      <button
        type="button"
        onClick={() => setHelp((value) => !value)}
        aria-pressed={help}
        className={`graph-icon-btn ${help ? "text-accent" : ""}`}
        aria-label="Graph help"
      >
        <HelpCircle className="h-4 w-4" />
      </button>
    </div>
  );

  return (
    <div
      className={`relative h-[100dvh] w-full overflow-hidden bg-[#050b0a] ${
        mobileRail || mobileFilter ? "graph-drawer-open" : ""
      }`}
    >
      {mode === "2d" ? (
        <GraphCanvas2D
          model={drawn.model}
          filters={filters}
          selectedId={selectedId}
          path={path}
          isolate={isolate}
          depth={depth}
          query={query}
          labels={labels}
          glow={glow}
          heatmap={heatmap}
          nodeColors={nodeColors}
          forces={forces}
          fitSignal={fitSignal}
          onSelect={handleSelect}
          onClear={focus}
          onOpenNote={onOpenNote}
          onContextMenu={(id, x, y) => setMenu({ id, x, y })}
        />
      ) : (
        <GraphScene3D
          model={drawn.model}
          filters={filters}
          selectedId={selectedId}
          path={path}
          isolate={isolate}
          depth={depth}
          query={query}
          heatmap={heatmap}
          nodeColors={nodeColors}
          hubLabels={hubLabels}
          particleFlow={particles}
          autoRotate={autoRotate}
          starfield={starfield}
          forces={forces}
          fitSignal={fitSignal}
          onSelect={handleSelect}
          onClear={focus}
          onOpenNote={onOpenNote}
          onContextMenu={(id, x, y) => setMenu({ id, x, y })}
        />
      )}

      {model.nodes.length > GRAPH_RENDER_CAP ? (
        <div className="absolute bottom-3 left-3 z-30 flex items-center gap-2 rounded-lg border border-white/10 bg-[#07110f]/92 px-2.5 py-1.5 text-[11px] text-white/70 shadow-xl backdrop-blur">
          <span>
            Drawing {drawn.model.nodes.length.toLocaleString()} of {drawn.total.toLocaleString()} notes
          </span>
          <button
            type="button"
            onClick={() => setRenderAll((value) => !value)}
            className="rounded-md border border-white/15 px-1.5 py-0.5 text-[11px] font-medium text-white/85 transition hover:border-accent/60 hover:text-accent"
          >
            {renderAll ? `Top ${GRAPH_RENDER_CAP}` : "Show all"}
          </button>
        </div>
      ) : null}

      {path && pathSteps.length > 0 ? (
        <div className="absolute left-3 top-3 z-30 max-w-sm rounded-xl border border-white/10 bg-[#07110f]/92 p-3 shadow-2xl backdrop-blur">
          <div className="flex items-center justify-between gap-3">
            <span className="mono text-[9.5px] uppercase tracking-[0.12em] text-accent">How these connect</span>
            <button
              type="button"
              onClick={() => setPath(null)}
              className="text-[11px] text-faint transition-colors hover:text-ink"
              aria-label="Clear connection path"
            >
              Clear
            </button>
          </div>
          <ol className="mt-2 space-y-1.5">
            {pathSteps.map((step, index) => (
              <li key={`${step.from}-${step.to}-${index}`} className="text-[11.5px] leading-[1.5] text-muted">
                <span className="text-ink">{truncate(step.from, 30)}</span>{" "}
                <span className="mono text-[9px] uppercase tracking-[0.08em] text-accent">{step.label}</span>{" "}
                <span className="text-ink">{truncate(step.to, 30)}</span>
              </li>
            ))}
          </ol>
        </div>
      ) : null}

      {menu ? (
        <>
          <div
            className="fixed inset-0 z-40"
            onClick={() => setMenu(null)}
            onContextMenu={(event) => {
              event.preventDefault();
              setMenu(null);
            }}
          />
          <div
            className="graph-menu"
            role="menu"
            style={{
              left: Math.min(menu.x, (typeof window !== "undefined" ? window.innerWidth : 1200) - 200),
              top: Math.min(menu.y, (typeof window !== "undefined" ? window.innerHeight : 800) - 210),
            }}
          >
            <div className="flex items-center gap-2 border-b border-white/8 px-3 py-2">
              <span
                className="h-2 w-2 shrink-0 rounded-full"
                style={{ background: TYPE_COLOR[model.byId.get(menu.id)?.note.type ?? "file"] }}
                aria-hidden="true"
              />
              <span className="truncate text-[11.5px] text-ink">{model.byId.get(menu.id)?.note.title}</span>
            </div>
            {[
              { label: "Open note", icon: MousePointer2, run: () => onOpenNote(menu.id) },
              {
                label: "Focus here",
                icon: Crosshair,
                run: () => {
                  selectRef.current(menu.id);
                  setPath(null);
                  setIsolate(false);
                  setMenu(null);
                },
              },
              {
                label: "Isolate neighbourhood",
                icon: Eye,
                run: () => {
                  selectRef.current(menu.id);
                  setIsolate(true);
                  setPath(null);
                  setMenu(null);
                },
              },
              { label: "Copy wiki-link", icon: Copy, run: () => void copyLink(menu.id) },
              {
                label: "Centre on node",
                icon: Box,
                run: () => {
                  selectRef.current(menu.id);
                  setMenu(null);
                },
              },
            ].map((item) => {
              const Icon = item.icon;
              return (
                <button key={item.label} type="button" role="menuitem" onClick={item.run} className="graph-menu-item">
                  <Icon className="h-3.5 w-3.5 text-faint" aria-hidden="true" />
                  {item.label}
                </button>
              );
            })}
          </div>
        </>
      ) : null}

      {help ? (
        <div className="graph-help" role="dialog" aria-label="Graph shortcuts">
          <div className="flex items-center justify-between">
            <span className="mono text-[9.5px] uppercase tracking-[0.14em] text-faint">Graph controls</span>
            <button type="button" className="graph-icon-btn" onClick={() => setHelp(false)} aria-label="Close help">
              <X className="h-3.5 w-3.5" />
            </button>
          </div>
          <ul className="mt-1.5 space-y-1 text-[11px] text-muted">
            <li><b className="text-ink">Click</b> a node to focus and inspect it</li>
            <li><b className="text-ink">Shift-click</b> a second node to trace the path</li>
            <li><b className="text-ink">Drag</b> the {mode === "2d" ? "canvas to pan, a node to grab it" : "scene to orbit"}</li>
            <li><b className="text-ink">Scroll</b> to zoom · <b className="text-ink">right-click</b> for actions</li>
            <li><b className="text-ink">I</b> isolate · <b className="text-ink">F</b> fit · <b className="text-ink">G</b> 2D/3D · <b className="text-ink">Esc</b> clear</li>
          </ul>
        </div>
      ) : null}

      {railCollapsed ? (
        <button
          type="button"
          onClick={() => setRailCollapsed(false)}
          className="absolute left-3 top-3 z-40 flex items-center gap-1.5 rounded-full border border-white/10 bg-black/60 px-3 py-1.5 text-[11px] text-muted backdrop-blur transition-colors hover:text-ink"
        >
          <PanelLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Controls
        </button>
      ) : !mobileRail ? (
        <button
          type="button"
          onClick={() => {
            setMobileRail(true);
            setMobileFilter(false);
          }}
          className="absolute left-3 top-3 z-40 flex items-center gap-1.5 rounded-full border border-white/10 bg-black/60 px-3 py-1.5 text-[11px] text-muted backdrop-blur transition-colors hover:text-ink lg:hidden"
          aria-label="Open graph controls"
        >
          <PanelLeft className="h-3.5 w-3.5" aria-hidden="true" />
          Controls
        </button>
      ) : null}

      {mobileRail ? <div className="graph-scrim lg:hidden" onClick={() => setMobileRail(false)} /> : null}
      {mobileFilter ? <div className="graph-scrim lg:hidden" onClick={() => setMobileFilter(false)} /> : null}

      {!railCollapsed ? rail : null}
      {filterRail}

      {toolbar}
    </div>
  );
}

function RangeControl({
  label,
  value,
  min,
  max,
  step,
  onChange,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  step: number;
  onChange: (value: number) => void;
}) {
  return (
    <label className="flex items-center gap-2">
      <span className="w-[68px] shrink-0 text-[11px] text-muted">{label}</span>
      <input
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(event) => onChange(Number(event.target.value))}
        className="graph-range min-w-0 flex-1"
        aria-label={label}
      />
    </label>
  );
}

function CheckControl({
  label,
  checked,
  onChange,
}: {
  label: string;
  checked: boolean;
  onChange: (value: boolean) => void;
}) {
  return (
    <label className="relative flex cursor-pointer items-center gap-2 text-[11.5px] text-muted">
      <input
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.target.checked)}
        className="peer absolute left-0 top-1/2 h-3.5 w-3.5 -translate-y-1/2 cursor-pointer opacity-0"
        aria-label={label}
      />
      <span
        className={`graph-check pointer-events-none peer-focus-visible:ring-2 peer-focus-visible:ring-accent/70 ${checked ? "graph-check-on" : ""}`}
        aria-hidden="true"
      >
        {checked ? (
          <svg viewBox="0 0 12 12" className="h-2.5 w-2.5">
            <path d="M2 6.4l2.6 2.6L10 3.2" fill="none" stroke="#07110f" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
          </svg>
        ) : null}
      </span>
      <span>{label}</span>
    </label>
  );
}

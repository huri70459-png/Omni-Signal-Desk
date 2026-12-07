import {
  useCallback,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type KeyboardEvent as ReactKeyboardEvent,
  type PointerEvent as ReactPointerEvent,
  type ReactNode,
} from "react";
import {
  ArrowLeft,
  BrainCircuit,
  PanelLeft,
  PanelRight,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { MemoryRail } from "./MemoryRail";
import { MemoryList } from "./MemoryList";
import { EntityList } from "./EntityList";
import { EntityDetail, MemoryDetail } from "./MemoryDetail";
import { Timeline } from "./Timeline";
import { KnowledgeGraphView } from "./KnowledgeGraphView";
import { UtilityDock } from "./UtilityDock";
import { EmptyState, Kbd } from "../ui";
import { buildIndex } from "../../lib/brain";
import { remapRecord } from "../../lib/migrate";
import type { Note } from "../../lib/types";
import type { StoredVault } from "../../lib/vault";
import type { ToastTone } from "../Toasts";
import {
  clamp,
  DEFAULT_PREFS,
  deriveEntities,
  deriveMemories,
  entityIdsByNote,
  groupTimeline,
  matchesEntity,
  matchesMemory,
  readMemoryState,
  readPrefs,
  writeMemoryState,
  writePrefs,
  type MemoryRecord,
  type MemoryState,
  type MemoryTab,
  type WorkspacePrefs,
} from "../../lib/memory";

type Props = {
  notes: Note[];
  vault: StoredVault | null;
  remap?: Map<string, string>;
  tab: MemoryTab;
  onTab: (tab: MemoryTab) => void;
  onOpenNote: (id: string) => void;
  onOpenGraph: (id?: string) => void;
  onCapture: () => void;
  onOpenVault: () => void;
  onOpenPalette: () => void;
  onNavigate: (href: string) => void;
  onToast: (tone: ToastTone, title: string, description?: string) => void;
};

const LEFT_MIN = 208;
const LEFT_MAX = 360;
const RIGHT_MIN = 292;
const RIGHT_MAX = 460;

export function MemoryWorkspace({
  notes,
  vault,
  remap,
  tab,
  onTab,
  onOpenNote,
  onOpenGraph,
  onCapture,
  onOpenVault,
  onOpenPalette,
  onNavigate,
  onToast,
}: Props) {
  const [prefs, setPrefs] = useState<WorkspacePrefs>(() => readPrefs());
  const [memoryState, setMemoryState] = useState<MemoryState>(() => readMemoryState());
  const [selectedMemoryId, setSelectedMemoryId] = useState<string | null>(notes[0]?.id ?? null);
  const [selectedEntityId, setSelectedEntityId] = useState<string | null>(null);
  const [query, setQuery] = useState("");
  const [mobilePanel, setMobilePanel] = useState<"left" | "right" | null>(null);
  const [narrow, setNarrow] = useState(
    () => typeof window !== "undefined" && window.innerWidth < 1024,
  );
  const [narrowDetail, setNarrowDetail] = useState<MemoryTab | null>(null);
  const [compact, setCompact] = useState(() =>
    typeof window === "undefined" ? false : window.matchMedia("(max-width: 1023px)").matches,
  );
  const searchRef = useRef<HTMLInputElement>(null);
  const bodyRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!remap || remap.size === 0) return;
    setMemoryState((current) => {
      const next = remapRecord(current, remap);
      writeMemoryState(next);
      return next;
    });
  }, [remap]);

  const index = useMemo(() => buildIndex(notes), [notes]);
  const baseEntities = useMemo(() => deriveEntities(notes), [notes]);
  const entityMap = useMemo(() => entityIdsByNote(baseEntities), [baseEntities]);
  const memories = useMemo(
    () => deriveMemories(notes, index.degree, entityMap, memoryState),
    [notes, index, entityMap, memoryState],
  );

  useEffect(() => {
    setSelectedMemoryId((current) =>
      current && notes.some((note) => note.id === current) ? current : (notes[0]?.id ?? null),
    );
  }, [notes]);

  useEffect(() => {
    setSelectedEntityId((current) =>
      current && baseEntities.some((entity) => entity.id === current)
        ? current
        : (baseEntities[0]?.id ?? null),
    );
  }, [baseEntities]);

  useEffect(() => {
    const media = window.matchMedia("(max-width: 1023px)");
    const onChange = () => setCompact(media.matches);
    media.addEventListener("change", onChange);
    return () => media.removeEventListener("change", onChange);
  }, []);

  useEffect(() => {
    const element = bodyRef.current;
    if (!element || typeof ResizeObserver === "undefined") return;
    const observer = new ResizeObserver((entries) => {
      const width = entries[0]?.contentRect.width ?? 0;
      setNarrow(width < 700);
    });
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => writePrefs(prefs), 180);
    return () => window.clearTimeout(timer);
  }, [prefs]);

  const patchMemory = useCallback((id: string, patch: Partial<MemoryState[string]>) => {
    setMemoryState((current) => {
      const next = { ...current, [id]: { ...current[id], ...patch } };
      writeMemoryState(next);
      return next;
    });
  }, []);

  const term = query.trim().toLowerCase();
  const filteredMemories = useMemo(
    () => memories.filter((memory) => matchesMemory(memory, term)),
    [memories, term],
  );
  const filteredEntities = useMemo(
    () => baseEntities.filter((entity) => matchesEntity(entity, term)),
    [baseEntities, term],
  );

  const selectedMemory = memories.find((memory) => memory.id === selectedMemoryId) ?? null;
  const selectedEntity = baseEntities.find((entity) => entity.id === selectedEntityId) ?? null;

  const related = useMemo(() => {
    if (!selectedMemory) return [];
    const ids = index.neighbours.get(selectedMemory.id) ?? new Set<string>();
    return memories
      .filter((memory) => ids.has(memory.id) && memory.id !== selectedMemory.id)
      .sort((a, b) => b.strength - a.strength);
  }, [selectedMemory, index, memories]);

  const memoryEntities = useMemo(
    () =>
      selectedMemory
        ? baseEntities.filter((entity) => selectedMemory.entityIds.includes(entity.id))
        : [],
    [selectedMemory, baseEntities],
  );

  const entityMemories = useMemo(() => {
    if (!selectedEntity) return [];
    return memories
      .filter((memory) => selectedEntity.noteIds.includes(memory.id))
      .sort((a, b) => b.updatedAt - a.updatedAt);
  }, [selectedEntity, memories]);

  const entityAnchors = useMemo(() => {
    if (!selectedEntity) return [];
    return memories.filter((memory) => selectedEntity.anchorIds.includes(memory.id));
  }, [selectedEntity, memories]);

  const timelineGroups = useMemo(
    () => groupTimeline(filteredMemories.filter((memory) => !memory.forgotten)),
    [filteredMemories],
  );

  const pinned = useMemo(
    () => memories.filter((memory) => memory.pinned).sort((a, b) => b.strength - a.strength),
    [memories],
  );
  const visibleCount = memories.filter((memory) => !memory.forgotten).length;

  const openMemory = useCallback(
    (id: string) => {
      setSelectedMemoryId(id);
      onTab("memories");
      setNarrowDetail("memories");
      setMobilePanel(null);
    },
    [onTab],
  );

  const openEntity = useCallback(
    (id: string) => {
      setSelectedEntityId(id);
      onTab("entities");
      setNarrowDetail("entities");
      setMobilePanel(null);
    },
    [onTab],
  );

  const toggleLeft = useCallback(() => {
    if (compact) {
      setMobilePanel((current) => (current === "left" ? null : "left"));
      return;
    }
    setPrefs((current) => ({ ...current, leftOpen: !current.leftOpen }));
  }, [compact]);

  const toggleRight = useCallback(() => {
    if (compact) {
      setMobilePanel((current) => (current === "right" ? null : "right"));
      return;
    }
    setPrefs((current) => ({ ...current, rightOpen: !current.rightOpen }));
  }, [compact]);

  const closeLeft = useCallback(() => {
    if (compact) setMobilePanel(null);
    else setPrefs((current) => ({ ...current, leftOpen: false }));
  }, [compact]);

  const closeRight = useCallback(() => {
    if (compact) setMobilePanel(null);
    else setPrefs((current) => ({ ...current, rightOpen: false }));
  }, [compact]);

  const resetLayout = useCallback(() => {
    setPrefs(DEFAULT_PREFS);
    setMobilePanel(null);
    onToast("info", "Layout reset", "Both panels are back to their default size.");
  }, [onToast]);

  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        target?.matches("input, textarea, select") || Boolean(target?.isContentEditable);
      if (event.key === "Escape") {
        if (mobilePanel) setMobilePanel(null);
        return;
      }
      if (typing) return;
      if (event.key === "[") {
        event.preventDefault();
        toggleLeft();
      } else if (event.key === "]") {
        event.preventDefault();
        toggleRight();
      } else if (event.key === "/") {
        event.preventDefault();
        searchRef.current?.focus();
        searchRef.current?.select();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [mobilePanel, toggleLeft, toggleRight]);

  const startResize = (side: "left" | "right") => (event: ReactPointerEvent<HTMLDivElement>) => {
    if (compact) return;
    event.preventDefault();
    const startX = event.clientX;
    const startWidth = side === "left" ? prefs.leftWidth : prefs.rightWidth;
    const min = side === "left" ? LEFT_MIN : RIGHT_MIN;
    const max = side === "left" ? LEFT_MAX : RIGHT_MAX;

    const move = (moveEvent: PointerEvent) => {
      const delta = moveEvent.clientX - startX;
      const next = clamp(startWidth + (side === "left" ? delta : -delta), min, max);
      setPrefs((current) => ({
        ...current,
        [side === "left" ? "leftWidth" : "rightWidth"]: next,
      }));
    };
    const up = () => {
      window.removeEventListener("pointermove", move);
      window.removeEventListener("pointerup", up);
      document.body.classList.remove("mem-resizing");
    };
    window.addEventListener("pointermove", move);
    window.addEventListener("pointerup", up);
    document.body.classList.add("mem-resizing");
  };

  const nudge = (side: "left" | "right") => (event: ReactKeyboardEvent<HTMLDivElement>) => {
    if (event.key !== "ArrowLeft" && event.key !== "ArrowRight") return;
    event.preventDefault();
    const direction = event.key === "ArrowRight" ? 1 : -1;
    const delta = side === "left" ? direction * 16 : direction * -16;
    const key = side === "left" ? "leftWidth" : "rightWidth";
    const min = side === "left" ? LEFT_MIN : RIGHT_MIN;
    const max = side === "left" ? LEFT_MAX : RIGHT_MAX;
    setPrefs((current) => ({ ...current, [key]: clamp(current[key] + delta, min, max) }));
  };

  const railOpen = compact ? mobilePanel === "left" : prefs.leftOpen;
  const dockOpen = compact ? mobilePanel === "right" : prefs.rightOpen;

  const recallMemory = (memory: MemoryRecord) => {
    patchMemory(memory.id, {
      recalls: memory.recalls + 1,
      lastRecalled: Date.now(),
    });
    onToast("success", "Recalled", `“${memory.note.title}” · recall ${memory.recalls + 1}`);
  };

  const togglePin = (memory: MemoryRecord) => {
    patchMemory(memory.id, { pinned: !memory.pinned });
    onToast(
      memory.pinned ? "info" : "success",
      memory.pinned ? "Released" : "Held close",
      memory.pinned ? `“${memory.note.title}” left the pinned set.` : `“${memory.note.title}” is pinned in the rail.`,
    );
  };

  const toggleForget = (memory: MemoryRecord) => {
    patchMemory(memory.id, { forgotten: !memory.forgotten });
    onToast(
      memory.forgotten ? "success" : "info",
      memory.forgotten ? "Restored" : "Forgotten",
      memory.forgotten
        ? `“${memory.note.title}” is back in the default memory list.`
        : `“${memory.note.title}” stays in the vault and graph, out of the default list.`,
    );
  };

  const memoryPanel = (): ReactNode => {
    if (!selectedMemory) {
      return (
        <EmptyState
          className="h-full"
          icon={<BrainCircuit className="h-5 w-5" />}
          title="No memory selected"
          body="Choose a memory from the list to see its source, strength and connections."
        />
      );
    }
    return (
      <MemoryDetail
        memory={selectedMemory}
        entities={memoryEntities}
        related={related}
        onOpenNote={onOpenNote}
        onOpenGraph={(id) => onOpenGraph(id)}
        onOpenEntity={openEntity}
        onSelectMemory={setSelectedMemoryId}
        onTogglePin={() => togglePin(selectedMemory)}
        onRecall={() => recallMemory(selectedMemory)}
        onToggleForget={() => toggleForget(selectedMemory)}
      />
    );
  };

  const entityPanel = (): ReactNode => {
    if (!selectedEntity) {
      return (
        <EmptyState
          className="h-full"
          icon={<Sparkles className="h-5 w-5" />}
          title="No entity selected"
          body="Entities gather every note that mentions a client, product, concept or practice."
        />
      );
    }
    return (
      <EntityDetail
        entity={selectedEntity}
        memories={entityMemories}
        anchors={entityAnchors}
        onOpenGraph={() => onOpenGraph(selectedEntity.anchorIds[0])}
        onSelectMemory={openMemory}
      />
    );
  };

  const body = (): ReactNode => {
    if (notes.length === 0) {
      return (
        <div className="flex h-full items-center justify-center">
          <EmptyState
            icon={<BrainCircuit className="h-5 w-5" />}
            title="The memory is empty"
            body="Capture a thought, or import a folder of markdown, and the desk starts building memories and entities."
            action={
              <button type="button" className="btn btn-primary btn-sm" onClick={onCapture}>
                <Plus className="h-3.5 w-3.5" aria-hidden="true" />
                Capture memory
              </button>
            }
          />
        </div>
      );
    }

    if (term && filteredMemories.length === 0 && filteredEntities.length === 0) {
      return (
        <div className="flex h-full items-center justify-center">
          <EmptyState
            icon={<Search className="h-5 w-5" />}
            title={`Nothing matches “${query.trim()}”`}
            body="Search runs over titles, summaries, note bodies, entity names and kinds."
            action={
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => setQuery("")}>
                Clear search
              </button>
            }
          />
        </div>
      );
    }

    if (tab === "timeline") {
      if (timelineGroups.length === 0) {
        return (
          <div className="flex h-full items-center justify-center">
            <EmptyState
              icon={<BrainCircuit className="h-5 w-5" />}
              title="No memories in this stream"
              body="Forgotten memories drop out of the timeline. Restore one, or clear the search."
            />
          </div>
        );
      }
      return (
        <Timeline groups={timelineGroups} selectedId={selectedMemoryId} onSelect={openMemory} />
      );
    }

    if (tab === "graph") {
      return <KnowledgeGraphView />;
    }

    const listPane =
      tab === "memories" ? (
        <MemoryList
          memories={filteredMemories}
          selectedId={selectedMemoryId}
          onSelect={(id) => {
            setSelectedMemoryId(id);
            if (narrow) setNarrowDetail("memories");
          }}
          onCapture={onCapture}
        />
      ) : (
        <EntityList
          entities={filteredEntities}
          selectedId={selectedEntityId}
          onSelect={(id) => {
            setSelectedEntityId(id);
            if (narrow) setNarrowDetail("entities");
          }}
        />
      );

    const detailPane = tab === "memories" ? memoryPanel() : entityPanel();
    const detailOnly = narrow && narrowDetail === tab;

    return (
      <div className="mem-split">
        <div className={`mem-split-grid${narrow ? " is-narrow" : ""}`}>
          {detailOnly ? (
            <div className="mem-split-detail flex min-h-0 flex-col">
              <div className="flex shrink-0 items-center gap-2 border-b border-line px-3 py-1.5">
                <button
                  type="button"
                  className="btn btn-quiet btn-sm"
                  onClick={() => setNarrowDetail(null)}
                >
                  <ArrowLeft className="h-3.5 w-3.5" aria-hidden="true" />
                  Back to {tab === "memories" ? "memories" : "entities"}
                </button>
                <span className="mono ml-auto text-[9px] uppercase tracking-[0.12em] text-faint">
                  detail
                </span>
              </div>
              <div className="min-h-0 flex-1">{detailPane}</div>
            </div>
          ) : (
            <>
              <div className="mem-split-list">{listPane}</div>
              {!narrow ? <div className="mem-split-detail">{detailPane}</div> : null}
            </>
          )}
        </div>
      </div>
    );
  };

  const railStyle = { "--mem-w": `${prefs.leftWidth}px` } as CSSProperties;
  const dockStyle = { "--mem-w": `${prefs.rightWidth}px` } as CSSProperties;

  return (
    <div className="mem-shell" data-density={prefs.density} data-mobile-panel={mobilePanel ?? "none"}>
      <aside
        aria-label="Memory views rail"
        className="mem-rail"
        style={railStyle}
        data-open={prefs.leftOpen}
        data-mobile={mobilePanel === "left"}
        inert={!railOpen ? true : undefined}
      >
        {railOpen ? (
          <MemoryRail
            tab={tab}
            memoryCount={visibleCount}
            entityCount={baseEntities.length}
            pinned={pinned}
            onTab={(next) => {
              onTab(next);
              setNarrowDetail(null);
              setMobilePanel(null);
            }}
            onSelectMemory={openMemory}
            onNavigate={(href) => {
              setMobilePanel(null);
              onNavigate(href);
            }}
            onClose={closeLeft}
            onSearch={() => {
              setMobilePanel(null);
              onOpenPalette();
            }}
            density={prefs.density}
            onDensity={(density) => setPrefs((current) => ({ ...current, density }))}
            onResetLayout={resetLayout}
            vaultName={vault?.name}
            onOpenVault={onOpenVault}
          />
        ) : null}
      </aside>

      {prefs.leftOpen && !compact ? (
        <div
          className="mem-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize app rail"
          aria-valuemin={LEFT_MIN}
          aria-valuemax={LEFT_MAX}
          aria-valuenow={prefs.leftWidth}
          tabIndex={0}
          onPointerDown={startResize("left")}
          onKeyDown={nudge("left")}
        />
      ) : null}

      <div className="mem-main">
        <header className="mem-topbar">
          <h1 className="sr-only">Cortex Memory</h1>
          <button
            type="button"
            className="icon-btn h-8 w-8 shrink-0"
            onClick={toggleLeft}
            aria-label="Open apps and views"
            aria-pressed={railOpen}
          >
            <PanelLeft className="h-4 w-4" aria-hidden="true" />
          </button>

          <div className="flex min-w-0 items-baseline gap-1.5">
            <span className="eyebrow hidden sm:inline">Cortex</span>
            <span className="hidden text-[11px] text-faint sm:inline" aria-hidden="true">
              /
            </span>
            <span className="display truncate text-[15px] text-ink">Memory</span>
          </div>

          <label className="mem-searchbar">
            <Search className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
            <input
              ref={searchRef}
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="Search memories, entities…"
              aria-label="Search memories and entities"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                aria-label="Clear search"
                className="shrink-0 text-faint transition-colors hover:text-ink"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : (
              <span className="hidden shrink-0 sm:inline">
                <Kbd>/</Kbd>
              </span>
            )}
          </label>

          <button
            type="button"
            className="btn btn-primary btn-sm shrink-0"
            onClick={onCapture}
            title="Capture a memory"
          >
            <Plus className="h-3.5 w-3.5" aria-hidden="true" />
            <span className="hidden sm:inline">Capture</span>
          </button>

          <button
            type="button"
            className="icon-btn h-8 w-8 shrink-0"
            onClick={toggleRight}
            aria-label={compact ? "Open utility panel" : prefs.rightOpen ? "Hide utility panel" : "Show utility panel"}
            aria-pressed={dockOpen}
          >
            <PanelRight className="h-4 w-4" aria-hidden="true" />
          </button>
        </header>

        <div className="mem-subbar">
          <div role="tablist" aria-label="Memory views" className="flex min-w-0 gap-1 overflow-x-auto scroll-thin">
            {(
              [
                { id: "memories", label: "Memories", count: visibleCount },
                { id: "entities", label: "Entities", count: baseEntities.length },
                { id: "timeline", label: "Timeline", count: null },
                { id: "graph", label: "Graph", count: null },
              ] as const
            ).map((entry) => (
              <button
                key={entry.id}
                type="button"
                role="tab"
                aria-selected={tab === entry.id}
                className="mem-tab"
                onClick={() => {
                  onTab(entry.id);
                  setNarrowDetail(null);
                }}
              >
                {entry.label}
                {entry.count !== null ? <span className="mem-tab-count">{entry.count}</span> : null}
              </button>
            ))}
          </div>
          <span className="mono ml-auto hidden shrink-0 text-[9.5px] text-faint md:inline">
            {term
              ? `${filteredMemories.length} of ${memories.length} memories`
              : `${notes.length} notes · ${index.linkCount} links`}
          </span>
        </div>

        <div className="mem-body" ref={bodyRef}>
          {body()}
        </div>
      </div>

      {prefs.rightOpen && !compact ? (
        <div
          className="mem-resize"
          role="separator"
          aria-orientation="vertical"
          aria-label="Resize utility panel"
          aria-valuemin={RIGHT_MIN}
          aria-valuemax={RIGHT_MAX}
          aria-valuenow={prefs.rightWidth}
          tabIndex={0}
          onPointerDown={startResize("right")}
          onKeyDown={nudge("right")}
        />
      ) : null}

      <aside
        aria-label="Files and details"
        className="mem-dock"
        style={dockStyle}
        data-open={prefs.rightOpen}
        data-mobile={mobilePanel === "right"}
        inert={!dockOpen ? true : undefined}
      >
        {dockOpen ? (
          <UtilityDock
            dock={prefs.dock}
            onDock={(dock) => setPrefs((current) => ({ ...current, dock }))}
            notes={notes}
            selectedMemory={selectedMemory}
            selectedEntity={tab === "entities" ? selectedEntity : null}
            entities={memoryEntities}
            related={related}
            vault={vault}
            onOpenNote={onOpenNote}
            onOpenGraph={(id) => onOpenGraph(id)}
            onClose={closeRight}
            onToast={onToast}
            onSelectMemory={openMemory}
            onOpenEntity={openEntity}
          />
        ) : null}
      </aside>

      {mobilePanel ? (
        <button
          type="button"
          className="mem-backdrop"
          aria-label="Close panels"
          onClick={() => setMobilePanel(null)}
        />
      ) : null}
    </div>
  );
}

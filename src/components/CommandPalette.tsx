import { useEffect, useMemo, useRef, useState } from "react";
import {
  BookOpen,
  BrainCircuit,
  CalendarClock,
  CornerDownLeft,
  FolderOpen,
  LayoutGrid,
  ListTree,
  Network,
  PenLine,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { TypeDot } from "./ui";
import { buildSearchIndex, searchIndexed } from "../lib/search";
import type { Note, RecallTab } from "../lib/types";

type PaletteProps = {
  open: boolean;
  notes: Note[];
  degree: Map<string, number>;
  onClose: () => void;
  onOpenNote: (id: string) => void;
  onDesk: () => void;
  onGraph: () => void;
  onMemory: () => void;
  onLibrary: () => void;
  onCapture: () => void;
  onRecall: (tab: RecallTab) => void;
  onLibrarian: () => void;
  onWiki: () => void;
  onVault: () => void;
};

type Item =
  | {
      kind: "note";
      id: string;
      title: string;
      subtitle: string;
      note: Note;
      reason?: string;
      weak?: boolean;
    }
  | {
      kind: "action";
      id: string;
      title: string;
      subtitle: string;
      icon: typeof LayoutGrid;
      run: () => void;
    };

export function CommandPalette({
  open,
  notes,
  degree,
  onClose,
  onOpenNote,
  onDesk,
  onGraph,
  onMemory,
  onLibrary,
  onCapture,
  onRecall,
  onLibrarian,
  onWiki,
  onVault,
}: PaletteProps) {
  const [query, setQuery] = useState("");
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const trimmed = query.trim().toLowerCase();

  const actions: Item[] = useMemo(
    () => [
      {
        kind: "action",
        id: "action-capture",
        title: "Capture a note",
        subtitle: "Start in the inbox — links come later",
        icon: PenLine,
        run: onCapture,
      },
      {
        kind: "action",
        id: "action-desk",
        title: "Open the desk",
        subtitle: "Graph, inbox and inspector",
        icon: LayoutGrid,
        run: onDesk,
      },
      {
        kind: "action",
        id: "action-graph",
        title: "Open the graph",
        subtitle: "2D and 3D · focus, paths, isolate, filters",
        icon: Network,
        run: onGraph,
      },
      {
        kind: "action",
        id: "action-memory",
        title: "Open Cortex Memory",
        subtitle: "Memories, entities, files and diffs in one docked workspace",
        icon: BrainCircuit,
        run: onMemory,
      },
      {
        kind: "action",
        id: "action-librarian",
        title: "Open the librarian",
        subtitle: "Goal alignment, proposals and the action ledger",
        icon: Sparkles,
        run: onLibrarian,
      },
      {
        kind: "action",
        id: "action-wiki",
        title: "Open the wiki",
        subtitle: "Compiled pages with sources and staleness",
        icon: BookOpen,
        run: onWiki,
      },
      {
        kind: "action",
        id: "action-library",
        title: "Open the library",
        subtitle: "Every note, filterable",
        icon: BookOpen,
        run: onLibrary,
      },
      {
        kind: "action",
        id: "action-ask",
        title: "Ask the vault",
        subtitle: "Recall · answers with citations from your notes",
        icon: Sparkles,
        run: () => onRecall("ask"),
      },
      {
        kind: "action",
        id: "action-threads",
        title: "Open threads",
        subtitle: "Recall · saved note outlines",
        icon: ListTree,
        run: () => onRecall("threads"),
      },
      {
        kind: "action",
        id: "action-review",
        title: "Start the daily review",
        subtitle: "Recall · notes coming back around",
        icon: CalendarClock,
        run: () => onRecall("review"),
      },
      {
        kind: "action",
        id: "action-vault",
        title: "Vault files",
        subtitle: "Import a folder · write edits back to markdown",
        icon: FolderOpen,
        run: onVault,
      },
    ],
    [onCapture, onDesk, onGraph, onMemory, onLibrary, onRecall, onVault],
  );

  const index = useMemo(() => buildSearchIndex(notes), [notes]);

  const items: Item[] = useMemo(() => {
    const filteredActions = actions.filter((item) =>
      trimmed ? item.title.toLowerCase().includes(trimmed) || item.subtitle.toLowerCase().includes(trimmed) : true,
    );
    const hits = trimmed
      ? searchIndexed(index, notes, query, { limit: 12 }).sort(
          (a, b) => Number(a.weak) - Number(b.weak),
        )
      : [];
    const noteItems: Item[] = trimmed
      ? hits.slice(0, 8).map((hit) => ({
          kind: "note",
          id: `note-${hit.note.id}`,
          title: hit.note.title,
          subtitle: `${hit.note.type} · ${hit.note.path}${hit.note.inbox ? " · in inbox" : ""}`,
          note: hit.note,
          reason: hit.reason,
          weak: hit.weak,
        }))
      : [...notes]
          .sort((a, b) => (degree.get(b.id) ?? 0) - (degree.get(a.id) ?? 0))
          .slice(0, 5)
          .map((note) => ({
            kind: "note",
            id: `note-${note.id}`,
            title: note.title,
            subtitle: `${note.type} · ${note.path}${note.inbox ? " · in inbox" : ""}`,
            note,
          }));
    return [...filteredActions, ...noteItems];
  }, [actions, notes, trimmed, query, index, degree]);

  useEffect(() => {
    if (!open) return;
    setQuery("");
    setActive(0);
    const timer = window.setTimeout(() => inputRef.current?.focus(), 30);
    return () => window.clearTimeout(timer);
  }, [open]);

  useEffect(() => {
    setActive(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (event: KeyboardEvent) => {
      if (event.key === "Escape") {
        event.preventDefault();
        onClose();
      }
      if (event.key === "ArrowDown") {
        event.preventDefault();
        setActive((index) => (items.length ? (index + 1) % items.length : 0));
      }
      if (event.key === "ArrowUp") {
        event.preventDefault();
        setActive((index) => (items.length ? (index - 1 + items.length) % items.length : 0));
      }
      if (event.key === "Enter") {
        event.preventDefault();
        const item = items[active];
        if (item) runItem(item);
      }
      if (event.key === "Tab") {
        event.preventDefault();
        inputRef.current?.focus();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
    // runItem is stable enough per render for this handler.
  }, [open, items, active, onClose]);

  const runItem = (item: Item) => {
    onClose();
    if (item.kind === "note") onOpenNote(item.note.id);
    else item.run();
  };

  if (!open) return null;

  const visibleActions = items.filter((item) => item.kind === "action");
  const visibleNotes = items.filter((item) => item.kind === "note");

  return (
    <div className="fixed inset-0 z-50 flex items-start justify-center px-3 pt-[8vh] sm:px-4 sm:pt-[12vh]">
      <button
        type="button"
        aria-label="Close search"
        className="absolute inset-0 animate-fade bg-black/65 backdrop-blur-sm"
        onClick={onClose}
        tabIndex={-1}
      />
      <div
        role="dialog"
        aria-modal="true"
        aria-label="Search the vault"
        className="animate-in relative w-full max-w-[620px] overflow-hidden rounded-xl border border-line-strong bg-[#101a1d] shadow-[0_30px_80px_-20px_rgba(0,0,0,0.9)]"
      >
        <div className="flex items-center gap-3 border-b border-line px-4">
          <Search className="h-4 w-4 shrink-0 text-accent" aria-hidden="true" />
          <input
            ref={inputRef}
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            role="combobox"
            aria-expanded="true"
            aria-controls="palette-results"
            aria-activedescendant={items[active] ? `palette-item-${items[active].id}` : undefined}
            aria-label="Search notes and actions"
            placeholder="Search notes, paths, or an action…"
            className="h-13 w-full bg-transparent py-4 text-[14px] text-ink outline-none placeholder:text-faint"
            autoComplete="off"
            spellCheck={false}
          />
          <button
            type="button"
            onClick={onClose}
            className="flex items-center gap-1 rounded border border-line px-1.5 py-0.5 text-[9.5px] text-faint transition-colors hover:text-ink"
            aria-label="Close search (Escape)"
          >
            <span className="mono">esc</span>
            <X className="h-3 w-3" aria-hidden="true" />
          </button>
        </div>

        <div id="palette-results" role="listbox" aria-label="Search results" className="scroll-thin max-h-[min(420px,60vh)] overflow-y-auto p-1.5">
          {items.length === 0 ? (
            <div className="px-4 py-8 text-center">
              <p className="text-[13px] font-medium">No match in this vault</p>
              <p className="mt-1 text-[11.5px] text-muted">
                Nothing contains “{query.trim()}”. Try a client, a decision, or a file name.
              </p>
              <button
                type="button"
                className="btn btn-secondary btn-sm mt-3"
                onClick={() => {
                  onClose();
                  onCapture();
                }}
              >
                Capture it instead
              </button>
            </div>
          ) : (
            <>
              {visibleActions.length > 0 ? (
                <div className="px-2 pb-1 pt-2">
                  <p className="mono text-[9px] uppercase tracking-[0.14em] text-faint">Actions</p>
                </div>
              ) : null}
              {visibleActions.map((item) => {
                const index = items.indexOf(item);
                return (
                  <PaletteRow
                    key={item.id}
                    item={item}
                    index={index}
                    active={index === active}
                    onHover={() => setActive(index)}
                    onRun={() => runItem(item)}
                  />
                );
              })}
              {visibleNotes.length > 0 ? (
                <div className="px-2 pb-1 pt-3">
                  <p className="mono text-[9px] uppercase tracking-[0.14em] text-faint">
                    {trimmed ? "Notes" : "Hubs and recent notes"}
                  </p>
                </div>
              ) : null}
              {visibleNotes.map((item) => {
                const index = items.indexOf(item);
                return (
                  <PaletteRow
                    key={item.id}
                    item={item}
                    index={index}
                    active={index === active}
                    onHover={() => setActive(index)}
                    onRun={() => runItem(item)}
                  />
                );
              })}
            </>
          )}
        </div>

        <div className="flex items-center justify-between border-t border-line px-4 py-2">
          <div className="flex items-center gap-3 text-[10px] text-faint">
            <span className="flex items-center gap-1">
              <span className="kbd">↑</span>
              <span className="kbd">↓</span>
              navigate
            </span>
            <span className="flex items-center gap-1">
              <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
              open
            </span>
          </div>
          <span className="mono text-[9.5px] uppercase tracking-[0.12em] text-faint">Signal Desk</span>
        </div>
      </div>
    </div>
  );
}

function PaletteRow({
  item,
  index,
  active,
  onHover,
  onRun,
}: {
  item: Item;
  index: number;
  active: boolean;
  onHover: () => void;
  onRun: () => void;
}) {
  return (
    <button
      type="button"
      id={`palette-item-${item.id}`}
      role="option"
      aria-selected={active}
      onMouseMove={onHover}
      onClick={onRun}
      className={`flex w-full items-center gap-3 rounded-lg px-2.5 py-2 text-left transition-colors ${
        active ? "bg-white/[0.06]" : "hover:bg-white/[0.03]"
      }`}
    >
      {item.kind === "note" ? (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-black/20">
          <TypeDot type={item.note.type} size={8} />
        </span>
      ) : (
        <span className="flex h-7 w-7 shrink-0 items-center justify-center rounded-md border border-line bg-black/20 text-accent">
          <item.icon className="h-3.5 w-3.5" aria-hidden="true" />
        </span>
      )}
      <span className="min-w-0 flex-1">
        <span className="flex items-center gap-2">
          <span className="truncate text-[12.5px] text-ink">{item.title}</span>
          {item.kind === "note" && item.weak ? (
            <span className="mono shrink-0 rounded border border-amber-400/40 px-1 py-px text-[8.5px] uppercase tracking-[0.1em] text-amber-300">
              weak
            </span>
          ) : null}
        </span>
        <span className="mono block truncate text-[9.5px] text-faint">{item.subtitle}</span>
        {item.kind === "note" && item.reason && !item.weak ? (
          <span className="mono block truncate text-[9px] text-accent/70">{item.reason}</span>
        ) : null}
      </span>
      {active ? (
        <span className="mono hidden shrink-0 items-center gap-1 text-[9px] text-faint sm:flex">
          enter <CornerDownLeft className="h-3 w-3" aria-hidden="true" />
        </span>
      ) : null}
      <span className="sr-only">{index + 1}</span>
    </button>
  );
}

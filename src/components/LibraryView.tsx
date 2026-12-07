import { useEffect, useMemo, useState } from "react";
import { ArrowUpRight, Plus, Search, SlidersHorizontal, X } from "lucide-react";
import { EmptyState, TypeDot } from "./ui";
import { NOTE_TYPES, TYPE_COLOR, type Note, type NoteType } from "../lib/types";

/** Rows rendered at once; the list grows as you scroll, so a 2 000-note vault never mounts 2 000 anchors. */
const WINDOW_STEP = 150;

type LibraryViewProps = {
  notes: Note[];
  filters: Set<NoteType>;
  degree: Map<string, number>;
  onToggleType: (type: NoteType) => void;
  onResetFilters: () => void;
  onOpenNote: (id: string) => void;
  onCapture: () => void;
};

export function LibraryView({
  notes,
  filters,
  degree,
  onToggleType,
  onResetFilters,
  onOpenNote,
  onCapture,
}: LibraryViewProps) {
  const [query, setQuery] = useState("");
  const [showFilters, setShowFilters] = useState(false);
  const [windowSize, setWindowSize] = useState(WINDOW_STEP);
  const trimmed = query.trim().toLowerCase();

  const results = useMemo(() => {
    return notes.filter((note) => {
      if (!filters.has(note.type)) return false;
      if (!trimmed) return true;
      return [note.title, note.summary, note.path, note.type, ...note.body]
        .join(" ")
        .toLowerCase()
        .includes(trimmed);
    });
  }, [notes, filters, trimmed]);

  useEffect(() => setWindowSize(WINDOW_STEP), [trimmed, filters, notes.length]);

  useEffect(() => {
    if (windowSize >= results.length) return;
    const grow = () => {
      const scrolled = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 600;
      if (scrolled) setWindowSize((size) => Math.min(results.length, size + WINDOW_STEP));
    };
    window.addEventListener("scroll", grow, { passive: true });
    return () => window.removeEventListener("scroll", grow);
  }, [windowSize, results.length]);

  const shown = results.slice(0, windowSize);

  return (
    <div className="pb-12">
      <header className="flex flex-col gap-4 pt-6 pb-5 lg:pt-8 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <div className="flex items-center gap-2.5">
            <span className="h-px w-5 bg-accent/70" aria-hidden="true" />
            <span className="eyebrow text-accent/90">Library</span>
          </div>
          <h1 className="display mt-3 text-[30px] sm:text-[38px]">The whole vault, one index.</h1>
          <p className="mt-2 max-w-[560px] text-[13px] leading-relaxed text-muted">
            Search every sentence, not just titles. Type filters keep the table and the graph in step.
          </p>
        </div>
        <button type="button" className="btn btn-primary h-10 self-start sm:self-auto" onClick={onCapture}>
          <Plus className="h-4 w-4" aria-hidden="true" />
          New capture
        </button>
      </header>

      <div className="panel p-3 sm:p-4">
        <div className="flex items-center gap-2">
          <div className="relative flex-1">
            <label htmlFor="library-search" className="sr-only">
              Search notes
            </label>
            <Search
              className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-faint"
              aria-hidden="true"
            />
            <input
              id="library-search"
              type="search"
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder={`Search ${notes.length} notes for a phrase, a client, a decision…`}
              className="field h-10 pl-9 pr-9 text-[13px]"
            />
            {query ? (
              <button
                type="button"
                onClick={() => setQuery("")}
                className="absolute right-2 top-1/2 -translate-y-1/2 rounded p-1 text-faint transition-colors hover:text-ink"
                aria-label="Clear search"
              >
                <X className="h-3.5 w-3.5" aria-hidden="true" />
              </button>
            ) : null}
          </div>
          <button
            type="button"
            className={`btn btn-secondary h-10 shrink-0 px-3 lg:hidden ${showFilters ? "border-accent/40 text-accent" : ""}`}
            onClick={() => setShowFilters((v) => !v)}
            aria-expanded={showFilters}
          >
            <SlidersHorizontal className="h-4 w-4" aria-hidden="true" />
            <span>Types</span>
          </button>
        </div>

        <div className={`${showFilters ? "flex" : "hidden"} mt-3 flex-wrap gap-1.5 lg:flex`}>
          {NOTE_TYPES.map((type) => {
            const active = filters.has(type.id);
            return (
              <button
                key={type.id}
                type="button"
                aria-pressed={active}
                onClick={() => onToggleType(type.id)}
                className={`flex items-center gap-1.5 rounded-full border px-2.5 py-1 text-[11px] transition-colors ${
                  active
                    ? "border-line-strong bg-white/[0.06] text-ink"
                    : "border-line text-faint hover:text-muted"
                }`}
              >
                <span
                  className="h-1.5 w-1.5 rounded-full"
                  style={{ background: TYPE_COLOR[type.id], opacity: active ? 1 : 0.4 }}
                  aria-hidden="true"
                />
                {type.label}
                <span className="mono text-[9.5px] text-faint">
                  {notes.filter((n) => n.type === type.id).length}
                </span>
              </button>
            );
          })}
          <button
            type="button"
            onClick={onResetFilters}
            className="rounded-full px-2 py-1 text-[11px] text-faint underline decoration-line underline-offset-4 transition-colors hover:text-ink"
          >
            Show all
          </button>
        </div>
      </div>

      <div className="mt-4 flex items-center justify-between px-0.5">
        <p className="mono text-[10.5px] text-faint" role="status" aria-live="polite">
          {results.length} {results.length === 1 ? "note" : "notes"}
          {trimmed ? ` matching “${query.trim()}”` : ""}
        </p>
        <p className="mono hidden text-[10px] text-faint sm:block">sorted by recency</p>
      </div>

      {results.length === 0 ? (
        <div className="panel mt-2">
          <EmptyState
            icon={<Search className="h-4 w-4" aria-hidden="true" />}
            title="Nothing matches that"
            body={
              trimmed
                ? `No note contains “${query.trim()}”. Try a shorter phrase, or drop a type filter.`
                : "Every type is filtered out. Turn one back on to see the vault."
            }
            action={
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setQuery("");
                  onResetFilters();
                }}
              >
                Clear search and filters
              </button>
            }
          />
        </div>
      ) : (
        <ul className="panel mt-2 divide-y divide-line overflow-hidden" aria-label="Notes">
          <li className="grid grid-cols-[minmax(0,1fr)_auto] gap-3 px-3.5 py-2 md:hidden">
            <span className="eyebrow">Note</span>
            <span className="eyebrow text-right">Updated</span>
          </li>
          <li className="hidden grid-cols-[minmax(0,1fr)_110px_64px_88px] gap-3 px-4 py-2 md:grid">
            <span className="eyebrow">Note</span>
            <span className="eyebrow">Type</span>
            <span className="eyebrow text-right">Links</span>
            <span className="eyebrow text-right">Updated</span>
          </li>
          {shown.map((note) => {
            const connections = degree.get(note.id) ?? 0;
            return (
              <li key={note.id}>
                <a
                  href={`#/note/${note.id}`}
                  onClick={(e) => {
                    e.preventDefault();
                    onOpenNote(note.id);
                  }}
                  className="group grid grid-cols-[minmax(0,1fr)_auto] items-center gap-x-3 gap-y-1 px-3.5 py-3 transition-colors hover:bg-white/[0.035] md:grid-cols-[minmax(0,1fr)_110px_64px_88px] md:px-4"
                >
                  <span className="flex min-w-0 items-start gap-2.5">
                    <span className="mt-[7px] shrink-0">
                      <TypeDot type={note.type} />
                    </span>
                    <span className="min-w-0">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[13px] font-medium tracking-[-0.005em] text-ink">
                          {note.title}
                        </span>
                        {note.inbox ? (
                          <span className="mono shrink-0 rounded border border-accent/30 bg-accent/10 px-1 py-px text-[8.5px] uppercase tracking-[0.08em] text-accent">
                            inbox
                          </span>
                        ) : null}
                        <ArrowUpRight className="h-3 w-3 shrink-0 text-faint opacity-0 transition-opacity group-hover:opacity-100" aria-hidden="true" />
                      </span>
                      <span className="mt-0.5 hidden truncate text-[11.5px] text-muted md:block">{note.summary}</span>
                    </span>
                  </span>

                  <span className="hidden md:block">
                    <span
                      className="mono text-[10px] uppercase tracking-[0.08em]"
                      style={{ color: TYPE_COLOR[note.type] }}
                    >
                      {note.type}
                    </span>
                  </span>

                  <span className="col-start-2 row-start-1 flex items-center justify-end gap-2 md:col-auto md:row-auto md:justify-end">
                    <span className="mono text-[10px] text-faint md:hidden">
                      {connections} {connections === 1 ? "link" : "links"}
                    </span>
                    <span className="mono hidden text-[10.5px] text-faint md:inline">{connections}</span>
                    <span className="mono w-[66px] text-right text-[10px] text-faint md:w-auto">
                      {note.updated.replace(",", "")}
                    </span>
                  </span>
                </a>
              </li>
            );
          })}
          {shown.length < results.length ? (
            <li className="flex flex-wrap items-center justify-between gap-2 px-3.5 py-2.5 md:px-4">
              <span className="mono text-[10px] text-faint">
                showing {shown.length} of {results.length}
              </span>
              <button
                type="button"
                className="btn btn-quiet btn-sm"
                onClick={() => setWindowSize((size) => Math.min(results.length, size + WINDOW_STEP))}
              >
                Show {Math.min(WINDOW_STEP, results.length - shown.length)} more
              </button>
            </li>
          ) : null}
        </ul>
      )}
    </div>
  );
}

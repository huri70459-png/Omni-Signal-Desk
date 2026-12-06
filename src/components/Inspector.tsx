import { RotateCcw } from "lucide-react";
import { NOTE_TYPES, TYPE_COLOR, type Note, type NoteType } from "../lib/types";

type FilterRailProps = {
  counts: Map<NoteType, number>;
  filters: Set<NoteType>;
  onToggle: (type: NoteType) => void;
  onReset: () => void;
  visibleCount: number;
  total: number;
};

export function FilterRail({ counts, filters, onToggle, onReset, visibleCount, total }: FilterRailProps) {
  return (
    <section className="panel p-4" aria-labelledby="filter-title">
      <div className="flex items-center justify-between">
        <h2 id="filter-title" className="eyebrow">
          Filter
        </h2>
        <button
          type="button"
          onClick={onReset}
          className="flex items-center gap-1 text-[10.5px] text-faint transition-colors hover:text-ink"
        >
          <RotateCcw className="h-3 w-3" aria-hidden="true" />
          Reset
        </button>
      </div>
      <p className="mt-1 text-[11px] text-faint">
        <span className="mono text-muted">{visibleCount}</span> of {total} notes visible
      </p>
      <ul className="mt-3 space-y-0.5">
        {NOTE_TYPES.map((type) => {
          const active = filters.has(type.id);
          return (
            <li key={type.id}>
              <button
                type="button"
                onClick={() => onToggle(type.id)}
                aria-pressed={active}
                className={`group flex w-full items-center gap-2.5 rounded-md px-2 py-[7px] text-left transition-colors ${
                  active ? "text-ink hover:bg-white/[0.04]" : "text-faint hover:bg-white/[0.02]"
                }`}
              >
                <span
                  className="h-[7px] w-[7px] shrink-0 rounded-full transition-opacity"
                  style={{
                    background: TYPE_COLOR[type.id],
                    opacity: active ? 1 : 0.35,
                    boxShadow: active ? `0 0 0 3px ${TYPE_COLOR[type.id]}15` : "none",
                  }}
                  aria-hidden="true"
                />
                <span className={`flex-1 text-[12px] ${active ? "" : "line-through decoration-white/15"}`}>
                  {type.label}
                </span>
                <span className="mono text-[10.5px] tabular-nums text-faint">{counts.get(type.id) ?? 0}</span>
              </button>
            </li>
          );
        })}
      </ul>
      <p className="mt-3 border-t border-line pt-2.5 text-[10.5px] leading-relaxed text-faint">
        Filters apply to the graph and library. Triage is never filtered.
      </p>
    </section>
  );
}

type InspectorProps = {
  note: Note | null;
  degree: number;
  backlinks: Note[];
  neighbours: Note[];
  topHubs: { note: Note; degree: number }[];
  focusActive: boolean;
  onOpenNote: (id: string) => void;
  onToggleFocus: () => void;
  onClear: () => void;
};

export function Inspector({
  note,
  degree,
  backlinks,
  neighbours,
  topHubs,
  focusActive,
  onOpenNote,
  onToggleFocus,
  onClear,
}: InspectorProps) {
  if (!note) {
    return (
      <section className="panel p-4" aria-labelledby="inspector-title">
        <h2 id="inspector-title" className="eyebrow">
          Inspector
        </h2>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">
          Select a node to see its links. These are the notes holding the vault together.
        </p>
        <h3 className="mono mt-4 text-[9px] uppercase tracking-[0.14em] text-faint">Top hubs</h3>
        <ul className="mt-2 space-y-0.5">
          {topHubs.map(({ note: hub, degree: hubDegree }, index) => (
            <li key={hub.id}>
              <button
                type="button"
                onClick={() => onOpenNote(hub.id)}
                className="grid w-full grid-cols-[14px_minmax(0,1fr)_auto] items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-white/[0.04]"
              >
                <span className="mono text-[9px] leading-none text-faint">{String(index + 1).padStart(2, "0")}</span>
                <span className="flex min-w-0 items-center gap-2">
                  <span
                    className="h-1.5 w-1.5 shrink-0 rounded-full"
                    style={{ background: TYPE_COLOR[hub.type] }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 truncate text-[12px] leading-tight text-muted">{hub.title}</span>
                </span>
                <span className="mono text-[10px] leading-none text-faint">{hubDegree}</span>
              </button>
            </li>
          ))}
        </ul>
      </section>
    );
  }

  return (
    <section className="panel p-4" aria-labelledby="inspector-title">
      <div className="flex items-center justify-between">
        <h2 id="inspector-title" className="eyebrow">
          Inspector
        </h2>
        <button type="button" onClick={onClear} className="text-[10.5px] text-faint transition-colors hover:text-ink">
          Clear
        </button>
      </div>

      <div className="mt-3 flex items-center gap-2">
        <span
          className="h-2 w-2 rounded-full"
          style={{ background: TYPE_COLOR[note.type], boxShadow: `0 0 0 3px ${TYPE_COLOR[note.type]}20` }}
          aria-hidden="true"
        />
        <span className="mono text-[9.5px] uppercase tracking-[0.13em]" style={{ color: TYPE_COLOR[note.type] }}>
          {note.type}
        </span>
        <span className="text-[10.5px] text-faint">· {degree} connections</span>
      </div>
      <h3 className="mt-2 text-[15px] font-semibold leading-snug tracking-[-0.01em]">{note.title}</h3>
      <p className="mt-1.5 text-[12px] leading-relaxed text-muted">{note.summary}</p>

      <div className="mt-3 flex flex-wrap gap-1.5">
        <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenNote(note.id)}>
          Open note
        </button>
        <button
          type="button"
          className={`btn btn-sm ${focusActive ? "btn-primary" : "btn-quiet border border-line"}`}
          onClick={onToggleFocus}
          aria-pressed={focusActive}
        >
          {focusActive ? "Focused" : "Focus graph"}
        </button>
      </div>

      <div className="mt-4 border-t border-line pt-3">
        <div className="flex items-center justify-between">
          <h4 className="mono text-[9px] uppercase tracking-[0.14em] text-faint">Backlinks</h4>
          <span className="mono text-[10px] text-faint">{backlinks.length}</span>
        </div>
        {backlinks.length > 0 ? (
          <ul className="mt-2 space-y-0.5">
            {backlinks.slice(0, 5).map((link) => (
              <li key={link.id}>
                <button
                  type="button"
                  onClick={() => onOpenNote(link.id)}
                  className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-white/[0.04]"
                >
                  <span
                    className="h-1 w-1 shrink-0 rounded-full"
                    style={{ background: TYPE_COLOR[link.type] }}
                    aria-hidden="true"
                  />
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">{link.title}</span>
                </button>
              </li>
            ))}
          </ul>
        ) : (
          <p className="mt-2 text-[11.5px] leading-relaxed text-faint">
            Nothing links here yet. This is what an orphan looks like.
          </p>
        )}
      </div>

      <div className="mt-3 border-t border-line pt-3">
        <div className="flex items-center justify-between">
          <h4 className="mono text-[9px] uppercase tracking-[0.14em] text-faint">Linked notes</h4>
          <span className="mono text-[10px] text-faint">{neighbours.length}</span>
        </div>
        <ul className="mt-2 flex flex-wrap gap-1">
          {neighbours.slice(0, 6).map((link) => (
            <li key={link.id}>
              <button
                type="button"
                onClick={() => onOpenNote(link.id)}
                className="rounded border border-line px-1.5 py-1 text-[10.5px] text-muted transition-colors hover:border-line-strong hover:text-ink"
              >
                {link.title.length > 26 ? `${link.title.slice(0, 24)}…` : link.title}
              </button>
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}

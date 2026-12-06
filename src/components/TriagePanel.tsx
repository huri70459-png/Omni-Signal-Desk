import { useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowRight,
  Check,
  Inbox,
  Link2,
  Plus,
  Search,
  Sparkles,
  X,
} from "lucide-react";
import { EmptyState, TypeDot } from "./ui";
import { NOTE_TYPES, TYPE_COLOR, type Note, type NoteType, type Suggestion } from "../lib/types";

type TriagePanelProps = {
  inbox: Note[];
  active: Note | null;
  suggestions: Suggestion[];
  candidates: Note[];
  onSelect: (id: string) => void;
  onFile: (noteId: string, linkIds: string[], type: NoteType) => void;
  onKeep: (id: string) => void;
  onCapture: () => void;
};

export function TriagePanel({
  inbox,
  active,
  suggestions,
  candidates,
  onSelect,
  onFile,
  onKeep,
  onCapture,
}: TriagePanelProps) {
  const [checked, setChecked] = useState<Set<string>>(new Set());
  const [fileAs, setFileAs] = useState<NoteType>("concept");
  const [linkQuery, setLinkQuery] = useState("");
  const [linkOpen, setLinkOpen] = useState(false);
  const queueRef = useRef<HTMLDivElement>(null);
  const activeRowRef = useRef<HTMLButtonElement>(null);

  useEffect(() => {
    const queue = queueRef.current;
    const row = activeRowRef.current;
    if (!queue || !row) return;
    const queueRect = queue.getBoundingClientRect();
    const rowRect = row.getBoundingClientRect();
    if (rowRect.top < queueRect.top) {
      queue.scrollTop -= queueRect.top - rowRect.top;
    } else if (rowRect.bottom > queueRect.bottom) {
      queue.scrollTop += rowRect.bottom - queueRect.bottom;
    }
  }, [active?.id, inbox.length]);

  useEffect(() => {
    setChecked(new Set(suggestions.map((s) => s.note.id)));
    setFileAs(active?.type ?? "concept");
    setLinkQuery("");
    setLinkOpen(false);
    // Reset the drafting state only when the queue moves to a different capture.
  }, [active?.id]);

  const extraLinks = useMemo(() => {
    if (!linkQuery.trim()) return [];
    const query = linkQuery.toLowerCase();
    return candidates
      .filter((note) => !checked.has(note.id))
      .filter(
        (note) =>
          note.title.toLowerCase().includes(query) ||
          note.summary.toLowerCase().includes(query) ||
          note.type.includes(query),
      )
      .slice(0, 4);
  }, [linkQuery, candidates, checked]);

  const toggle = (id: string) => {
    setChecked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  return (
    <section className="panel flex flex-col overflow-hidden" aria-labelledby="triage-title">
      <div className="flex items-center justify-between border-b border-line px-4 py-3">
        <div className="flex items-center gap-2">
          <Inbox className="h-4 w-4 text-accent" aria-hidden="true" />
          <h2 id="triage-title" className="text-[13px] font-semibold tracking-[-0.01em]">
            Inbox triage
          </h2>
        </div>
        <span className="mono rounded-full border border-line px-2 py-0.5 text-[10px] text-muted">
          {inbox.length} left
        </span>
      </div>

      {inbox.length === 0 || !active ? (
        <EmptyState
          icon={<Check className="h-4 w-4" aria-hidden="true" />}
          title="Inbox clear"
          body="Every capture has a home. New notes land here first, so nothing gets lost between the thought and the vault."
          action={
            <button type="button" className="btn btn-secondary btn-sm" onClick={onCapture}>
              <Plus className="h-3.5 w-3.5" aria-hidden="true" />
              Capture a note
            </button>
          }
          className="flex-1 py-10"
        />
      ) : (
        <>
          <div ref={queueRef} className="scroll-thin max-h-[210px] overflow-y-auto border-b border-line">
            <ul aria-label="Capture queue">
              {inbox.map((note) => {
                const isActive = note.id === active.id;
                return (
                  <li key={note.id}>
                    <button
                      type="button"
                      ref={isActive ? activeRowRef : undefined}
                      onClick={() => onSelect(note.id)}
                      aria-current={isActive ? "true" : undefined}
                      className={`flex w-full items-center gap-2.5 border-l-2 px-3.5 py-2 text-left transition-colors ${
                        isActive
                          ? "border-accent bg-accent-soft/60"
                          : "border-transparent hover:bg-white/[0.03]"
                      }`}
                    >
                      <TypeDot type={note.type} />
                      <span
                        className={`min-w-0 flex-1 truncate text-[12px] ${
                          isActive ? "text-ink" : "text-muted"
                        }`}
                      >
                        {note.title}
                      </span>
                      <span className="mono shrink-0 text-[9.5px] text-faint">{note.updated.split(",")[0]}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          </div>

          <div className="px-4 py-3.5">
            <div className="flex items-center gap-2 text-[10px]">
              <span
                className="mono uppercase tracking-[0.13em]"
                style={{ color: TYPE_COLOR[active.type] }}
              >
                {active.type}
              </span>
              <span className="text-faint">· captured {active.updated.toLowerCase()}</span>
            </div>
            <h3 className="mt-1.5 text-[17px] font-semibold leading-snug tracking-[-0.02em]">{active.title}</h3>
            <p className="mt-1.5 line-clamp-3 text-[12px] leading-relaxed text-muted">
              {active.body[0] ?? active.summary}
            </p>
            <p className="mono mt-2 truncate text-[10px] text-faint">{active.path}</p>
          </div>

          <div className="border-t border-line px-4 py-3.5">
            <div className="flex items-center justify-between gap-3">
              <h4 className="eyebrow flex min-w-0 items-center gap-1.5 overflow-hidden">
                <Sparkles className="h-3 w-3 shrink-0 text-accent" aria-hidden="true" />
                <span className="truncate">Suggested links</span>
              </h4>
              <span className="mono shrink-0 whitespace-nowrap text-[10px] text-faint">
                {checked.size} selected
              </span>
            </div>

            {suggestions.length > 0 ? (
              <ul className="mt-2.5 space-y-1.5">
                {suggestions.map(({ note, reason }) => {
                  const isChecked = checked.has(note.id);
                  return (
                    <li key={note.id}>
                      <button
                        type="button"
                        role="checkbox"
                        aria-checked={isChecked}
                        onClick={() => toggle(note.id)}
                        className={`group flex w-full items-start gap-2.5 rounded-lg border px-2.5 py-2 text-left transition-colors ${
                          isChecked
                            ? "border-accent/25 bg-accent-soft/40"
                            : "border-line bg-black/10 hover:border-line-strong"
                        }`}
                      >
                        <span
                          className={`mt-0.5 flex h-4 w-4 shrink-0 items-center justify-center rounded-[4px] border transition-colors ${
                            isChecked
                              ? "border-accent bg-accent text-[#07231c]"
                              : "border-line-strong text-transparent"
                          }`}
                          aria-hidden="true"
                        >
                          <Check className="h-3 w-3" strokeWidth={3} />
                        </span>
                        <span className="min-w-0 flex-1">
                          <span className="flex items-center gap-1.5">
                            <TypeDot type={note.type} size={6} />
                            <span className="truncate text-[12px] font-medium text-ink">{note.title}</span>
                          </span>
                          <span className="mono mt-0.5 block truncate text-[9.5px] text-faint">{reason}</span>
                        </span>
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : (
              <p className="mt-2 rounded-lg border border-dashed border-line px-3 py-3 text-[11.5px] leading-relaxed text-faint">
                No confident matches yet. File it alone and it becomes an orphan — still findable, just harder
                to reach.
              </p>
            )}

            {linkOpen ? (
              <div className="mt-2.5">
                <label htmlFor="extra-link" className="sr-only">
                  Search notes to link
                </label>
                <div className="relative">
                  <Search
                    className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-faint"
                    aria-hidden="true"
                  />
                  <input
                    id="extra-link"
                    autoFocus
                    value={linkQuery}
                    onChange={(e) => setLinkQuery(e.target.value)}
                    onKeyDown={(e) => {
                      if (e.key === "Escape") {
                        setLinkOpen(false);
                        setLinkQuery("");
                      }
                    }}
                    className="field h-9 pl-8 text-[12px]"
                    placeholder="Find another note…"
                  />
                  <button
                    type="button"
                    className="absolute right-1.5 top-1/2 -translate-y-1/2 rounded p-1 text-faint hover:text-ink"
                    onClick={() => {
                      setLinkOpen(false);
                      setLinkQuery("");
                    }}
                    aria-label="Close link search"
                  >
                    <X className="h-3.5 w-3.5" aria-hidden="true" />
                  </button>
                </div>
                {linkQuery ? (
                  extraLinks.length > 0 ? (
                    <ul className="mt-1.5 overflow-hidden rounded-lg border border-line">
                      {extraLinks.map((note) => (
                        <li key={note.id} className="border-b border-line last:border-0">
                          <button
                            type="button"
                            onClick={() => {
                              setChecked((prev) => new Set(prev).add(note.id));
                              setLinkOpen(false);
                              setLinkQuery("");
                            }}
                            className="flex w-full items-center gap-2 px-2.5 py-2 text-left transition-colors hover:bg-white/[0.04]"
                          >
                            <TypeDot type={note.type} size={6} />
                            <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">{note.title}</span>
                            <Plus className="h-3 w-3 shrink-0 text-faint" aria-hidden="true" />
                          </button>
                        </li>
                      ))}
                    </ul>
                  ) : (
                    <p className="mt-1.5 text-[11px] text-faint">No notes match “{linkQuery}”.</p>
                  )
                ) : null}
              </div>
            ) : (
              <button
                type="button"
                onClick={() => setLinkOpen(true)}
                className="mt-2 flex items-center gap-1.5 text-[11px] text-muted transition-colors hover:text-accent"
              >
                <Link2 className="h-3 w-3" aria-hidden="true" />
                Link another note
              </button>
            )}

            {checked.size > 0 && !linkOpen ? (
              <ul className="mt-2 flex flex-wrap gap-1" aria-label="Selected links">
                {[...checked].map((id) => {
                  const note =
                    suggestions.find((s) => s.note.id === id)?.note ?? candidates.find((n) => n.id === id);
                  if (!note) return null;
                  return (
                    <li key={id}>
                      <button
                        type="button"
                        onClick={() => toggle(id)}
                        className="group flex items-center gap-1 rounded border border-line bg-white/[0.03] px-1.5 py-0.5 text-[10px] text-muted hover:border-coral/40 hover:text-ink"
                        aria-label={`Remove link to ${note.title}`}
                      >
                        <span className="max-w-[130px] truncate">{note.title}</span>
                        <X className="h-2.5 w-2.5 text-faint group-hover:text-coral" aria-hidden="true" />
                      </button>
                    </li>
                  );
                })}
              </ul>
            ) : null}
          </div>

          <div className="mt-auto border-t border-line px-4 py-3.5">
            <label htmlFor="file-as" className="label">
              File as
            </label>
            <select
              id="file-as"
              className="field mb-2.5"
              value={fileAs}
              onChange={(e) => setFileAs(e.target.value as NoteType)}
            >
              {NOTE_TYPES.map((type) => (
                <option key={type.id} value={type.id} className="bg-surface text-ink">
                  {type.label}
                </option>
              ))}
            </select>
            <div className="flex items-center gap-2">
              <button
                type="button"
                className="btn btn-primary flex-1"
                onClick={() => onFile(active.id, [...checked], fileAs)}
              >
                File to vault
                <ArrowRight className="h-4 w-4" aria-hidden="true" />
              </button>
              <button type="button" className="btn btn-quiet border border-line" onClick={() => onKeep(active.id)}>
                Keep
              </button>
            </div>
            <p className="mono mt-2 truncate text-[9.5px] text-faint">
              → {active.path.replace(/^inbox\//, "")}
            </p>
          </div>
        </>
      )}
    </section>
  );
}

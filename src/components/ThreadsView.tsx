import { useEffect, useMemo, useState } from "react";
import {
  ArrowDown,
  ArrowUp,
  ArrowUpRight,
  Check,
  ClipboardCopy,
  ListTree,
  Plus,
  Search,
  Trash2,
  X,
} from "lucide-react";
import { EmptyState, TypeDot } from "./ui";
import { threadOutline } from "../lib/synthesis";
import type { ToastTone } from "./Toasts";
import type { Note, Thread } from "../lib/types";

type ThreadsViewProps = {
  notes: Note[];
  threads: Thread[];
  onCreate: (title: string, question: string) => void;
  onUpdate: (thread: Thread) => void;
  onDelete: (id: string) => void;
  onOpenNote: (id: string) => void;
  onToast: (tone: ToastTone, title: string, description?: string) => void;
};

export function ThreadsView({
  notes,
  threads,
  onCreate,
  onUpdate,
  onDelete,
  onOpenNote,
  onToast,
}: ThreadsViewProps) {
  const byId = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);
  const [selectedId, setSelectedId] = useState<string | null>(threads[0]?.id ?? null);
  const [creating, setCreating] = useState(false);
  const [title, setTitle] = useState("");
  const [question, setQuestion] = useState("");
  const [noteQuery, setNoteQuery] = useState("");
  const [confirmDelete, setConfirmDelete] = useState(false);

  const selected = threads.find((thread) => thread.id === selectedId) ?? null;

  useEffect(() => {
    if (selectedId && threads.some((thread) => thread.id === selectedId)) return;
    setSelectedId(threads[0]?.id ?? null);
    setConfirmDelete(false);
    setNoteQuery("");
  }, [threads, selectedId]);

  useEffect(() => {
    setConfirmDelete(false);
    setNoteQuery("");
  }, [selectedId]);

  const addable = useMemo(() => {
    if (!selected || !noteQuery.trim()) return [];
    const query = noteQuery.toLowerCase();
    return notes
      .filter((note) => !note.inbox)
      .filter((note) => !selected.items.includes(note.id))
      .filter(
        (note) =>
          note.title.toLowerCase().includes(query) ||
          note.summary.toLowerCase().includes(query) ||
          note.type.includes(query),
      )
      .slice(0, 5);
  }, [notes, noteQuery, selected]);

  const startThread = () => {
    onCreate(title, question);
    setTitle("");
    setQuestion("");
    setCreating(false);
  };

  const move = (index: number, offset: number) => {
    if (!selected) return;
    const target = index + offset;
    if (target < 0 || target >= selected.items.length) return;
    const items = selected.items.slice();
    const [moved] = items.splice(index, 1);
    items.splice(target, 0, moved);
    onUpdate({ ...selected, items });
  };

  const removeItem = (index: number) => {
    if (!selected) return;
    const items = selected.items.slice();
    items.splice(index, 1);
    onUpdate({ ...selected, items });
  };

  const appendItem = (id: string) => {
    if (!selected) return;
    onUpdate({ ...selected, items: [...selected.items, id] });
    setNoteQuery("");
  };

  const copyOutline = async () => {
    if (!selected) return;
    const outline = threadOutline(selected, notes);
    try {
      await navigator.clipboard.writeText(outline);
      onToast("success", "Outline copied", `${selected.items.length} sections ready to paste`);
    } catch {
      onToast("error", "Clipboard blocked", "The browser refused the copy — select the outline text instead.");
    }
  };

  return (
    <div className="grid gap-4 lg:grid-cols-[290px_minmax(0,1fr)]">
      <section className="panel flex flex-col overflow-hidden" aria-label="Threads">
        <div className="flex items-center justify-between border-b border-line px-3.5 py-2.5">
          <h2 className="eyebrow">Threads · {threads.length}</h2>
          <button
            type="button"
            className="icon-btn"
            aria-label="New thread"
            onClick={() => {
              setCreating((prev) => !prev);
              setTitle("");
              setQuestion("");
            }}
          >
            {creating ? <X size={14} /> : <Plus size={15} />}
          </button>
        </div>

        {creating ? (
          <form
            className="border-b border-line p-3"
            onSubmit={(event) => {
              event.preventDefault();
              startThread();
            }}
          >
            <input
              className="field"
              placeholder="Thread title"
              aria-label="Thread title"
              value={title}
              onChange={(event) => setTitle(event.target.value)}
              autoFocus
            />
            <input
              className="field mt-2"
              placeholder="Question it answers (optional)"
              aria-label="Thread question"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
            />
            <button type="submit" className="btn btn-primary btn-sm mt-2 w-full" disabled={!title.trim()}>
              Start thread
            </button>
          </form>
        ) : null}

        <div className="scroll-thin max-h-[300px] overflow-y-auto lg:max-h-[calc(100vh-260px)]">
          {threads.length === 0 ? (
            <EmptyState
              icon={<ListTree size={16} aria-hidden="true" />}
              title="No threads yet"
              body="A thread is an ordered set of notes answering one question. Start one, or save any ask as a thread."
              action={
                <button type="button" className="btn btn-secondary btn-sm" onClick={() => setCreating(true)}>
                  <Plus size={13} aria-hidden="true" />
                  New thread
                </button>
              }
            />
          ) : (
            threads.map((thread) => (
              <button
                key={thread.id}
                type="button"
                onClick={() => setSelectedId(thread.id)}
                aria-current={thread.id === selectedId}
                className={`flex w-full flex-col gap-1 border-b border-line px-3.5 py-2.5 text-left transition-colors hover:bg-white/[0.03] ${
                  thread.id === selectedId ? "bg-accent/[0.06]" : ""
                }`}
              >
                <span className="flex items-start justify-between gap-2">
                  <span className="text-[12.5px] font-medium leading-snug text-ink">{thread.title}</span>
                  <span className="mono shrink-0 text-[10px] text-faint">{thread.items.length}</span>
                </span>
                {thread.question ? (
                  <span className="line-clamp-1 text-[11px] text-muted">{thread.question}</span>
                ) : null}
              </button>
            ))
          )}
        </div>
      </section>

      {selected ? (
        <section className="panel flex flex-col overflow-hidden" aria-label="Thread outline">
          <div className="border-b border-line px-4 py-3">
            <div className="flex items-start justify-between gap-3">
              <div className="min-w-0 flex-1">
                <input
                  className="w-full bg-transparent text-[16px] font-semibold tracking-tight text-ink outline-none focus-visible:text-accent"
                  value={selected.title}
                  aria-label="Thread title"
                  onChange={(event) => onUpdate({ ...selected, title: event.target.value })}
                />
                <input
                  className="mt-1 w-full bg-transparent text-[12px] text-muted outline-none placeholder:text-faint"
                  value={selected.question}
                  placeholder="Add the question this thread answers…"
                  aria-label="Thread question"
                  onChange={(event) => onUpdate({ ...selected, question: event.target.value })}
                />
              </div>
              <div className="flex shrink-0 items-center gap-1.5">
                <button type="button" className="btn btn-secondary btn-sm" onClick={copyOutline}>
                  <ClipboardCopy size={13} aria-hidden="true" />
                  Copy
                </button>
                {confirmDelete ? (
                  <span className="flex items-center gap-1">
                    <button
                      type="button"
                      className="btn btn-sm border border-coral/40 bg-coral/10 text-coral"
                      onClick={() => onDelete(selected.id)}
                    >
                      Delete
                    </button>
                    <button type="button" className="icon-btn" aria-label="Cancel delete" onClick={() => setConfirmDelete(false)}>
                      <X size={14} />
                    </button>
                  </span>
                ) : (
                  <button
                    type="button"
                    className="icon-btn hover:!text-coral"
                    aria-label="Delete thread"
                    onClick={() => setConfirmDelete(true)}
                  >
                    <Trash2 size={14} />
                  </button>
                )}
              </div>
            </div>
            <p className="mono mt-2 text-[10px] text-faint">
              {selected.items.length} {selected.items.length === 1 ? "section" : "sections"} · outline order is your
              argument order
            </p>
          </div>

          <div className="flex-1 p-3.5">
            {selected.items.length === 0 ? (
              <EmptyState
                icon={<ListTree size={16} aria-hidden="true" />}
                title="Empty thread"
                body="Add the notes that answer the question, in the order the argument should be read."
                className="py-6"
              />
            ) : (
              <ol className="flex flex-col gap-2">
                {selected.items.map((id, index) => {
                  const note = byId.get(id);
                  if (!note) return null;
                  return (
                    <li key={`${id}-${index}`} className="group flex items-start gap-2.5 rounded-[9px] border border-line bg-raised/60 p-2.5">
                      <span className="mono mt-0.5 w-4 shrink-0 text-[11px] text-accent/70">{index + 1}</span>
                      <div className="min-w-0 flex-1">
                        <button
                          type="button"
                          onClick={() => onOpenNote(note.id)}
                          className="flex items-center gap-1.5 text-left text-[12.5px] font-medium text-ink hover:text-accent"
                        >
                          <TypeDot type={note.type} size={6} />
                          <span className="truncate">{note.title}</span>
                          <ArrowUpRight size={11} aria-hidden="true" className="shrink-0 text-faint" />
                        </button>
                        <p className="mt-0.5 line-clamp-2 text-[11.5px] leading-relaxed text-muted">{note.summary}</p>
                      </div>
                      <div className="flex shrink-0 items-center gap-0.5 opacity-70 transition-opacity group-hover:opacity-100">
                        <button
                          type="button"
                          className="icon-btn !h-6 !w-6"
                          aria-label={`Move ${note.title} up`}
                          disabled={index === 0}
                          onClick={() => move(index, -1)}
                        >
                          <ArrowUp size={12} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn !h-6 !w-6"
                          aria-label={`Move ${note.title} down`}
                          disabled={index === selected.items.length - 1}
                          onClick={() => move(index, 1)}
                        >
                          <ArrowDown size={12} />
                        </button>
                        <button
                          type="button"
                          className="icon-btn !h-6 !w-6 hover:!text-coral"
                          aria-label={`Remove ${note.title}`}
                          onClick={() => removeItem(index)}
                        >
                          <X size={12} />
                        </button>
                      </div>
                    </li>
                  );
                })}
              </ol>
            )}

            <div className="mt-3 rounded-[9px] border border-dashed border-line p-2.5">
              <label className="label flex items-center gap-1.5" htmlFor="thread-note-search">
                <Search size={11} aria-hidden="true" />
                Add a note
              </label>
              <div className="relative mt-1.5">
                <input
                  id="thread-note-search"
                  className="field"
                  placeholder="Search the library…"
                  value={noteQuery}
                  onChange={(event) => setNoteQuery(event.target.value)}
                  autoComplete="off"
                />
              </div>
              {addable.length > 0 ? (
                <ul className="mt-1.5 flex flex-col gap-1">
                  {addable.map((note) => (
                    <li key={note.id}>
                      <button
                        type="button"
                        onClick={() => appendItem(note.id)}
                        className="flex w-full items-center gap-2 rounded-[7px] px-2 py-1.5 text-left text-[11.5px] text-muted hover:bg-white/[0.04] hover:text-ink"
                      >
                        <Plus size={11} aria-hidden="true" className="text-accent" />
                        <span className="truncate">{note.title}</span>
                      </button>
                    </li>
                  ))}
                </ul>
              ) : noteQuery.trim() ? (
                <p className="mono mt-2 text-[10.5px] text-faint">no unused note matches</p>
              ) : null}
            </div>
          </div>

          <div className="border-t border-line px-4 py-2.5">
            <p className="mono flex items-center gap-1.5 text-[10px] text-faint">
              <Check size={11} aria-hidden="true" className="text-accent" />
              Saved locally · copy exports markdown with sources
            </p>
          </div>
        </section>
      ) : (
        <section className="panel">
          <EmptyState
            icon={<ListTree size={16} aria-hidden="true" />}
            title="Pick a thread"
            body="Threads hold notes in the order an argument should be read. Ask the vault, save the answer, then tighten it here."
          />
        </section>
      )}
    </div>
  );
}

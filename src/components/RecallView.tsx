import { CalendarClock, ListTree, Sparkles } from "lucide-react";
import { AskPanel } from "./AskPanel";
import { ThreadsView } from "./ThreadsView";
import { ReviewQueue } from "./ReviewQueue";
import type { ToastTone } from "./Toasts";
import type { Note, RecallTab, ReviewState, ReviewVerdict, Thread } from "../lib/types";

export type { RecallTab };

const TABS: { id: RecallTab; label: string; icon: typeof Sparkles }[] = [
  { id: "ask", label: "Ask", icon: Sparkles },
  { id: "threads", label: "Threads", icon: ListTree },
  { id: "review", label: "Review", icon: CalendarClock },
];

type RecallViewProps = {
  tab: RecallTab;
  notes: Note[];
  threads: Thread[];
  review: ReviewState;
  dueCount: number;
  onTab: (tab: RecallTab) => void;
  onOpenNote: (id: string) => void;
  onCreateThread: (title: string, question: string) => void;
  onCreateThreadFromAsk: (title: string, question: string, items: string[]) => void;
  onUpdateThread: (thread: Thread) => void;
  onDeleteThread: (id: string) => void;
  onVerdict: (id: string, verdict: ReviewVerdict) => void;
  onToast: (tone: ToastTone, title: string, description?: string) => void;
};

export function RecallView({
  tab,
  notes,
  threads,
  review,
  dueCount,
  onTab,
  onOpenNote,
  onCreateThread,
  onCreateThreadFromAsk,
  onUpdateThread,
  onDeleteThread,
  onVerdict,
  onToast,
}: RecallViewProps) {
  const counts: Record<RecallTab, number | null> = {
    ask: null,
    threads: threads.length,
    review: dueCount,
  };

  return (
    <div className="w-full">
      <header className="mb-5 flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
        <div>
          <p className="eyebrow">Recall &amp; synthesis</p>
          <h1 className="mt-1 text-[24px] font-semibold tracking-[-0.02em] text-ink sm:text-[28px]">
            Ask the vault. Argue with the answer.
          </h1>
          <p className="mt-1.5 max-w-[560px] text-[12.5px] leading-relaxed text-muted">
            Three passes over the same notes: ask what they say, thread the answer into an outline, then let the
            oldest ones come back.
          </p>
        </div>
      </header>

      <div
        role="tablist"
        aria-label="Recall views"
        className="mb-4 flex w-full gap-1 rounded-[10px] border border-line bg-surface/70 p-1 sm:w-auto sm:self-start"
      >
        {TABS.map(({ id, label, icon: Icon }) => {
          const active = tab === id;
          return (
            <button
              key={id}
              type="button"
              role="tab"
              aria-selected={active}
              aria-controls={`recall-${id}`}
              className={`flex flex-1 items-center justify-center gap-1.5 rounded-[7px] px-3 py-1.5 text-[12px] font-medium transition-colors sm:flex-none ${
                active ? "bg-accent/12 text-ink shadow-[inset_0_0_0_1px_rgba(124,224,195,0.22)]" : "text-muted hover:text-ink"
              }`}
              onClick={() => onTab(id)}
            >
              <Icon size={13} aria-hidden="true" className={active ? "text-accent" : "text-faint"} />
              {label}
              {counts[id] !== null ? (
                <span className={`mono text-[10px] ${active ? "text-accent" : "text-faint"}`}>{counts[id]}</span>
              ) : null}
            </button>
          );
        })}
      </div>

      <div id={`recall-${tab}`} role="tabpanel">
        {tab === "ask" ? (
          <AskPanel notes={notes} onOpenNote={onOpenNote} onSaveThread={onCreateThreadFromAsk} />
        ) : tab === "threads" ? (
          <ThreadsView
            notes={notes}
            threads={threads}
            onCreate={onCreateThread}
            onUpdate={onUpdateThread}
            onDelete={onDeleteThread}
            onOpenNote={onOpenNote}
            onToast={onToast}
          />
        ) : (
          <ReviewQueue notes={notes} state={review} onVerdict={onVerdict} onOpenNote={onOpenNote} />
        )}
      </div>
    </div>
  );
}

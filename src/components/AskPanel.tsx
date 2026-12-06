import { useState } from "react";
import {
  ArrowUpRight,
  Braces,
  CornerDownLeft,
  Link2,
  ListTree,
  Quote,
  SearchX,
  Sparkles,
} from "lucide-react";
import { EmptyState, TypeChip } from "./ui";
import { askBrain } from "../lib/synthesis";
import type { AskResult, Note } from "../lib/types";

const SUGGESTED = [
  "What did we decide about markdown?",
  "How does the Apex retainer work?",
  "What is link density?",
  "Why spaced recall?",
];

type AskPanelProps = {
  notes: Note[];
  onOpenNote: (id: string) => void;
  onSaveThread: (title: string, question: string, items: string[]) => void;
};

export function AskPanel({ notes, onOpenNote, onSaveThread }: AskPanelProps) {
  const [question, setQuestion] = useState("");
  const [result, setResult] = useState<AskResult | null>(null);

  const ask = (text: string) => {
    const trimmed = text.trim();
    if (!trimmed) return;
    setQuestion(trimmed);
    setResult(askBrain(trimmed, notes));
  };

  const saveThread = () => {
    if (!result || result.passages.length === 0) return;
    const title = result.question.length > 64 ? `${result.question.slice(0, 64).trim()}…` : result.question;
    onSaveThread(title, result.question, result.passages.map((passage) => passage.note.id));
  };

  return (
    <div className="mx-auto flex w-full max-w-3xl flex-col gap-5">
      <form
        className="panel p-4 sm:p-5"
        onSubmit={(event) => {
          event.preventDefault();
          ask(question);
        }}
      >
        <label className="label block" htmlFor="ask-input">
          Ask the vault
        </label>
        <div className="mt-2 flex flex-col gap-2 sm:flex-row">
          <div className="relative flex-1">
            <Sparkles
              size={15}
              aria-hidden="true"
              className="pointer-events-none absolute left-3 top-1/2 -translate-y-1/2 text-faint"
            />
            <input
              id="ask-input"
              className="field pl-9"
              placeholder="What do my notes say about…"
              value={question}
              onChange={(event) => setQuestion(event.target.value)}
              autoComplete="off"
            />
          </div>
          <button type="submit" className="btn btn-primary btn-sm shrink-0" disabled={!question.trim()}>
            Answer
            <CornerDownLeft size={13} aria-hidden="true" />
          </button>
        </div>
        <div className="mt-3 flex flex-wrap items-center gap-1.5">
          <span className="eyebrow mr-1">try</span>
          {SUGGESTED.map((suggestion) => (
            <button
              key={suggestion}
              type="button"
              className="chip hover:border-accent/40 hover:text-ink"
              onClick={() => ask(suggestion)}
            >
              {suggestion}
            </button>
          ))}
        </div>
      </form>

      {result === null ? (
        <section className="panel p-4 sm:p-5">
          <div className="flex items-start gap-3">
            <div className="mt-0.5 flex h-8 w-8 shrink-0 items-center justify-center rounded-full border border-line bg-white/[0.03] text-accent">
              <Braces size={15} aria-hidden="true" />
            </div>
            <div>
              <h2 className="text-[14px] font-semibold tracking-tight text-ink">Answers are assembled, not invented</h2>
              <p className="mt-1 text-[12.5px] leading-relaxed text-muted">
                Ask a question and the desk ranks your own notes, pulls the sentence that answers it, and shows
                where each line came from. Nothing is generated — if the vault is thin, it says so.
              </p>
              <ul className="mt-4 space-y-2 text-[12px] text-muted">
                <li className="flex items-center gap-2">
                  <SearchX size={13} aria-hidden="true" className="text-faint" />
                  Gaps are reported: terms no note mentions yet.
                </li>
                <li className="flex items-center gap-2">
                  <Link2 size={13} aria-hidden="true" className="text-faint" />
                  Links between the top notes are checked before the answer claims a trail.
                </li>
                <li className="flex items-center gap-2">
                  <ListTree size={13} aria-hidden="true" className="text-faint" />
                  Any answer can become a thread outline in one click.
                </li>
              </ul>
            </div>
          </div>
        </section>
      ) : (
        <>
          <section className="panel overflow-hidden" aria-live="polite">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line px-4 py-2.5">
              <span className="eyebrow">Synthesis</span>
              <div className="flex items-center gap-2">
                <span className="mono text-[10.5px] text-faint">
                  {result.passages.length} {result.passages.length === 1 ? "note" : "notes"} · {result.terms.length}{" "}
                  {result.terms.length === 1 ? "term" : "terms"}
                </span>
                {result.passages.length > 0 ? (
                  <button type="button" className="btn btn-secondary btn-sm" onClick={saveThread}>
                    <ListTree size={13} aria-hidden="true" />
                    Save as thread
                  </button>
                ) : null}
              </div>
            </div>
            <div className="border-l-2 border-accent/60 px-4 py-4 sm:px-5">
              <h2 className="text-[15px] font-medium leading-relaxed tracking-tight text-ink">{result.lead}</h2>
              {result.missing.length > 0 ? (
                <p className="mono mt-2.5 text-[10.5px] leading-relaxed text-faint">
                  no note mentions: {result.missing.join(", ")}
                </p>
              ) : null}
            </div>
          </section>

          {result.passages.length === 0 ? (
            <section className="panel">
              <EmptyState
                icon={<Quote size={16} aria-hidden="true" />}
                title="Nothing to quote"
                body="No note scored high enough to answer this. Capture the question, then file it against the notes it touches — the next ask will have something to cite."
              />
            </section>
          ) : (
            <section className="flex flex-col gap-2.5" aria-label="Evidence">
              <div className="flex items-baseline justify-between px-1">
                <h3 className="eyebrow">Evidence</h3>
                <span className="mono text-[10.5px] text-faint">strongest first</span>
              </div>
              {result.passages.map((passage, position) => (
                <article key={passage.note.id} className="panel group p-4">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex items-center gap-2">
                        <span className="mono text-[10px] text-faint">{String(position + 1).padStart(2, "0")}</span>
                        <TypeChip type={passage.note.type} />
                      </div>
                      <button
                        type="button"
                        onClick={() => onOpenNote(passage.note.id)}
                        className="mt-1.5 flex items-center gap-1.5 text-left text-[14px] font-semibold tracking-tight text-ink hover:text-accent"
                      >
                        {passage.note.title}
                        <ArrowUpRight size={13} aria-hidden="true" className="shrink-0 text-faint" />
                      </button>
                      <p className="mono mt-0.5 truncate text-[10px] text-faint">{passage.note.path}</p>
                    </div>
                    <span className="mono shrink-0 rounded-full border border-line px-2 py-0.5 text-[10px] text-muted">
                      {passage.score.toFixed(1)}
                    </span>
                  </div>
                  <blockquote className="mt-2.5 border-l border-line pl-3 text-[12.5px] leading-relaxed text-muted">
                    “{passage.excerpt}”
                  </blockquote>
                  <div className="mt-2.5 flex flex-wrap gap-1">
                    {passage.hits.map((hit) => (
                      <span key={hit} className="chip !text-[10px] text-accent/80">
                        {hit}
                      </span>
                    ))}
                  </div>
                </article>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}

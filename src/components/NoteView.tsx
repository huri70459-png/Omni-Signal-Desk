import { useState } from "react";
import { ArrowLeft, Check, Copy, Crosshair, Inbox, Link2 } from "lucide-react";
import { TypeDot } from "./ui";
import { TYPE_COLOR, type Note } from "../lib/types";

type NoteViewProps = {
  note: Note;
  outgoing: Note[];
  backlinks: Note[];
  neighbours: Note[];
  degree: number;
  onOpenNote: (id: string) => void;
  onOpenInGraph: (id: string) => void;
  onBack: () => void;
};

export function NoteView({
  note,
  outgoing,
  backlinks,
  neighbours,
  degree,
  onOpenNote,
  onOpenInGraph,
  onBack,
}: NoteViewProps) {
  const [copied, setCopied] = useState(false);

  const copyPath = async () => {
    try {
      await navigator.clipboard.writeText(note.path);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      setCopied(false);
    }
  };

  return (
    <div className="pb-12">
      <div className="pt-5 lg:pt-7">
        <button
          type="button"
          onClick={onBack}
          className="group inline-flex items-center gap-1.5 text-[11.5px] text-muted transition-colors hover:text-ink"
        >
          <ArrowLeft className="h-3.5 w-3.5 transition-transform group-hover:-translate-x-0.5" aria-hidden="true" />
          Back to library
        </button>
      </div>

      <div className="mt-5 grid gap-5 xl:grid-cols-[minmax(0,1fr)_280px]">
        <article className="min-w-0">
          <div className="flex flex-wrap items-center gap-2">
            <span className="flex items-center gap-1.5">
              <TypeDot type={note.type} />
              <span className="mono text-[9.5px] uppercase tracking-[0.14em]" style={{ color: TYPE_COLOR[note.type] }}>
                {note.type}
              </span>
            </span>
            <span className="text-faint" aria-hidden="true">/</span>
            <span className="mono text-[10px] text-faint">{note.path}</span>
            {note.inbox ? (
              <span className="chip border-accent/30 bg-accent/10 text-[9.5px] uppercase tracking-[0.1em] text-accent">
                <Inbox className="h-2.5 w-2.5" aria-hidden="true" />
                inbox
              </span>
            ) : null}
            {note.ambiguous ? (
              <span className="chip border-amber-400/40 bg-amber-500/10 text-[9.5px] uppercase tracking-[0.1em] text-amber-200">
                ambiguous link
              </span>
            ) : null}
          </div>

          <h1 className="display mt-3 text-[30px] leading-[1.05] sm:text-[38px]">{note.title}</h1>
          <p className="mt-3 max-w-[620px] text-[14px] leading-relaxed text-muted">{note.summary}</p>

          <div className="mono mt-4 flex flex-wrap items-center gap-x-4 gap-y-1.5 border-y border-line py-2.5 text-[10px] text-faint">
            <span>Updated {note.updated.toLowerCase()}</span>
            <span aria-hidden="true">·</span>
            <span>
              {degree} connection{degree === 1 ? "" : "s"}
            </span>
            <span aria-hidden="true">·</span>
            <span>{backlinks.length} backlinks</span>
            <span aria-hidden="true">·</span>
            <span className="text-muted">local markdown</span>
          </div>

          {note.inbox ? (
            <div className="mt-4 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-accent/25 bg-accent-soft/50 px-3.5 py-2.5">
              <p className="text-[12px] text-muted">
                This note is still in the <span className="text-ink">inbox</span>. Give it a home and links on
                the desk.
              </p>
              <button type="button" className="btn btn-secondary btn-sm" onClick={() => onOpenInGraph(note.id)}>
                Triage on the desk
              </button>
            </div>
          ) : null}

          <div className="mt-6 max-w-[680px] space-y-4 text-[14px] leading-[1.75] text-[#cfdedb]">
            {note.body.map((paragraph, index) => (
              <p key={index}>{paragraph}</p>
            ))}
          </div>

          <div className="mt-8 grid gap-4 border-t border-line pt-5 sm:grid-cols-2">
            <section aria-labelledby="links-out">
              <div className="flex items-center justify-between">
                <h2 id="links-out" className="eyebrow">
                  Links out
                </h2>
                <span className="mono text-[10px] text-faint">{outgoing.length}</span>
              </div>
              <ul className="mt-2 space-y-1">
                {outgoing.length === 0 ? (
                  <li className="rounded-lg border border-dashed border-line px-3 py-3 text-[11.5px] leading-relaxed text-faint">
                    No links yet. An orphan — file it with links to make it findable.
                  </li>
                ) : (
                  outgoing.map((link) => <RelatedRow key={link.id} note={link} onOpenNote={onOpenNote} />)
                )}
              </ul>
            </section>

            <section aria-labelledby="backlinks">
              <div className="flex items-center justify-between">
                <h2 id="backlinks" className="eyebrow">
                  Backlinks
                </h2>
                <span className="mono text-[10px] text-faint">{backlinks.length}</span>
              </div>
              <ul className="mt-2 space-y-1">
                {backlinks.length === 0 ? (
                  <li className="rounded-lg border border-dashed border-line px-3 py-3 text-[11.5px] leading-relaxed text-faint">
                    Nothing points here yet. Suggested links in triage are how a note earns its first arrival.
                  </li>
                ) : (
                  backlinks.map((link) => <RelatedRow key={link.id} note={link} onOpenNote={onOpenNote} />)
                )}
              </ul>
            </section>
          </div>
        </article>

        <aside className="xl:sticky xl:top-6 xl:self-start">
          <div className="panel p-4">
            <h2 className="eyebrow">In the graph</h2>
            <p className="mt-1.5 text-[11.5px] leading-relaxed text-muted">
              {degree > 0
                ? `This note sits beside ${neighbours.length} neighbours. Focus the graph to see only them.`
                : "This note has no neighbours yet. Focus mode will have nothing to show until it earns a link."}
            </p>
            <button
              type="button"
              className="btn btn-secondary btn-sm mt-3 w-full"
              onClick={() => onOpenInGraph(note.id)}
            >
              <Crosshair className="h-3.5 w-3.5" aria-hidden="true" />
              Focus in graph
            </button>
            <button type="button" className="btn btn-quiet btn-sm mt-1 w-full" onClick={copyPath}>
              {copied ? (
                <Check className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
              ) : (
                <Copy className="h-3.5 w-3.5" aria-hidden="true" />
              )}
              {copied ? "Path copied" : "Copy path"}
            </button>
            <p className="mono mt-2 truncate rounded border border-line bg-black/25 px-2 py-1.5 text-[10px] text-faint">
              {note.path}
            </p>
          </div>

          {neighbours.length > 0 ? (
            <div className="panel mt-3 p-4">
              <div className="flex items-center justify-between">
                <h2 className="eyebrow">Neighbours</h2>
                <Link2 className="h-3 w-3 text-faint" aria-hidden="true" />
              </div>
              <ul className="mt-2 space-y-0.5">
                {neighbours.slice(0, 6).map((link) => (
                  <li key={link.id}>
                    <button
                      type="button"
                      onClick={() => onOpenNote(link.id)}
                      className="flex w-full items-center gap-2 rounded-md px-1.5 py-1.5 text-left transition-colors hover:bg-white/[0.04]"
                    >
                      <TypeDot type={link.type} size={6} />
                      <span className="min-w-0 flex-1 truncate text-[11.5px] text-muted">{link.title}</span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}
        </aside>
      </div>
    </div>
  );
}

function RelatedRow({ note, onOpenNote }: { note: Note; onOpenNote: (id: string) => void }) {
  return (
    <li>
      <button
        type="button"
        onClick={() => onOpenNote(note.id)}
        className="flex w-full items-center gap-2 rounded-md border border-transparent px-2 py-1.5 text-left transition-colors hover:border-line hover:bg-white/[0.03]"
      >
        <span className="h-1 w-1 shrink-0 rounded-full bg-accent/60" aria-hidden="true" />
        <span className="min-w-0 flex-1 truncate text-[12px] text-muted">{note.title}</span>
        <span className="mono shrink-0 text-[9px] uppercase tracking-[0.08em] text-faint">{note.type}</span>
      </button>
    </li>
  );
}

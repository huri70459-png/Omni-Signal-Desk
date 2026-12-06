import { useMemo } from "react";
import { ArrowUpRight, CalendarCheck, Check, Clock, Link2, PencilLine, Sun } from "lucide-react";
import { EmptyState, TypeChip } from "./ui";
import { reviewReason, reviewStats, relativeDue, REVIEW_INTERVALS } from "../lib/synthesis";
import type { Note, ReviewState, ReviewVerdict } from "../lib/types";

const PASS_SIZE = 5;

type ReviewQueueProps = {
  notes: Note[];
  state: ReviewState;
  onVerdict: (id: string, verdict: ReviewVerdict) => void;
  onOpenNote: (id: string) => void;
};

export function ReviewQueue({ notes, state, onVerdict, onOpenNote }: ReviewQueueProps) {
  const now = Date.now();
  const stats = useMemo(() => reviewStats(state, notes, now), [state, notes, now]);
  const byId = useMemo(() => new Map(notes.map((note) => [note.id, note])), [notes]);
  const pass = stats.due.slice(0, PASS_SIZE);
  const remaining = stats.due.length - pass.length;
  const doneToday = stats.reviewedToday;
  const totalToday = doneToday + stats.dueCount;
  const progress = totalToday === 0 ? 1 : doneToday / totalToday;

  return (
    <div className="grid gap-4 xl:grid-cols-[minmax(0,1fr)_270px]">
      <div className="flex flex-col gap-3">
        <section className="panel p-4">
          <div className="flex flex-wrap items-start justify-between gap-3">
            <div>
              <h2 className="flex items-center gap-2 text-[14px] font-semibold tracking-tight text-ink">
                <Sun size={15} aria-hidden="true" className="text-accent" />
                Today’s pass
              </h2>
              <p className="mt-1 max-w-[440px] text-[12px] leading-relaxed text-muted">
                Notes resurface by age, not by inbox. A pass is deliberately small — five notes, then stop.
              </p>
            </div>
            <div className="text-right">
              <div className="mono text-[22px] leading-none text-ink">{stats.dueCount}</div>
              <div className="eyebrow mt-1">due now</div>
            </div>
          </div>
          <div className="mt-3.5">
            <div className="h-1 overflow-hidden rounded-full bg-white/[0.06]">
              <div
                className="h-full rounded-full bg-accent/70 transition-[width] duration-500"
                style={{ width: `${Math.round(progress * 100)}%` }}
              />
            </div>
            <p className="mono mt-2 text-[10px] text-faint">
              {doneToday} reviewed today · {stats.dueCount} left · {stats.upcomingWeek} land in the next 7 days
            </p>
          </div>
        </section>

        {pass.length === 0 ? (
          <section className="panel">
            <EmptyState
              icon={<CalendarCheck size={16} aria-hidden="true" />}
              title="Queue clear"
              body={
                stats.nextDue
                  ? `Every note in rotation is resting. Next resurfacing ${relativeDue(stats.nextDue, now)} — ${stats.upcomingWeek} notes this week.`
                  : "Everything in rotation is reviewed. File more captures and they enter the queue automatically."
              }
            />
          </section>
        ) : (
          <ul className="flex flex-col gap-2.5">
            {pass.map(({ note, entry, overdueDays }) => {
              const neighbours = note.links
                .map((id) => byId.get(id))
                .filter((linked): linked is Note => Boolean(linked))
                .slice(0, 3);
              return (
                <li key={note.id} className="panel p-4">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <div className="min-w-0">
                      <TypeChip type={note.type} />
                      <button
                        type="button"
                        onClick={() => onOpenNote(note.id)}
                        className="mt-1.5 flex items-center gap-1.5 text-left text-[14px] font-semibold tracking-tight text-ink hover:text-accent"
                      >
                        {note.title}
                        <ArrowUpRight size={13} aria-hidden="true" className="shrink-0 text-faint" />
                      </button>
                      <p className="mt-1 text-[12px] leading-relaxed text-muted">{note.summary}</p>
                    </div>
                    <div className="flex shrink-0 flex-col items-end gap-1">
                      <span className="mono rounded-full border border-line px-2 py-0.5 text-[10px] text-muted">
                        step {entry.step + 1}/{REVIEW_INTERVALS.length}
                      </span>
                      {overdueDays > 0 ? (
                        <span className="mono text-[10px] text-amber">{overdueDays}d overdue</span>
                      ) : null}
                    </div>
                  </div>

                  <p className="mono mt-2.5 flex items-center gap-1.5 text-[10.5px] text-faint">
                    <Clock size={11} aria-hidden="true" />
                    {reviewReason(entry, note, now)}
                  </p>

                  {neighbours.length > 0 ? (
                    <div className="mt-2 flex flex-wrap items-center gap-1">
                      <Link2 size={11} aria-hidden="true" className="mr-0.5 text-faint" />
                      {neighbours.map((linked) => (
                        <button
                          key={linked.id}
                          type="button"
                          onClick={() => onOpenNote(linked.id)}
                          className="chip !text-[10px] hover:border-accent/40 hover:text-ink"
                        >
                          {linked.title}
                        </button>
                      ))}
                    </div>
                  ) : (
                    <p className="mono mt-2 text-[10px] text-coral/80">orphan · no links yet</p>
                  )}

                  <div className="mt-3 flex flex-wrap gap-1.5">
                    <button type="button" className="btn btn-primary btn-sm" onClick={() => onVerdict(note.id, "true")}>
                      <Check size={12} aria-hidden="true" />
                      Still true
                    </button>
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => onVerdict(note.id, "revise")}>
                      <PencilLine size={12} aria-hidden="true" />
                      Needs work
                    </button>
                    <button type="button" className="btn btn-quiet btn-sm" onClick={() => onVerdict(note.id, "snooze")}>
                      Snooze a week
                    </button>
                  </div>
                </li>
              );
            })}
          </ul>
        )}

        {remaining > 0 ? (
          <p className="mono px-1 text-[10.5px] text-faint">
            {remaining} more due after this pass — clear these and the next ones surface.
          </p>
        ) : null}
      </div>

      <aside className="flex flex-col gap-3">
        <section className="panel p-4">
          <h3 className="eyebrow">Rotation</h3>
          <dl className="mt-3 space-y-2.5 text-[12px]">
            <Row label="Notes in rotation" value={stats.activeCount} />
            <Row label="Due now" value={stats.dueCount} tone={stats.dueCount > 0 ? "amber" : undefined} />
            <Row label="Next 7 days" value={stats.upcomingWeek} />
            <Row label="Reviewed today" value={stats.reviewedToday} tone="accent" />
          </dl>
        </section>

        <section className="panel-flat p-4">
          <h3 className="eyebrow">The schedule</h3>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            “Still true” pushes a note out to the next step. “Needs work” sends it back to the first one.
            Archived notes never resurface.
          </p>
          <div className="mt-3 flex flex-wrap items-center gap-1">
            {REVIEW_INTERVALS.map((days, index) => (
              <span key={days} className="flex items-center gap-1">
                <span className="mono rounded border border-line px-1.5 py-0.5 text-[10px] text-muted">{days}d</span>
                {index < REVIEW_INTERVALS.length - 1 ? <span className="text-faint">→</span> : null}
              </span>
            ))}
          </div>
        </section>

        <section className="panel-flat p-4">
          <h3 className="eyebrow">Why this exists</h3>
          <p className="mt-2 text-[12px] leading-relaxed text-muted">
            A vault only pays interest when notes come back. The queue is the one place the desk asks you to
            re-read instead of write.
          </p>
        </section>
      </aside>
    </div>
  );
}

function Row({ label, value, tone }: { label: string; value: number; tone?: "amber" | "accent" }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-muted">{label}</dt>
      <dd
        className={`mono text-[12.5px] ${
          tone === "amber" ? "text-amber" : tone === "accent" ? "text-accent" : "text-ink"
        }`}
      >
        {value}
      </dd>
    </div>
  );
}

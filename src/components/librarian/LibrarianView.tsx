import { useCallback, useEffect, useMemo, useState } from "react";
import {
  ArrowUpRight,
  Check,
  CircleAlert,
  Gauge,
  Link2,
  Plug,
  RefreshCw,
  RotateCcw,
  Sparkles,
  X,
} from "lucide-react";
import { baseUrl } from "../../lib/base";
import {
  OFFLINE_HEALTH,
  applyProposal,
  buildProposals,
  ledgerCounts,
  librarianHealth,
  mergeLedger,
  proposalAge,
  readLedger,
  requestModelProposals,
  revertProposal,
  recordApplied,
  writeLedger,
  type Ledger,
  type LibrarianHealth,
  type Proposal,
} from "../../lib/librarian";
import {
  computeDrift,
  driftReason,
  loadGoals,
  type DriftReport,
  type GoalSet,
} from "../../lib/goals";
import {
  buildSearchIndex,
  evaluateJudged,
  excerptOf,
  logQuery,
  readQueryLog,
  searchIndexed,
  zeroResultQueries,
  type JudgedQuery,
  type QueryLogEntry,
  type RelevanceReport,
  type SearchIndex,
} from "../../lib/search";
import { lexicalOnly } from "../../lib/search";
import { ndcgAtK, recallAtK } from "../../lib/search";
import { readIndexCache, writeIndexCache } from "../../lib/indexCache";
import type { Note, NoteType } from "../../lib/types";

type Props = {
  notes: Note[];
  dueCount: number;
  reviewActive: number;
  onApplyNotes: (notes: Note[]) => void;
  onOpenNote: (id: string) => void;
  onToast: (kind: "success" | "info" | "error", title: string, detail?: string) => void;
};

type Baseline = { ndcgAt5: number; recallAt5: number };

const KIND_LABEL: Record<Proposal["kind"], string> = {
  link: "Link",
  merge: "Merge",
  split: "Split",
  retire: "Retire",
  rename: "Rename",
  retag: "Retag",
  status: "Status",
  drift: "Drift",
};

function pct(value: number): string {
  return `${Math.round(value * 100)}%`;
}

export function LibrarianView({
  notes,
  dueCount,
  reviewActive,
  onApplyNotes,
  onOpenNote,
  onToast,
}: Props) {
  const index = useMemo(() => buildSearchIndex(notes, readIndexCache() ?? undefined), [notes]);
  useEffect(() => {
    writeIndexCache(index);
  }, [index]);
  const [goals, setGoals] = useState<GoalSet | null>(null);
  const [goalsError, setGoalsError] = useState<string | null>(null);
  const [health, setHealth] = useState<LibrarianHealth>(OFFLINE_HEALTH);
  const [ledger, setLedger] = useState<Ledger>(() => readLedger());
  const [report, setReport] = useState<DriftReport | null>(null);
  const [judged, setJudged] = useState<JudgedQuery[]>([]);
  const [relevance, setRelevance] = useState<RelevanceReport | null>(null);
  const [baseline, setBaseline] = useState<Baseline | null>(null);
  const [log, setLog] = useState<QueryLogEntry[]>(() => readQueryLog());
  const [busy, setBusy] = useState(false);
  const [filter, setFilter] = useState<"pending" | "applied" | "rejected">("pending");
  const [query, setQuery] = useState("");
  const [typeFilter, setTypeFilter] = useState<NoteType | "all">("all");
  const [submitted, setSubmitted] = useState("");

  const hits = useMemo(() => {
    if (!submitted.trim()) return [];
    return searchIndexed(
      index,
      notes,
      submitted,
      typeFilter === "all" ? { limit: 6 } : { limit: 6, types: new Set([typeFilter]) },
    );
  }, [index, notes, submitted, typeFilter]);

  const runSearch = (value: string) => {
    const trimmed = value.trim();
    if (!trimmed) return;
    const found = searchIndexed(
      index,
      notes,
      trimmed,
      typeFilter === "all" ? { limit: 6 } : { limit: 6, types: new Set([typeFilter]) },
    );
    setSubmitted(trimmed);
    setLog(logQuery(trimmed, found.length));
  };

  useEffect(() => {
    const controller = new AbortController();
    loadGoals(controller.signal)
      .then((next) => {
        setGoals(next);
        setGoalsError(null);
      })
      .catch((error: Error) => {
        if (error.name !== "AbortError") setGoalsError(error.message);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => {
    let cancelled = false;
    fetch(baseUrl("/eval/judged-queries.json"), { cache: "no-store" })
      .then((response) => (response.ok ? response.json() : Promise.reject(new Error(`Judged set ${response.status}`))))
      .then((data: JudgedQuery[]) => {
        if (cancelled || !Array.isArray(data)) return;
        setJudged(data);
        setRelevance(evaluateJudged(index, notes, data, 5));
        let ndcg = 0;
        let recall = 0;
        for (const item of data) {
          const ranked = lexicalOnly(index, notes, item.query, 10);
          ndcg += ndcgAtK(ranked, item.relevant, 5);
          recall += recallAtK(ranked, item.relevant, 5);
        }
        setBaseline({ ndcgAt5: ndcg / data.length, recallAt5: recall / data.length });
      })
      .catch(() => {
        if (!cancelled) {
          setRelevance(null);
          setBaseline(null);
        }
      });
    return () => {
      cancelled = true;
    };
  }, [index, notes]);

  useEffect(() => {
    if (!goals) {
      setReport(null);
      return;
    }
    setReport(computeDrift(notes, goals, { dueCount, reviewActive }));
  }, [notes, goals, dueCount, reviewActive]);

  useEffect(() => {
    if (!goals) return;
    const next = mergeLedger(readLedger(), buildProposals(notes, goals, index, Date.now(), { dueCount, reviewActive }));
    setLedger(next);
    writeLedger(next);
  }, [goals, index, notes, dueCount, reviewActive]);

  const refresh = useCallback(() => {
    if (!goals) return;
    const next = mergeLedger(ledger, buildProposalsSafe(notes, goals, index, dueCount, reviewActive));
    setLedger(next);
    writeLedger(next);
    setLog(readQueryLog());
  }, [goals, index, ledger, notes, dueCount, reviewActive]);

  useEffect(() => {
    const controller = new AbortController();
    librarianHealth(controller.signal)
      .then((next) => setHealth(next))
      .catch(() => undefined);
    return () => controller.abort();
  }, []);

  const decide = useCallback(
    (proposal: Proposal, state: "applied" | "rejected") => {
      if (state === "rejected") {
        const next = ledger.map((item) =>
          item.id === proposal.id ? { ...item, state, decidedAt: Date.now() } : item,
        );
        setLedger(next);
        writeLedger(next);
        onToast("info", "Proposal rejected", "It stays in the ledger and will not be re-proposed.");
        return;
      }
      const result = applyProposal(proposal, notes);
      if (result.changed) onApplyNotes(result.notes);
      const next = recordApplied(ledger, proposal.id, result.undo);
      setLedger(next);
      writeLedger(next);
      onToast(result.changed ? "success" : "info", proposal.title, result.detail);
    },
    [ledger, notes, onApplyNotes, onToast],
  );

  const undo = useCallback(
    (proposal: Proposal) => {
      const result = revertProposal(proposal, notes);
      if (!result.changed) {
        onToast("info", "Undo refused", result.detail);
        return;
      }
      onApplyNotes(result.notes);
      const next = ledger.map((item) =>
        item.id === proposal.id ? { ...item, state: "reverted" as const, decidedAt: Date.now() } : item,
      );
      setLedger(next);
      writeLedger(next);
      onToast("success", "Reverted", result.detail);
    },
    [ledger, notes, onApplyNotes, onToast],
  );

  const askModel = useCallback(async () => {
    if (!goals) return;
    setBusy(true);
    try {
      const result = await requestModelProposals(notes, goals);
      if (!result.ok) {
        onToast("error", "Librarian model unavailable", result.error);
        return;
      }
      const next = mergeLedger(ledger, result.proposals);
      setLedger(next);
      writeLedger(next);
      onToast(
        result.proposals.length > 0 ? "success" : "info",
        result.proposals.length > 0
          ? `${result.proposals.length} model proposals added`
          : "Model returned no proposals",
        result.traceId ? `Trace ${result.traceId.slice(0, 8)} · ${health.model ?? health.provider}` : undefined,
      );
    } finally {
      setBusy(false);
    }
  }, [goals, health.model, health.provider, ledger, notes, onToast]);

  const counts = ledgerCounts(ledger);
  const visible = ledger.filter((proposal) =>
    filter === "pending"
      ? proposal.state === "proposed"
      : filter === "applied"
        ? proposal.state === "applied"
        : proposal.state === "rejected",
  );
  const zeros = zeroResultQueries(log);

  return (
    <div className="space-y-6 pb-16">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Cortex · librarian</p>
          <h1 className="mt-1 font-display text-[30px] leading-none text-ink">The librarian reads, the vault decides.</h1>
          <p className="mt-2 max-w-2xl text-[13px] leading-[1.7] text-muted">
            Alignment, proposals and relevance are computed from the loaded notes. A model can only propose; every
            change waits in the ledger for approval.
          </p>
        </div>
        <div className="flex flex-wrap items-center gap-2">
          <span
            className={`chip ${health.provider === "none" ? "text-faint" : "text-accent"}`}
            title={health.detail}
          >
            <Plug className="h-3 w-3" />
            {health.gateway ? health.provider : "gateway offline"}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={refresh} disabled={!goals}>
            <RefreshCw className="h-3.5 w-3.5" />
            Regenerate
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={askModel}
            disabled={busy || health.provider === "none"}
            title={health.detail}
          >
            <Sparkles className="h-3.5 w-3.5" />
            {busy ? "Asking…" : "Ask the model"}
          </button>
        </div>
      </header>

      <section className="panel p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <label htmlFor="librarian-search" className="eyebrow">
            Hybrid retrieval
          </label>
          <span className="mono text-[9.5px] uppercase tracking-[0.08em] text-faint">
            BM25 + vectors · RRF · boosts last
          </span>
        </div>
        <form
          className="mt-2 flex gap-2"
          onSubmit={(event) => {
            event.preventDefault();
            runSearch(query);
          }}
        >
          <input
            id="librarian-search"
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Search the vault the way you would ask a colleague…"
            aria-label="Search the vault"
            className="field flex-1 text-[13px]"
            autoComplete="off"
          />
          <button type="submit" className="btn btn-secondary btn-sm">
            Search
          </button>
        </form>
        <div className="mt-2 flex flex-wrap gap-1" role="group" aria-label="Filter by note type">
          {(["all", "concept", "client", "product", "decision", "content", "skill"] as const).map((option) => (
            <button
              key={option}
              type="button"
              onClick={() => setTypeFilter(option)}
              aria-pressed={typeFilter === option}
              className={`rounded border px-2 py-0.5 text-[10px] capitalize transition-colors ${
                typeFilter === option
                  ? "border-accent/40 bg-accent/15 text-accent"
                  : "border-white/10 text-muted hover:text-ink"
              }`}
            >
              {option}
            </button>
          ))}
        </div>
        {submitted ? (
          <div className="mt-3">
            <div className="flex items-baseline justify-between gap-2">
              <p className="mono text-[9.5px] uppercase tracking-[0.08em] text-faint">Search results</p>
              <span className="mono text-[9.5px] text-faint">
                {hits.length} {hits.length === 1 ? "passage" : "passages"}
              </span>
            </div>
            <ul className="mt-1.5 space-y-1.5" aria-label="Search results">
              {hits.length === 0 ? (
                <li className="rounded-lg border border-dashed border-white/10 px-3 py-3 text-[12px] text-faint">
                  No passage matched “{submitted}”. It was logged as a zero-result query.
                </li>
              ) : (
                hits.map((hit) => (
                  <li key={hit.chunk.id} className="rounded-lg border border-white/8 bg-white/[0.02] px-3 py-2">
                    <div className="flex items-start justify-between gap-3">
                      <button
                        type="button"
                        onClick={() => onOpenNote(hit.note.id)}
                        className="min-w-0 text-left text-[12.5px] text-ink hover:text-accent"
                      >
                        {hit.note.title}
                      </button>
                      <span className="mono shrink-0 text-[10px] text-accent">{hit.score.toFixed(3)}</span>
                    </div>
                    <p className="mono mt-0.5 text-[9.5px] text-faint">
                      [[{hit.note.id}#{hit.chunk.heading.slice(0, 40)}]] · {hit.reason}
                      {hit.weak ? <span className="ml-1 text-amber-300">· weak</span> : null}
                    </p>
                    <p className="mt-1 text-[11.5px] leading-[1.55] text-muted">{excerptOf(hit)}</p>
                  </li>
                ))
              )}
            </ul>
          </div>
        ) : (
          <p className="mt-2 text-[11px] leading-[1.5] text-faint">
            Results are note passages, cited as [[note#heading]]. Searches are logged locally; zero-result queries
            appear on the right.
          </p>
        )}
      </section>

      <div className="grid gap-4 lg:grid-cols-[1.05fr_0.95fr]">
        <section className="panel p-5">
          <div className="flex items-start justify-between gap-4">
            <div>
              <p className="eyebrow">Goal alignment</p>
              <div className="mt-2 flex items-end gap-3">
                <span className="font-display text-[46px] leading-none text-ink">{report ? report.score : "—"}</span>
                <span className="pb-1 text-[12px] text-muted">/ 100</span>
                <span
                  className={`chip ml-1 ${
                    report?.band === "on-goal"
                      ? "text-accent"
                      : report?.band === "drifting"
                        ? "text-warn"
                        : "text-danger"
                  }`}
                >
                  {report ? report.band.replace("-", " ") : "reading goals"}
                </span>
              </div>
              <p className="mt-2 max-w-md text-[12.5px] leading-[1.65] text-muted">
                {report ? driftReason(report) : goalsError ?? "Loading goals.md from the vault."}
              </p>
            </div>
            <Gauge className="h-5 w-5 text-accent" />
          </div>

          <div className="mt-4 h-1.5 overflow-hidden rounded-full bg-white/8">
            <div
              className="h-full rounded-full bg-accent transition-[width] duration-500"
              style={{ width: `${report?.score ?? 0}%` }}
            />
          </div>

          <div className="mt-4 space-y-2">
            {report?.contributors.length ? (
              report.contributors.map((contributor) => (
                <div key={contributor.id} className="rounded-lg border border-white/8 bg-white/[0.02] px-3 py-2">
                  <div className="flex items-center justify-between gap-3">
                    <span className="text-[12.5px] text-ink">{contributor.label}</span>
                    <span className="mono text-[10px] text-faint">−{contributor.weight}</span>
                  </div>
                  <p className="mt-1 text-[11.5px] leading-[1.55] text-muted">{contributor.detail}</p>
                  <p className="mt-1 text-[11px] leading-[1.55] text-accent/90">{contributor.suggestion}</p>
                  {contributor.noteIds.length ? (
                    <div className="mt-1.5 flex flex-wrap gap-1">
                      {contributor.noteIds.slice(0, 4).map((id) => (
                        <button
                          key={id}
                          type="button"
                          onClick={() => onOpenNote(id)}
                          className="rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-muted hover:border-accent/40 hover:text-accent"
                        >
                          {id}
                        </button>
                      ))}
                    </div>
                  ) : null}
                </div>
              ))
            ) : (
              <p className="rounded-lg border border-dashed border-white/10 px-3 py-3 text-[12px] text-faint">
                No drift contributors. Every filed note is linked and inside a goal.
              </p>
            )}
          </div>
        </section>

        <section className="panel p-5">
          <p className="eyebrow">Objectives</p>
          <div className="mt-3 space-y-3">
            {report?.goals.length ? (
              report.goals.map((progress) => (
                <div key={progress.goal.id}>
                  <div className="flex items-baseline justify-between gap-3">
                    <span className="text-[13px] text-ink">{progress.goal.title}</span>
                    <span className="mono text-[10px] text-faint">
                      {progress.recentIds.length}/{progress.noteIds.length} active · {progress.keyResults} KR
                    </span>
                  </div>
                  <div className="mt-1.5 h-1 overflow-hidden rounded-full bg-white/8">
                    <div
                      className="h-full rounded-full bg-accent/80"
                      style={{ width: `${progress.coverage}%` }}
                    />
                  </div>
                  <p className="mt-1 text-[10.5px] text-faint">
                    {progress.lastTouchedDays === null
                      ? "No notes anchored yet"
                      : `Last touched ${progress.lastTouchedDays} days ago`}
                    {" · "}
                    {progress.coverage}% touched in 30 days
                  </p>
                  <ul className="mt-1 space-y-0.5">
                    {progress.goal.keyResults.slice(0, 3).map((kr) => (
                      <li key={kr} className="flex gap-1.5 text-[11px] leading-[1.5] text-muted">
                        <span className="mt-[5px] h-1 w-1 shrink-0 rounded-full bg-accent/70" />
                        {kr}
                      </li>
                    ))}
                  </ul>
                </div>
              ))
            ) : (
              <p className="text-[12px] text-faint">{goals ? "goals.md has no objectives yet." : "Waiting for goals.md."}</p>
            )}
          </div>
          {goals && goals.nonGoals.length ? (
            <p className="mt-4 border-t border-white/8 pt-3 text-[11px] leading-[1.6] text-faint">
              <span className="mono uppercase tracking-[0.08em]">Non-goals</span> · {goals.nonGoals.join(" · ")}
            </p>
          ) : null}
        </section>
      </div>

      <div className="grid gap-4 lg:grid-cols-[1.2fr_0.8fr]">
        <section className="panel p-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <p className="eyebrow">Action ledger</p>
              <p className="mt-1 text-[12px] text-muted">
                {counts.proposed} proposed · {counts.applied} applied · {counts.rejected} rejected
              </p>
            </div>
            <div className="flex gap-1 rounded-md border border-white/10 bg-white/[0.03] p-0.5">
              {(["pending", "applied", "rejected"] as const).map((option) => (
                <button
                  key={option}
                  type="button"
                  onClick={() => setFilter(option)}
                  aria-pressed={filter === option}
                  className={`rounded px-2.5 py-1 text-[10.5px] capitalize transition-colors ${
                    filter === option ? "bg-accent/18 text-accent" : "text-muted hover:text-ink"
                  }`}
                >
                  {option}
                </button>
              ))}
            </div>
          </div>

          <ul className="mt-3 space-y-2" aria-label="Librarian proposals">
            {visible.length === 0 ? (
              <li className="rounded-lg border border-dashed border-white/10 px-3 py-6 text-center text-[12px] text-faint">
                Nothing here. Regenerate proposals, or ask the model when a provider is connected.
              </li>
            ) : (
              visible.map((proposal) => (
                <li key={proposal.id} className="rounded-lg border border-white/8 bg-white/[0.02] px-3 py-3">
                  <div className="flex items-start justify-between gap-3">
                    <div className="min-w-0">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="chip text-[9px] uppercase tracking-[0.08em]">{KIND_LABEL[proposal.kind]}</span>
                        <span className="mono text-[9.5px] uppercase tracking-[0.08em] text-faint">
                          {proposal.origin === "model" ? "model" : "local rules"} · {proposalAge(proposal)}
                        </span>
                      </div>
                      <p className="mt-1.5 text-[13px] leading-[1.4] text-ink">{proposal.title}</p>
                      <p className="mt-1 text-[11.5px] leading-[1.6] text-muted">{proposal.rationale}</p>
                      <div className="mt-2 flex flex-wrap items-center gap-1.5">
                        {proposal.sourceIds.map((id) => (
                          <button
                            key={id}
                            type="button"
                            onClick={() => onOpenNote(id)}
                            className="inline-flex items-center gap-1 rounded border border-white/10 px-1.5 py-0.5 text-[10px] text-muted hover:border-accent/40 hover:text-accent"
                          >
                            {id}
                            <ArrowUpRight className="h-2.5 w-2.5" />
                          </button>
                        ))}
                      </div>
                      {proposal.cites && proposal.cites.length > 0 ? (
                        <ul className="mt-2 space-y-1" aria-label="Verified citations">
                          {proposal.cites.slice(0, 3).map((cite) => (
                            <li
                              key={`${cite.noteId}:${cite.quote}`}
                              className="border-l border-accent/35 pl-2 text-[11px] leading-[1.5]"
                            >
                              <button
                                type="button"
                                onClick={() => onOpenNote(cite.noteId)}
                                className="mono text-[9.5px] uppercase tracking-[0.08em] text-accent hover:underline"
                              >
                                {cite.noteId}
                              </button>
                              <span className="block text-faint">“{cite.quote.slice(0, 140)}”</span>
                            </li>
                          ))}
                        </ul>
                      ) : null}
                    </div>
                    <div className="shrink-0 text-right">
                      <p className="mono text-[11px] text-accent">{pct(proposal.confidence)}</p>
                      <p className="mono text-[9px] text-faint">confidence</p>
                    </div>
                  </div>
                  <div className="mt-2 h-0.5 overflow-hidden rounded-full bg-white/8">
                    <div className="h-full rounded-full bg-accent/70" style={{ width: `${proposal.confidence * 100}%` }} />
                  </div>
                  {proposal.state === "proposed" ? (
                    <div className="mt-2.5 flex gap-1.5">
                      <button type="button" className="btn btn-primary btn-sm" onClick={() => decide(proposal, "applied")}>
                        <Check className="h-3 w-3" />
                        {proposal.action.type === "memo" ? "Acknowledge" : "Approve"}
                      </button>
                      <button type="button" className="btn btn-quiet btn-sm" onClick={() => decide(proposal, "rejected")}>
                        <X className="h-3 w-3" />
                        Reject
                      </button>
                    </div>
                  ) : proposal.state === "applied" && proposal.undo ? (
                    <div className="mt-2.5 flex items-center gap-2">
                      <button type="button" className="btn btn-quiet btn-sm" onClick={() => undo(proposal)}>
                        <RotateCcw className="h-3 w-3" />
                        Undo
                      </button>
                      <span className="mono text-[9.5px] uppercase tracking-[0.08em] text-faint">applied</span>
                    </div>
                  ) : (
                    <p className="mono mt-2 text-[9.5px] uppercase tracking-[0.08em] text-faint">
                      {proposal.state}
                      {proposal.decidedAt ? ` · ${new Date(proposal.decidedAt).toLocaleDateString()}` : ""}
                    </p>
                  )}
                </li>
              ))
            )}
          </ul>
        </section>

        <div className="space-y-4">
          <section className="panel p-5">
            <p className="eyebrow">Retrieval quality</p>
            {relevance && baseline ? (
              <>
                <div className="mt-3 grid grid-cols-2 gap-3">
                  <div className="rounded-lg border border-white/8 bg-white/[0.02] px-3 py-2">
                    <p className="mono text-[9.5px] uppercase tracking-[0.08em] text-faint">Hybrid nDCG@5</p>
                    <p className="mt-1 font-display text-[24px] leading-none text-ink">
                      {relevance.ndcgAt5.toFixed(3)}
                    </p>
                    <p className="mt-1 text-[10px] text-accent">
                      lexical {baseline.ndcgAt5.toFixed(3)} ·{" "}
                      {relevance.ndcgAt5 >= baseline.ndcgAt5 ? "improved" : "regressed"}
                    </p>
                  </div>
                  <div className="rounded-lg border border-white/8 bg-white/[0.02] px-3 py-2">
                    <p className="mono text-[9.5px] uppercase tracking-[0.08em] text-faint">Hybrid recall@5</p>
                    <p className="mt-1 font-display text-[24px] leading-none text-ink">
                      {relevance.recallAt5.toFixed(3)}
                    </p>
                    <p className="mt-1 text-[10px] text-accent">
                      lexical {baseline.recallAt5.toFixed(3)} · {judged.length} judged queries
                    </p>
                  </div>
                </div>
                <p className="mt-2 text-[10.5px] leading-[1.5] text-faint">
                  Measured on public/eval/judged-queries.json. Chunks: {index.chunks.length}; notes indexed:{" "}
                  {notes.length}.
                </p>
                {relevance.failures.length ? (
                  <details className="mt-2">
                    <summary className="cursor-pointer text-[11px] text-muted">
                      {relevance.failures.length} queries below nDCG 0.5
                    </summary>
                    <ul className="mt-1.5 space-y-1">
                      {relevance.failures.slice(0, 4).map((failure) => (
                        <li key={failure.query} className="text-[10.5px] leading-[1.5] text-faint">
                          “{failure.query}” → {failure.got.join(", ")}
                        </li>
                      ))}
                    </ul>
                  </details>
                ) : null}
              </>
            ) : (
              <p className="mt-2 text-[12px] text-faint">Judged set not loaded.</p>
            )}
          </section>

          <section className="panel p-5">
            <div className="flex items-center justify-between gap-2">
              <p className="eyebrow">Zero-result queries</p>
              <CircleAlert className="h-3.5 w-3.5 text-faint" />
            </div>
            {zeros.length ? (
              <ul className="mt-2 space-y-1.5">
                {zeros.slice(0, 6).map((entry) => (
                  <li key={entry.query} className="flex items-center justify-between gap-2 text-[11.5px] text-muted">
                    <span className="truncate text-left">“{entry.query}”</span>
                    <span className="mono text-[10px] text-faint">×{entry.count}</span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="mt-2 text-[11.5px] leading-[1.6] text-faint">
                Nothing missed yet. Every search writes to signal-desk.search.log.v1.
              </p>
            )}
            <p className="mt-3 border-t border-white/8 pt-2 text-[10px] leading-[1.5] text-faint">
              Gateway: {health.detail}
              {health.model ? ` · ${health.model}` : ""}
            </p>
          </section>
        </div>
      </div>

      <section className="panel p-5">
        <div className="flex items-center justify-between gap-3">
          <p className="eyebrow">Where the proposals come from</p>
          <Link2 className="h-4 w-4 text-faint" />
        </div>
        <div className="mt-2 grid gap-2 text-[11.5px] leading-[1.6] text-muted md:grid-cols-3">
          <p>
            <span className="text-ink">Local rules</span> — rare shared tokens, embedding similarity and inbox age. They
            run with no key and no network.
          </p>
          <p>
            <span className="text-ink">Model</span> — sent through the local gateway on 127.0.0.1:4319, capped at 8
            proposals and traced to .librarian/traces.jsonl.
          </p>
          <p>
            <span className="text-ink">Approval</span> — applying writes the notes array through the same vault
            persistence as every other edit. Rejection is remembered.
          </p>
        </div>
      </section>
    </div>
  );
}

function buildProposalsSafe(
  notes: Note[],
  goals: GoalSet,
  index: SearchIndex,
  dueCount: number,
  reviewActive: number,
) {
  return buildProposals(notes, goals, index, Date.now(), { dueCount, reviewActive });
}

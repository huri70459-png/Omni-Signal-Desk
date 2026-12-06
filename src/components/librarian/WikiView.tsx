import { useCallback, useEffect, useMemo, useState, type ReactNode } from "react";
import { ArrowUpRight, FileText, RefreshCw, ScrollText } from "lucide-react";
import { collapseDiff, diffCounts, diffLines } from "../../lib/diff";
import { loadGoals, type GoalSet } from "../../lib/goals";
import {
  compileWiki,
  pageKindLabel,
  readWiki,
  refreshWiki,
  saveWiki,
  stalePages,
  type WikiKind,
  type WikiPage,
} from "../../lib/wiki";
import type { Note } from "../../lib/types";

type Props = {
  notes: Note[];
  onOpenNote: (id: string) => void;
  onToast: (kind: "success" | "info" | "error", title: string, detail?: string) => void;
};

const KINDS: WikiKind[] = ["digest", "project", "entity", "decision"];

export function WikiView({ notes, onOpenNote, onToast }: Props) {
  const [goals, setGoals] = useState<GoalSet | null>(null);
  const [pages, setPages] = useState<WikiPage[] | null>(() => readWiki());
  const [selectedId, setSelectedId] = useState<string | null>(() => readWiki()?.[0]?.id ?? null);
  const [query, setQuery] = useState("");
  const [kind, setKind] = useState<WikiKind | "all">("all");
  const [showDiff, setShowDiff] = useState(false);

  useEffect(() => {
    const controller = new AbortController();
    loadGoals(controller.signal)
      .then((next) => setGoals(next))
      .catch(() => setGoals({ source: "/vault/goals.md", updated: "", owner: "", goals: [], nonGoals: [] }));
    return () => controller.abort();
  }, []);

  useEffect(() => {
    if (!goals || pages) return;
    const result = refreshWiki(null, notes, goals);
    setPages(result.pages);
    saveWiki(result.pages);
    setSelectedId(result.pages[0]?.id ?? null);
  }, [goals, notes, pages]);

  const stale = useMemo(() => (pages ? stalePages(pages, notes) : []), [pages, notes]);
  const staleIds = useMemo(() => new Set(stale.map((entry) => entry.page.id)), [stale]);

  const regenerate = useCallback(() => {
    if (!goals) return;
    const result = refreshWiki(pages, notes, goals);
    setPages(result.pages);
    saveWiki(result.pages);
    onToast(
      "success",
      result.regenerated.length ? `${result.regenerated.length} pages rebuilt` : "Wiki is current",
      `${result.kept} unchanged${result.removed.length ? `, ${result.removed.length} removed` : ""}.`,
    );
  }, [goals, notes, onToast, pages]);

  const filtered = (pages ?? []).filter((page) => {
    if (kind !== "all" && page.kind !== kind) return false;
    if (!query.trim()) return true;
    return `${page.title} ${page.summary}`.toLowerCase().includes(query.trim().toLowerCase());
  });
  const selected = (pages ?? []).find((page) => page.id === selectedId) ?? filtered[0] ?? null;

  const freshPage = useMemo(() => {
    if (!showDiff || !goals || !selected) return null;
    return compileWiki(notes, goals).find((page) => page.id === selected.id) ?? null;
  }, [showDiff, goals, notes, selected]);

  const diff = useMemo(() => {
    if (!freshPage || !selected) return [];
    return collapseDiff(diffLines(selected.markdown, freshPage.markdown), 2);
  }, [freshPage, selected]);
  const counts = useMemo(() => diffCounts(diffLines(selected?.markdown ?? "", freshPage?.markdown ?? "")), [selected, freshPage]);

  return (
    <div className="space-y-5 pb-16">
      <header className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <p className="eyebrow">Cortex · wiki</p>
          <h1 className="mt-1 font-display text-[30px] leading-none text-ink">Compiled pages, traceable to notes.</h1>
          <p className="mt-2 max-w-2xl text-[13px] leading-[1.7] text-muted">
            Digest, project, entity and decision pages are built from the vault. A page records the notes it came from
            and a hash of their text, so staleness is a fact, not a guess.
          </p>
        </div>
        <div className="flex items-center gap-2">
          <span className={`chip ${stale.length ? "text-warn" : "text-accent"}`}>
            {stale.length ? `${stale.length} stale` : "all current"}
          </span>
          <button type="button" className="btn btn-secondary btn-sm" onClick={regenerate} disabled={!goals}>
            <RefreshCw className="h-3.5 w-3.5" />
            Rebuild stale
          </button>
        </div>
      </header>

      <div className="grid gap-4 lg:grid-cols-[292px_1fr]">
        <aside className="panel h-fit p-3">
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter pages"
            aria-label="Filter wiki pages"
            className="field w-full text-[12px]"
          />
          <div className="mt-2 flex flex-wrap gap-1">
            {(["all", ...KINDS] as const).map((option) => (
              <button
                key={option}
                type="button"
                onClick={() => setKind(option)}
                aria-pressed={kind === option}
                className={`rounded border px-2 py-0.5 text-[10px] capitalize transition-colors ${
                  kind === option ? "border-accent/40 bg-accent/15 text-accent" : "border-white/10 text-muted hover:text-ink"
                }`}
              >
                {option}
              </button>
            ))}
          </div>

          <p className="mono mt-3 text-[9.5px] uppercase tracking-[0.1em] text-faint">
            {filtered.length} pages · {pages?.length ?? 0} compiled
          </p>
          <ul className="mt-1.5 max-h-[62vh] space-y-0.5 overflow-y-auto pr-1" aria-label="Wiki pages">
            {filtered.map((page) => (
              <li key={page.id}>
                <button
                  type="button"
                  onClick={() => {
                    setSelectedId(page.id);
                    setShowDiff(false);
                  }}
                  aria-current={selected?.id === page.id}
                  className={`flex w-full items-center gap-2 rounded-md px-2 py-1.5 text-left text-[12px] transition-colors ${
                    selected?.id === page.id ? "bg-white/[0.06] text-ink" : "text-muted hover:bg-white/[0.03] hover:text-ink"
                  }`}
                >
                  {page.kind === "digest" ? (
                    <ScrollText className="h-3.5 w-3.5 shrink-0 text-accent/80" />
                  ) : (
                    <FileText className="h-3.5 w-3.5 shrink-0 text-faint" />
                  )}
                  <span className="min-w-0 flex-1 truncate">{page.title}</span>
                  {staleIds.has(page.id) ? (
                    <span className="h-1.5 w-1.5 shrink-0 rounded-full bg-warn" aria-label="Stale" />
                  ) : null}
                </button>
              </li>
            ))}
            {filtered.length === 0 ? (
              <li className="px-2 py-4 text-[11.5px] text-faint">No page matches that filter.</li>
            ) : null}
          </ul>
        </aside>

        <section className="panel min-w-0 p-5">
          {selected ? (
            <>
              <div className="flex flex-wrap items-start justify-between gap-3 border-b border-white/8 pb-3">
                <div>
                  <p className="mono text-[9.5px] uppercase tracking-[0.12em] text-accent">
                    {pageKindLabel(selected.kind)}
                  </p>
                  <h2 className="mt-1 font-display text-[22px] leading-tight text-ink">{selected.title}</h2>
                  <p className="mt-1 text-[12px] text-muted">{selected.summary}</p>
                </div>
                <div className="text-right">
                  <p className="mono text-[9.5px] uppercase tracking-[0.08em] text-faint">Compiled</p>
                  <p className="text-[11.5px] text-ink">
                    {new Date(selected.generatedAt).toLocaleDateString()}{" "}
                    {new Date(selected.generatedAt).toLocaleTimeString([], { hour: "2-digit", minute: "2-digit" })}
                  </p>
                  {staleIds.has(selected.id) ? (
                    <button
                      type="button"
                      onClick={() => setShowDiff((value) => !value)}
                      className="mt-1 text-[11px] text-warn underline decoration-dotted"
                    >
                      {showDiff ? "Hide changes" : "Show what changed"}
                    </button>
                  ) : (
                    <p className="mono mt-1 text-[9.5px] uppercase tracking-[0.08em] text-accent">current</p>
                  )}
                </div>
              </div>

              <div className="mt-2 flex flex-wrap gap-1">
                {selected.sources.slice(0, 10).map((id) => (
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

              {showDiff && freshPage ? (
                <div className="mt-3 rounded-lg border border-white/8 bg-black/20">
                  <div className="flex items-center justify-between border-b border-white/8 px-3 py-1.5">
                    <span className="mono text-[9.5px] uppercase tracking-[0.08em] text-faint">
                      stored → current
                    </span>
                    <span className="mono text-[10px]">
                      <span className="text-accent">+{counts.added}</span>{" "}
                      <span className="text-danger">−{counts.removed}</span>
                    </span>
                  </div>
                  <div className="max-h-[280px] overflow-auto p-2 font-mono text-[10.5px] leading-[1.6]">
                    {diff.map((item, index) =>
                      "kind" in item && item.kind === "gap" ? (
                        <p key={index} className="px-1 text-faint">
                          ⋯ {item.count} unchanged lines
                        </p>
                      ) : (
                        <p
                          key={index}
                          className={`whitespace-pre-wrap px-1 ${
                            (item as { kind: string }).kind === "add"
                              ? "bg-accent/10 text-accent"
                              : (item as { kind: string }).kind === "remove"
                                ? "bg-danger/10 text-danger"
                                : "text-muted"
                          }`}
                        >
                          {(item as { text: string }).text || " "}
                        </p>
                      ),
                    )}
                  </div>
                </div>
              ) : null}

              <article className="mt-3">
                <MarkdownPreview markdown={selected.markdown} />
              </article>
            </>
          ) : (
            <p className="py-10 text-center text-[12px] text-faint">
              No pages yet. Rebuild once goals.md has loaded.
            </p>
          )}
        </section>
      </div>
    </div>
  );
}

function MarkdownPreview({ markdown }: { markdown: string }) {
  const frontmatter = markdown.match(/^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/);
  const bodyText = frontmatter ? markdown.slice(frontmatter[0].length) : markdown;
  const lines = bodyText.split("\n");
  const body: ReactNode[] = [];

  lines.forEach((line, index) => {
    if (line.startsWith("# ")) {
      body.push(
        <h1 key={index} className="mb-3 font-display text-[20px] leading-tight text-ink">
          {line.slice(2)}
        </h1>,
      );
      return;
    }
    if (line.startsWith("## ")) {
      body.push(
        <h2 key={index} className="mb-1.5 mt-5 font-display text-[15px] leading-tight text-ink">
          {line.slice(3)}
        </h2>,
      );
      return;
    }
    if (line.startsWith("### ")) {
      body.push(
        <h3 key={index} className="mb-1 mt-3 text-[12.5px] font-medium text-ink">
          {line.slice(4)}
        </h3>,
      );
      return;
    }
    if (/^\s*[-*]\s+/.test(line)) {
      body.push(
        <p key={index} className="flex gap-2 py-0.5 text-[12px] leading-[1.65] text-muted">
          <span className="mt-[7px] h-1 w-1 shrink-0 rounded-full bg-accent/70" />
          <span>{line.replace(/^\s*[-*]\s+/, "")}</span>
        </p>,
      );
      return;
    }
    if (!line.trim()) return;
    body.push(
      <p key={index} className="py-0.5 text-[12px] leading-[1.7] text-muted">
        {line}
      </p>,
    );
  });
  return <div>{body}</div>;
}

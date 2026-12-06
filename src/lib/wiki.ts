import { type GoalSet, matchesGoal } from "./goals";
import { deriveEntities } from "./memory";
import { updatedAt } from "./time";
import { noteFingerprint } from "./search";
import type { Note } from "./types";

/**
 * The wiki is compiled from notes, never hand-edited. Each page records the
 * note ids it was built from and a hash of their text, so a page can be
 * checked for staleness and regenerated without touching the rest.
 */

export type WikiKind = "digest" | "project" | "entity" | "decision";

export type WikiPage = {
  id: string;
  kind: WikiKind;
  title: string;
  summary: string;
  markdown: string;
  sources: string[];
  sourceVersions: Record<string, string>;
  sourceHash: string;
  generatedAt: number;
};

export type WikiRefresh = {
  pages: WikiPage[];
  regenerated: string[];
  kept: number;
  removed: string[];
};

export const WIKI_KEY = "signal-desk.wiki.v1";

export function pageHash(notes: Note[], ids: string[]): string {
  const byId = new Map(notes.map((note) => [note.id, note]));
  const text = [...new Set(ids)]
    .sort()
    .map((id) => {
      const note = byId.get(id);
      return note ? `${id}:${noteFingerprint(note)}` : `${id}:missing`;
    })
    .join("|");
  let hash = 0x811c9dc5;
  for (let i = 0; i < text.length; i += 1) {
    hash ^= text.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  return hash.toString(36);
}

function frontmatter(page: Omit<WikiPage, "markdown" | "sourceHash" | "sourceVersions">): string {
  return [
    "---",
    `title: ${page.title}`,
    `kind: ${page.kind}`,
    `generated_at: ${new Date(page.generatedAt).toISOString()}`,
    `sources: [${page.sources.join(", ")}]`,
    "model: deterministic",
    "---",
    "",
  ].join("\n");
}

function section(title: string, lines: string[]): string {
  if (lines.length === 0) return "";
  return `## ${title}\n\n${lines.join("\n")}\n\n`;
}

function noteLine(note: Note): string {
  const summary = note.summary.trim();
  return `- [[${note.title}]]${summary ? ` — ${summary}` : ""}`;
}

function page(
  id: string,
  kind: WikiKind,
  title: string,
  summary: string,
  notes: Note[],
  body: string,
  now: number,
): WikiPage {
  const sources = notes.map((note) => note.id);
  const sourceVersions: Record<string, string> = {};
  for (const note of notes) sourceVersions[note.id] = noteFingerprint(note);
  const base = { id, kind, title, summary, sources, sourceVersions, generatedAt: now };
  return {
    ...base,
    sourceHash: pageHash(notes, sources),
    markdown: `${frontmatter(base)}# ${title}\n\n${summary}\n\n${body}`.trimEnd(),
  };
}

export function compileWiki(notes: Note[], goals: GoalSet, now = Date.now()): WikiPage[] {
  const active = notes.filter((note) => !note.generated && !note.path.startsWith("archive/"));
  const byId = new Map(active.map((note) => [note.id, note]));
  const pages: WikiPage[] = [];

  /* Weekly digest */
  const week = active.filter((note) => now - updatedAt(note, now) <= 7 * 86_400_000);
  const inbox = active.filter((note) => note.inbox);
  const decisions = active.filter((note) => note.type === "decision");
  const links = active.reduce((sum, note) => sum + note.links.length, 0);
  const digestBody =
    section("This week", week.map(noteLine)) +
    section(
      "State of the vault",
      [
        `- Notes: ${active.length}`,
        `- Links: ${links}`,
        `- Inbox: ${inbox.length}`,
        `- Decisions: ${decisions.length}`,
      ],
    ) +
    section(
      "Goals",
      goals.goals.map((goal) => {
        const matched = active.filter((note) => matchesGoal(note, goal)).length;
        return `- **${goal.title}** — ${matched} linked notes, ${goal.keyResults.length} key results`;
      }),
    );
  pages.push(
    page(
      "wiki-digest",
      "digest",
      "Weekly digest",
      `${week.length} notes touched in the last seven days, ${inbox.length} still in the inbox.`,
      [...week, ...inbox].filter(
        (note, index, all) => all.findIndex((entry) => entry.id === note.id) === index,
      ),
      digestBody,
      now,
    ),
  );

  /* Project pages, one per goal project */
  const projects = new Map<string, Note[]>();
  for (const goal of goals.goals) {
    const project = goal.project || "workshop";
    const matched = active.filter(
      (note) =>
        active.length > 0 &&
        (matchesGoal(note, goal) || note.path.toLowerCase().includes(project.toLowerCase())),
    );
    projects.set(project, [...(projects.get(project) ?? []), ...matched]);
  }
  for (const [project, projectNotes] of projects) {
    const unique = projectNotes.filter(
      (note, index, all) => all.findIndex((entry) => entry.id === note.id) === index,
    );
    const projectGoals = goals.goals.filter(
      (goal) => (goal.project || "workshop") === project,
    );
    const body =
      section(
        "Objectives",
        projectGoals.map((goal) => {
          const krs = goal.keyResults.map((kr) => `  - ${kr}`).join("\n");
          return `### ${goal.title}\n\n${krs}`;
        }),
      ) +
      section("Notes", unique.slice(0, 14).map(noteLine)) +
      section(
        "Open decisions",
        unique
          .filter((note) => note.type === "decision" && note.links.length === 0)
          .map((note) => `- [[${note.title}]] needs a receipt link`),
      );
    pages.push(
      page(
        `wiki-project-${project.toLowerCase().replace(/[^a-z0-9]+/g, "-")}`,
        "project",
        `${project.replace(/(^|\s|-)([a-z])/g, (_, prefix, letter) => `${prefix}${letter.toUpperCase()}`)} project`,
        `${unique.length} notes, ${projectGoals.length} objectives.`,
        unique,
        body,
        now,
      ),
    );
  }

  /* Entity pages */
  for (const entity of deriveEntities(active).slice(0, 12)) {
    const entityNotes = entity.noteIds
      .map((id) => byId.get(id))
      .filter((note): note is Note => Boolean(note));
    const inbound = active.filter(
      (note) => !entity.noteIds.includes(note.id) && note.links.some((target) => entity.anchorIds.includes(target)),
    );
    const body =
      section("Notes", entityNotes.map(noteLine)) +
      section("Referenced by", inbound.map(noteLine)) +
      section(
        "Decisions",
        entityNotes.filter((note) => note.type === "decision").map(noteLine),
      );
    pages.push(
      page(
        `wiki-${entity.id.replace(/^entity-/, "entity-")}`,
        "entity",
        entity.name,
        entity.summary || `${entity.kindLabel} referenced by ${entity.mentionCount} notes.`,
        [...entityNotes, ...inbound],
        body,
        now,
      ),
    );
  }

  /* Decision records */
  for (const note of decisions.slice(0, 12)) {
    const receiptIds = [
      ...new Set([
        ...note.links,
        ...active.filter((other) => other.links.includes(note.id)).map((other) => other.id),
      ]),
    ].filter((id) => id !== note.id);
    const receipts = receiptIds
      .map((id) => byId.get(id))
      .filter((entry): entry is Note => entry !== undefined);
    const body =
      section("Context", [note.summary]) +
      section("Detail", note.body) +
      section("Receipts", receipts.map(noteLine)) +
      (receipts.length === 0
        ? `## Status\n\nNo receipt links yet — this decision cannot be traced.\n`
        : "");
    pages.push(
      page(
        `wiki-decision-${note.id}`,
        "decision",
        note.title,
        note.summary,
        [note, ...receipts],
        body,
        now,
      ),
    );
  }

  return pages;
}

export function refreshWiki(
  existing: WikiPage[] | null,
  notes: Note[],
  goals: GoalSet,
  now = Date.now(),
): WikiRefresh {
  const fresh = compileWiki(notes, goals, now);
  const prior = new Map((existing ?? []).map((page) => [page.id, page]));
  const regenerated: string[] = [];
  const pages = fresh.map((page) => {
    const old = prior.get(page.id);
    if (old && old.sourceHash === page.sourceHash) return old;
    regenerated.push(page.id);
    return page;
  });
  const liveIds = new Set(fresh.map((page) => page.id));
  return {
    pages,
    regenerated,
    kept: pages.length - regenerated.length,
    removed: (existing ?? []).filter((page) => !liveIds.has(page.id)).map((page) => page.id),
  };
}

export function readWiki(): WikiPage[] | null {
  try {
    const raw = window.localStorage.getItem(WIKI_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as WikiPage[];
    return Array.isArray(parsed) ? parsed : null;
  } catch {
    return null;
  }
}

export function saveWiki(pages: WikiPage[]) {
  try {
    window.localStorage.setItem(WIKI_KEY, JSON.stringify(pages));
  } catch {
    /* ignore quota errors */
  }
}

export type StalePage = { page: WikiPage; changed: string[] };

/** Sources whose fingerprint differs from the one the page was compiled with. */
export function stalePages(pages: WikiPage[], notes: Note[]): StalePage[] {
  const live = new Map(notes.map((note) => [note.id, noteFingerprint(note)]));
  const out: StalePage[] = [];
  for (const page of pages) {
    const changed = page.sources.filter((id) => {
      const current = live.get(id);
      const recorded = page.sourceVersions?.[id];
      return !current || current !== recorded;
    });
    if (changed.length > 0) out.push({ page, changed });
  }
  return out;
}

export function pageKindLabel(kind: WikiKind): string {
  return kind === "digest"
    ? "Digest"
    : kind === "project"
      ? "Project"
      : kind === "entity"
        ? "Entity"
        : "Decision";
}

/* ---------- wiki links ---------- */

/**
 * `[[Title]]` links resolve to a note id when a live note carries that title,
 * otherwise they keep a slug so the anchor still has a stable target. Generated
 * pages never resolve: they are derived output, not addresses.
 */
export type WikiLink = {
  title: string;
  label: string;
  slug: string;
  noteId: string | null;
  href: string;
};

export type WikiSegment = { text: string } | { link: WikiLink };

const WIKI_LINK = /\[\[([^\]|]+?)(?:\|([^\]]+))?\]\]/g;

export function wikiSlug(title: string): string {
  const slug = title
    .normalize("NFKD")
    .replace(/[\u0300-\u036f]/g, "")
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "");
  return slug || "note";
}

export function wikiLinkIndex(notes: Note[]): Map<string, string> {
  const index = new Map<string, string>();
  for (const note of notes) {
    if (note.generated) continue;
    const key = note.title.trim().toLowerCase();
    if (!index.has(key)) index.set(key, note.id);
  }
  return index;
}

export function resolveWikiLink(title: string, index: Map<string, string>): WikiLink {
  const target = title.trim();
  const noteId = index.get(target.toLowerCase()) ?? null;
  return {
    title: target,
    label: target,
    slug: wikiSlug(target),
    noteId,
    href: `#/note/${noteId ?? wikiSlug(target)}`,
  };
}

export function linkifyWiki(text: string, index: Map<string, string>): WikiSegment[] {
  const segments: WikiSegment[] = [];
  let last = 0;
  for (const match of text.matchAll(WIKI_LINK)) {
    const start = match.index ?? 0;
    if (start > last) segments.push({ text: text.slice(last, start) });
    const link = resolveWikiLink(match[1], index);
    const label = match[2]?.trim();
    segments.push({ link: label ? { ...link, label } : link });
    last = start + match[0].length;
  }
  if (last < text.length) segments.push({ text: text.slice(last) });
  return segments;
}

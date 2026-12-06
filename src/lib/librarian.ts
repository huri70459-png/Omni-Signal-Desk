import { suggestLinks } from "./brain";
import { type DriftReport, type GoalSet, computeDrift } from "./goals";
import { cosine, embed, type SearchIndex, searchIndexed } from "./search";
import { noteText } from "./brain";
import { parseRelative } from "./memory";
import type { Note } from "./types";

/**
 * The librarian may only propose. Every proposal lands in an action ledger and
 * nothing touches the vault until it is approved and applied here.
 */

export type ProposalKind = "link" | "merge" | "status" | "drift";
export type ProposalState = "proposed" | "approved" | "rejected" | "applied";
export type ProposalOrigin = "heuristic" | "model";

export type ProposalAction =
  | { type: "link"; a: string; b: string }
  | { type: "merge"; keep: string; fold: string }
  | { type: "supersede"; noteId: string; byId: string }
  | { type: "file"; noteId: string; path: string }
  | { type: "memo"; text: string };

export type Proposal = {
  id: string;
  kind: ProposalKind;
  title: string;
  rationale: string;
  confidence: number;
  sourceIds: string[];
  action: ProposalAction;
  origin: ProposalOrigin;
  createdAt: number;
  state: ProposalState;
  decidedAt?: number;
};

export type Ledger = Proposal[];

export const LEDGER_KEY = "signal-desk.ledger.v1";

const MAX_LEDGER = 200;

/* ---------- persistence ---------- */

export function readLedger(): Ledger {
  try {
    const raw = window.localStorage.getItem(LEDGER_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Ledger;
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry?.id === "string") : [];
  } catch {
    return [];
  }
}

export function writeLedger(ledger: Ledger) {
  try {
    window.localStorage.setItem(LEDGER_KEY, JSON.stringify(ledger.slice(0, MAX_LEDGER)));
  } catch {
    /* ignore quota */
  }
}

/**
 * Idempotent merge: proposals keep their decided state across reloads, and a
 * rejected proposal is never resurrected by a later regeneration.
 */
export function mergeLedger(existing: Ledger, fresh: Proposal[]): Ledger {
  const freshById = new Map(fresh.map((proposal) => [proposal.id, proposal]));
  const byId = new Map<string, Proposal>();

  for (const proposal of existing) {
    const update = freshById.get(proposal.id);
    if (update) {
      freshById.delete(proposal.id);
      byId.set(
        proposal.id,
        proposal.state === "proposed"
          ? { ...update, createdAt: proposal.createdAt, state: "proposed" }
          : proposal,
      );
      continue;
    }
    if (proposal.state === "proposed" && proposal.kind === "drift") continue;
    byId.set(proposal.id, proposal);
  }
  for (const proposal of freshById.values()) byId.set(proposal.id, proposal);

  return [...byId.values()]
    .sort((a, b) => b.createdAt - a.createdAt || a.id.localeCompare(b.id))
    .slice(0, MAX_LEDGER);
}

export function decide(ledger: Ledger, id: string, state: ProposalState, now = Date.now()): Ledger {
  return ledger.map((proposal) =>
    proposal.id === id ? { ...proposal, state, decidedAt: now } : proposal,
  );
}

/* ---------- heuristics ---------- */

function linkId(a: string, b: string): string {
  return `link:${[a, b].sort().join(":")}`;
}

function confidenceFrom(score: number, ceiling = 14): number {
  return Math.round(Math.min(0.95, 0.35 + score / ceiling) * 100) / 100;
}

export function proposeLinks(notes: Note[], now = Date.now()): Proposal[] {
  const byId = new Map(notes.map((note) => [note.id, note]));
  const out: Proposal[] = [];
  const candidates = notes
    .filter((note) => !note.path.startsWith("archive/"))
    .map((note) => {
      const inbound = notes.filter((other) => other.links.includes(note.id)).length;
      return { note, weight: (note.inbox ? 2 : 0) + (note.links.length + inbound === 0 ? 3 : 0) };
    })
    .filter((entry) => entry.weight > 0)
    .sort((a, b) => b.weight - a.weight)
    .slice(0, 12);

  for (const { note } of candidates) {
    for (const suggestion of suggestLinks(note, notes, 2)) {
      const target = byId.get(suggestion.note.id);
      if (!target) continue;
      if (note.links.includes(target.id) && target.links.includes(note.id)) continue;
      const id = linkId(note.id, target.id);
      if (out.some((proposal) => proposal.id === id)) continue;
      out.push({
        id,
        kind: "link",
        title: `Link “${note.title}” ↔ “${target.title}”`,
        rationale: `${suggestion.reason}. One is currently ${note.inbox ? "in the inbox" : "poorly connected"}.`,
        confidence: confidenceFrom(suggestion.score),
        sourceIds: [note.id, target.id],
        action: { type: "link", a: note.id, b: target.id },
        origin: "heuristic",
        createdAt: now,
        state: "proposed",
      });
    }
  }
  return out;
}

export function proposeMerges(notes: Note[], now = Date.now(), threshold = 0.62): Proposal[] {
  const active = notes.filter((note) => !note.path.startsWith("archive/"));
  const vectors = new Map(active.map((note) => [note.id, embed(noteText(note))]));
  const pairs: { a: Note; b: Note; score: number }[] = [];
  for (let i = 0; i < active.length; i += 1) {
    for (let j = i + 1; j < active.length; j += 1) {
      const a = active[i];
      const b = active[j];
      if (a.type !== b.type) continue;
      const score = cosine(vectors.get(a.id) as Float32Array, vectors.get(b.id) as Float32Array);
      if (score >= threshold) pairs.push({ a, b, score });
    }
  }
  return pairs
    .sort((x, y) => y.score - x.score)
    .slice(0, 6)
    .map(({ a, b, score }) => {
      const keep = a.path.length <= b.path.length ? a : b;
      const fold = keep.id === a.id ? b : a;
      return {
        id: `merge:${[a.id, b.id].sort().join(":")}`,
        kind: "merge" as const,
        title: `Near-duplicates: “${a.title}” and “${b.title}”`,
        rationale: `Embedding similarity ${(score * 100).toFixed(0)}% with the same note kind. Relating them keeps both memories recallable; nothing is deleted.`,
        confidence: Math.round(score * 100) / 100,
        sourceIds: [a.id, b.id],
        action: { type: "merge" as const, keep: keep.id, fold: fold.id },
        origin: "heuristic" as const,
        createdAt: now,
        state: "proposed" as const,
      };
    });
}

const TYPE_FOLDER: Record<Note["type"], string> = {
  router: "context",
  concept: "memory",
  client: "clients",
  product: "projects",
  content: "projects",
  decision: "decisions",
  skill: "skills",
  file: "memory",
};

export function proposeStatus(notes: Note[], now = Date.now()): Proposal[] {
  const out: Proposal[] = [];

  for (const note of notes) {
    if (!note.inbox) continue;
    const ageDays = (now - parseRelative(note.updated, now)) / 86_400_000;
    if (ageDays < 3) continue;
    const [best] = suggestLinks(note, notes, 1);
    const folder = best ? best.note.path.split("/")[0] : TYPE_FOLDER[note.type];
    const target = `${folder}/${slug(note.title)}.md`;
    if (note.path === target) continue;
    out.push({
      id: `file:${note.id}`,
      kind: "status",
      title: `File “${note.title}” into ${folder}/`,
      rationale: `Captured ${Math.round(ageDays)} days ago and still in the inbox${best ? `; its closest neighbour is “${best.note.title}”` : ""}.`,
      confidence: best ? 0.72 : 0.55,
      sourceIds: [note.id],
      action: { type: "file", noteId: note.id, path: target },
      origin: "heuristic",
      createdAt: now,
      state: "proposed",
    });
  }

  for (const note of notes) {
    if (note.type !== "decision") continue;
    if (note.path.startsWith("archive/")) continue;
    const inbound = notes.filter((other) => other.links.includes(note.id)).length;
    if (note.links.length + inbound > 0) continue;
    if (now - parseRelative(note.updated, now) < 30 * 86_400_000) continue;
    out.push({
      id: `status:${note.id}:unlinked-decision`,
      kind: "status",
      title: `Record a receipt for “${note.title}”`,
      rationale: `This decision is ${Math.round((now - parseRelative(note.updated, now)) / 86_400_000)} days old with no link in either direction, so the reasoning cannot be checked.`,
      confidence: 0.8,
      sourceIds: [note.id],
      action: {
        type: "memo",
        text: `Add one evidence link to “${note.title}” — the note that forced the decision.`,
      },
      origin: "heuristic",
      createdAt: now,
      state: "proposed",
    });
  }
  return out;
}

export function proposeDrift(report: DriftReport, now = Date.now()): Proposal | null {
  if (report.contributors.length === 0) return null;
  const top = report.contributors[0];
  return {
    id: `drift:${top.id}`,
    kind: "drift",
    title: `Alignment is ${report.score}/100 — ${top.label.toLowerCase()}`,
    rationale: `${top.detail} Suggested correction: ${top.suggestion}`,
    confidence: 0.7,
    sourceIds: top.noteIds,
    action: { type: "memo", text: top.suggestion },
    origin: "heuristic",
    createdAt: now,
    state: "proposed",
  };
}

export function buildProposals(
  notes: Note[],
  goals: GoalSet,
  index: SearchIndex,
  now = Date.now(),
): Proposal[] {
  const report = driftFrom(notes, goals, index, now);
  return [
    ...proposeLinks(notes, now),
    ...proposeMerges(notes, now),
    ...proposeStatus(notes, now),
    ...(proposeDrift(report, now) ? [proposeDrift(report, now) as Proposal] : []),
  ];
}

function driftFrom(notes: Note[], goals: GoalSet, index: SearchIndex, now: number): DriftReport {
  void index;
  const due = notes.filter((note) => {
    const age = (now - parseRelative(note.updated, now)) / 86_400_000;
    return !note.inbox && age > 21;
  }).length;
  return computeDrift(notes, goals, { dueCount: Math.round(due / 8), now });
}

/* ---------- applying ---------- */

export type ApplyResult = { notes: Note[]; changed: boolean; detail: string };

export function applyProposal(proposal: Proposal, notes: Note[]): ApplyResult {
  const action = proposal.action;
  if (action.type === "memo") {
    return { notes, changed: false, detail: "Recorded in the ledger." };
  }
  const byId = new Map(notes.map((note) => [note.id, note]));

  if (action.type === "link") {
    const a = byId.get(action.a);
    const b = byId.get(action.b);
    if (!a || !b) return { notes, changed: false, detail: "A note is missing from the vault." };
    const updated = notes.map((note) => {
      if (note.id === a.id) return { ...note, links: [...new Set([...note.links, b.id])] };
      if (note.id === b.id) return { ...note, links: [...new Set([...note.links, a.id])] };
      return note;
    });
    return { notes: updated, changed: true, detail: `Linked both ways.` };
  }

  if (action.type === "merge") {
    const keep = byId.get(action.keep);
    const fold = byId.get(action.fold);
    if (!keep || !fold) return { notes, changed: false, detail: "A note is missing from the vault." };
    const updated = notes.map((note) => {
      if (note.id === keep.id) return { ...note, links: [...new Set([...note.links, fold.id])] };
      if (note.id === fold.id) {
        return {
          ...note,
          links: [...new Set([...note.links, keep.id])],
          meta: { ...note.meta, mergedInto: keep.id },
        };
      }
      return note;
    });
    return { notes: updated, changed: true, detail: `Related to “${keep.title}”, nothing deleted.` };
  }

  if (action.type === "supersede") {
    const note = byId.get(action.noteId);
    const by = byId.get(action.byId);
    if (!note || !by) return { notes, changed: false, detail: "A note is missing from the vault." };
    const updated = notes.map((entry) =>
      entry.id === note.id
        ? {
            ...entry,
            path: entry.path.startsWith("archive/") ? entry.path : `archive/${entry.path.replace(/^.*\//, "")}`,
            inbox: false,
            meta: { ...entry.meta, supersededBy: by.id },
          }
        : entry,
    );
    return { notes: updated, changed: true, detail: `Archived as superseded by “${by.title}”.` };
  }

  if (action.type === "file") {
    const note = byId.get(action.noteId);
    if (!note) return { notes, changed: false, detail: "That note is no longer in the vault." };
    const target = action.path.startsWith("inbox/") ? action.path.slice(6) : action.path;
    const updated = notes.map((entry) =>
      entry.id === note.id ? { ...entry, path: target, inbox: false } : entry,
    );
    return { notes: updated, changed: true, detail: `Filed at ${target}.` };
  }

  return { notes, changed: false, detail: "Nothing to apply." };
}

/* ---------- gateway ---------- */

export type LibrarianHealth = {
  gateway: boolean;
  provider: "ollama" | "openai" | "none";
  model: string | null;
  detail: string;
};

export const OFFLINE_HEALTH: LibrarianHealth = {
  gateway: false,
  provider: "none",
  model: null,
  detail: "Gateway is not running. Start it with npm run librarian; proposals fall back to local rules.",
};

export async function librarianHealth(signal?: AbortSignal): Promise<LibrarianHealth> {
  try {
    const response = await fetch("/librarian/health", { signal, cache: "no-store" });
    if (!response.ok) return { ...OFFLINE_HEALTH, detail: `Gateway answered ${response.status}.` };
    const data = (await response.json()) as Partial<LibrarianHealth>;
    return {
      gateway: true,
      provider: data.provider ?? "none",
      model: data.model ?? null,
      detail:
        data.provider && data.provider !== "none"
          ? `Connected to ${data.provider} (${data.model}).`
          : "Gateway is running but no model is reachable. Proposals fall back to local rules.",
    };
  } catch {
    return OFFLINE_HEALTH;
  }
}

export type ModelProposalResult =
  | { ok: true; proposals: Proposal[]; traceId: string }
  | { ok: false; error: string };

export async function requestModelProposals(
  notes: Note[],
  goals: GoalSet,
  signal?: AbortSignal,
): Promise<ModelProposalResult> {
  const compact = notes.slice(0, 60).map((note) => ({
    id: note.id,
    title: note.title,
    type: note.type,
    path: note.path,
    summary: note.summary,
    links: note.links,
    inbox: Boolean(note.inbox),
  }));
  try {
    const response = await fetch("/librarian/propose", {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({
        notes: compact,
        goals: goals.goals.map((goal) => ({
          id: goal.id,
          title: goal.title,
          anchors: goal.anchors,
          keyResults: goal.keyResults,
        })),
      }),
      signal,
    });
    if (!response.ok) {
      const text = await response.text();
      return { ok: false, error: text.slice(0, 200) || `Gateway answered ${response.status}.` };
    }
    const data = (await response.json()) as {
      traceId?: string;
      proposals?: {
        kind?: string;
        title?: string;
        rationale?: string;
        confidence?: number;
        sourceIds?: string[];
      }[];
    };
    const known = new Set(notes.map((note) => note.id));
    const proposals: Proposal[] = [];
    for (const item of data.proposals ?? []) {
      const ids = (item.sourceIds ?? []).filter((id) => known.has(id));
      if (ids.length < 2 || !item.title) continue;
      proposals.push({
        id: `model:${ids.join(":")}:${(item.title ?? "").slice(0, 24)}`,
        kind: "link",
        title: item.title,
        rationale: item.rationale ?? "Proposed by the librarian model.",
        confidence: Math.max(0, Math.min(1, item.confidence ?? 0.6)),
        sourceIds: ids.slice(0, 3),
        action: { type: "link", a: ids[0], b: ids[1] },
        origin: "model",
        createdAt: Date.now(),
        state: "proposed",
      });
    }
    return { ok: true, proposals, traceId: data.traceId ?? "" };
  } catch (error) {
    return { ok: false, error: (error as Error).message };
  }
}

/* ---------- presentation ---------- */

export function proposalAge(proposal: Proposal, now = Date.now()): string {
  const minutes = Math.round((now - proposal.createdAt) / 60_000);
  if (minutes < 1) return "just now";
  if (minutes < 60) return `${minutes}m ago`;
  const hours = Math.round(minutes / 60);
  if (hours < 24) return `${hours}h ago`;
  return `${Math.round(hours / 24)}d ago`;
}

export function ledgerCounts(ledger: Ledger) {
  return {
    proposed: ledger.filter((item) => item.state === "proposed").length,
    applied: ledger.filter((item) => item.state === "applied").length,
    rejected: ledger.filter((item) => item.state === "rejected").length,
  };
}

export function searchFor(notes: Note[], index: SearchIndex, query: string) {
  return searchIndexed(index, notes, query, { limit: 5 });
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

import type { BrainFile, Note, NoteType, Suggestion } from "./types";
import { TYPE_LABEL } from "./types";
import { migrateNotes } from "./migrate";
import { baseUrl } from "./base";
import { readJson, removeKey, STORE_KEYS, writeJson, type StoreResult } from "./store";
import { buildSearchIndex, searchIndexed, type SearchIndex } from "./search";
import { noteText, tokenize } from "./text";

export { noteText, tokenize };

const STORAGE_KEY = STORE_KEYS.notes;

export function suggestLinks(
  note: Note,
  notes: Note[],
  limit = 3,
  index?: SearchIndex,
): Suggestion[] {
  const graph = index ?? buildSearchIndex(notes);
  const existing = new Set(note.links);
  const hits = searchIndexed(graph, notes, noteText(note), { limit: notes.length });
  const scored = hits
    .filter((hit) => hit.note.id !== note.id && !existing.has(hit.note.id))
    .map((hit) => {
      const candidate = hit.note;
      let score = Math.round(hit.score * 1000) / 10;
      if (candidate.type === note.type) score += 2;
      if (candidate.type === "router") score += 1;
      if (candidate.inbox) score -= 3;
      const shared = hit.matched.slice(0, 2);
      const reason =
        shared.length > 0
          ? `Shares “${shared.join("” · “")}”`
          : candidate.type === note.type
            ? `Same kind — ${TYPE_LABEL[candidate.type].toLowerCase()}`
            : `Adjacent in the vault`;
      return { note: candidate, score, reason };
    })
    .filter((s) => s.score > 2)
    .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title));

  return scored.slice(0, limit);
}

export function buildIndex(notes: Note[]) {
  const byId = new Map(notes.map((n) => [n.id, n]));
  const neighbours = new Map<string, Set<string>>();
  const backlinks = new Map<string, string[]>();
  const degree = new Map<string, number>();
  const seen = new Set<string>();

  for (const note of notes) {
    neighbours.set(note.id, neighbours.get(note.id) ?? new Set());
    backlinks.set(note.id, backlinks.get(note.id) ?? []);
    degree.set(note.id, degree.get(note.id) ?? 0);
  }

  for (const note of notes) {
    for (const target of note.links) {
      if (!byId.has(target) || target === note.id) continue;
      const key = [note.id, target].sort().join("::");
      if (!seen.has(key)) {
        seen.add(key);
        degree.set(note.id, (degree.get(note.id) ?? 0) + 1);
        degree.set(target, (degree.get(target) ?? 0) + 1);
      }
      neighbours.get(note.id)?.add(target);
      neighbours.get(target)?.add(note.id);
      if (!backlinks.get(target)?.includes(note.id)) {
        backlinks.get(target)?.push(note.id);
      }
    }
  }

  const links = seen.size;
  return { byId, neighbours, backlinks, degree, linkCount: links };
}

export function mergeNotes(seed: Note[], stored: Note[] | null): Note[] {
  if (!stored) return seed;
  const storedById = new Map(stored.map((n) => [n.id, n]));
  const merged = seed.map((note) => storedById.get(note.id) ?? note);
  const seedIds = new Set(seed.map((n) => n.id));
  for (const note of stored) {
    if (!seedIds.has(note.id)) merged.push(note);
  }
  return merged;
}

export function readStoredNotes(): Note[] | null {
  if (typeof window === "undefined") return null;
  const parsed = readJson<{ notes?: Note[] } | null>(STORAGE_KEY, null);
  return Array.isArray(parsed?.notes) ? migrateNotes(parsed.notes) : null;
}

export function writeStoredNotes(notes: Note[]): StoreResult {
  return writeJson(STORAGE_KEY, { notes, version: 1 });
}

export function clearStoredNotes() {
  removeKey(STORAGE_KEY);
}

export async function loadBrain(signal?: AbortSignal): Promise<BrainFile> {
  const started = Date.now();
  let response: Response;
  try {
    response = await fetch(baseUrl("/brain.json"), { signal, cache: "no-store" });
  } catch (error) {
    if ((error as Error).name === "AbortError") throw error;
    throw new Error("The vault could not be reached. Check that brain.json is available.");
  }
  if (!response.ok) {
    throw new Error(`The vault returned ${response.status}. The local index may be rebuilding.`);
  }
  let data: BrainFile;
  try {
    data = (await response.json()) as BrainFile;
  } catch {
    throw new Error("The vault index is not valid JSON. It may have been interrupted mid-write.");
  }
  if (!data?.notes || !Array.isArray(data.notes)) {
    throw new Error("The vault index is missing its notes list.");
  }
  const elapsed = Date.now() - started;
  if (elapsed < 300) {
    await new Promise((resolve) => setTimeout(resolve, 300 - elapsed));
  }
  return { ...data, notes: migrateNotes(data.notes) };
}

export function createCapturedNote(input: {
  title: string;
  body: string;
  type: NoteType;
}): Note {
  const now = new Date();
  const slug = input.title
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "")
    .slice(0, 48);
  const title = input.title.trim();
  const body = input.body
    .split(/\n\s*\n/)
    .map((p) => p.trim())
    .filter(Boolean);
  return {
    id: `capture-${now.getTime()}`,
    title,
    type: input.type,
    summary: input.body.trim().split(/\n/)[0]?.slice(0, 110) || "Captured from the desk.",
    path: `inbox/${now.toISOString().slice(0, 10)}-${slug || "capture"}.md`,
    updated: "Just now",
    updatedAt: now.getTime(),
    inbox: true,
    links: [],
    body,
    raw: `---\ntitle: ${title}\ntype: ${input.type}\n---\n\n# ${title}\n\n${body.join("\n\n")}\n`,
  };
}

export function typeCounts(notes: Note[]) {
  const counts = new Map<NoteType, number>();
  for (const note of notes) counts.set(note.type, (counts.get(note.type) ?? 0) + 1);
  return counts;
}

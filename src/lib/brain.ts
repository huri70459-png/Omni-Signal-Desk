import type { BrainFile, Note, NoteType, Suggestion } from "./types";
import { TYPE_LABEL } from "./types";

const STORAGE_KEY = "signal-desk.v1";

const STOPWORDS = new Set(
  `a an and are as at be been but by can could did do does for from has have he her him his how i if in into is it its just me more my no not of on or our out she so than that the their them then there these they this to too up us was we were what when where which who why will with would you your
  about after again also any because before being both each every few get got how's let like make many most much need needs now off once one ones only other over own same should some still such take than then thing things think this through time very want way well what's while without
  note notes see also will day days week weeks month today yesterday raw idea ideas`.split(/\s+/),
);

export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9\s-]/g, " ")
    .split(/\s+/)
    .filter((w) => w.length > 3 && !STOPWORDS.has(w));
}

export function noteText(note: Note): string {
  return [note.title, note.summary, ...note.body].join(" ");
}

export function suggestLinks(note: Note, notes: Note[], limit = 3): Suggestion[] {
  const words = tokenize(noteText(note));
  const weighted = new Map<string, number>();
  for (const w of words) weighted.set(w, (weighted.get(w) ?? 0) + 1);

  const candidateTokens = new Map<string, Set<string>>();
  const documentFrequency = new Map<string, number>();
  for (const candidate of notes) {
    if (candidate.id === note.id) continue;
    const tokens = new Set(tokenize(noteText(candidate)));
    candidateTokens.set(candidate.id, tokens);
    for (const token of tokens) {
      documentFrequency.set(token, (documentFrequency.get(token) ?? 0) + 1);
    }
  }

  const existing = new Set(note.links);
  const scored = notes
    .filter((candidate) => candidate.id !== note.id && !existing.has(candidate.id))
    .map((candidate) => {
      const candidateWords = candidateTokens.get(candidate.id) ?? new Set<string>();
      const shared: string[] = [];
      let score = 0;
      for (const [word, count] of weighted) {
        if (candidateWords.has(word)) {
          score += Math.min(count, 3);
          shared.push(word);
        }
      }
      const titleWords = new Set(tokenize(candidate.title));
      for (const w of tokenize(note.title)) {
        if (titleWords.has(w)) score += 4;
      }
      if (candidate.type === note.type) score += 2;
      if (candidate.inbox) score -= 3;
      if (candidate.type === "router") score += 1;
      const rarer = shared
        .sort((a, b) => (documentFrequency.get(a) ?? 0) - (documentFrequency.get(b) ?? 0))
        .slice(0, 2);
      const reason =
        rarer.length > 0
          ? `Shares “${rarer.join("” · “")}”`
          : candidate.type === note.type
            ? `Same kind — ${TYPE_LABEL[candidate.type].toLowerCase()}`
            : `Adjacent in the vault`;
      return { note: candidate, score, reason };
    })
    .filter((s) => s.score > 2)
    .sort((a, b) => b.score - a.score);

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
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed?.notes) ? (parsed.notes as Note[]) : null;
  } catch {
    return null;
  }
}

export function writeStoredNotes(notes: Note[]) {
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify({ notes, version: 1 }));
  } catch {
    // Storage can be full or blocked; the desk keeps working in memory.
  }
}

export function clearStoredNotes() {
  try {
    window.localStorage.removeItem(STORAGE_KEY);
  } catch {
    // ignore
  }
}

export async function loadBrain(signal?: AbortSignal): Promise<BrainFile> {
  const started = Date.now();
  let response: Response;
  try {
    response = await fetch("/brain.json", { signal, cache: "no-store" });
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
  if (elapsed < 550) {
    await new Promise((resolve) => setTimeout(resolve, 550 - elapsed));
  }
  return data;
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
  return {
    id: `capture-${now.getTime()}`,
    title: input.title.trim(),
    type: input.type,
    summary: input.body.trim().split(/\n/)[0]?.slice(0, 110) || "Captured from the desk.",
    path: `inbox/${now.toISOString().slice(0, 10)}-${slug || "capture"}.md`,
    updated: "Just now",
    inbox: true,
    links: [],
    body: input.body
      .split(/\n\s*\n/)
      .map((p) => p.trim())
      .filter(Boolean),
  };
}

export function typeCounts(notes: Note[]) {
  const counts = new Map<NoteType, number>();
  for (const note of notes) counts.set(note.type, (counts.get(note.type) ?? 0) + 1);
  return counts;
}

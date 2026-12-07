import { parseRelative, updatedAt } from "./time";
import { hashString } from "./text";
import type { Note } from "./types";

const ISO_STAMP = /^\d{4}-\d{2}-\d{2}(?:[T ]\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?)?(?:Z|[+-]\d{2}:?\d{2})?$/;

/**
 * Epoch ms for a frontmatter stamp. ISO 8601 is read as the exact instant it
 * names; anything else ("2d ago", "Yesterday, 09:12") is a relative label,
 * parsed once against `now` and thereafter stored as a number.
 */
const DATE_ONLY = /^\d{4}-\d{2}-\d{2}$/;

export function readStamp(value: string | number | undefined | null, now = Date.now()): number | null {
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  const text = String(value ?? "").trim();
  if (!text) return null;
  if (ISO_STAMP.test(text)) {
    const ms = Date.parse(DATE_ONLY.test(text) ? `${text}T00:00:00Z` : text);
    return Number.isNaN(ms) ? null : ms;
  }
  return parseRelative(text, now);
}

/** The stamp a note was saved with: frontmatter `updated`, else its label. */
export function noteStamp(note: Note, now = Date.now()): number | null {
  return readStamp(note.meta?.updated, now) ?? readStamp(note.updated, now);
}

/**
 * Give one note an epoch `updatedAt`, keeping its display label in step.
 * Idempotent: a note that already has a finite `updatedAt` comes back untouched
 * (same object), so migrating twice equals migrating once.
 */
export function migrateNote(note: Note, now = Date.now()): Note {
  if (typeof note.updatedAt === "number" && Number.isFinite(note.updatedAt)) return note;
  const stamp = noteStamp(note, now) ?? now;
  return { ...note, updatedAt: stamp };
}

/** Migrate a batch; unchanged notes are the same objects, so indexes still reuse chunks. */
export function migrateNotes(notes: Note[], now = Date.now()): Note[] {
  let changed = false;
  const migrated = notes.map((note) => {
    const next = migrateNote(note, now);
    if (next !== note) changed = true;
    return next;
  });
  return changed ? migrated : notes;
}

/** ISO 8601 in UTC — what frontmatter stores from now on. */
export function isoStamp(note: Note): string {
  return new Date(updatedAt(note)).toISOString();
}

function identityKey(note: Note): number {
  return hashString(note.raw ?? `${note.title}\n${note.summary}`);
}

/**
 * Ids for notes that kept their bytes but changed path: a rename in the vault
 * leaves the file content untouched, so a vanished id and an appeared id with
 * the same hash are the same note. One-to-one, in file order, so duplicate
 * bodies cannot map the same old id twice.
 */
export function remapIds(previous: Note[], next: Note[]): Map<string, string> {
  const before = new Set(previous.map((note) => note.id));
  const after = new Set(next.map((note) => note.id));
  const appeared = new Map<number, string[]>();
  for (const note of next) {
    if (before.has(note.id)) continue;
    const key = identityKey(note);
    const list = appeared.get(key);
    if (list) list.push(note.id);
    else appeared.set(key, [note.id]);
  }
  const map = new Map<string, string>();
  for (const note of previous) {
    if (after.has(note.id)) continue;
    const list = appeared.get(identityKey(note));
    const target = list?.shift();
    if (target) map.set(note.id, target);
  }
  return map;
}

/** Point a list of note ids through a remap, keeping order and unknown ids. */
export function remapList(ids: string[], map: Map<string, string>): string[] {
  if (map.size === 0) return ids;
  return ids.map((id) => map.get(id) ?? id);
}

/** Point a record keyed by note id through a remap; a collision keeps the first value. */
export function remapRecord<T>(record: Record<string, T>, map: Map<string, string>): Record<string, T> {
  if (map.size === 0) return record;
  const next: Record<string, T> = {};
  for (const [id, value] of Object.entries(record)) {
    const target = map.get(id) ?? id;
    if (!(target in next)) next[target] = value;
  }
  return next;
}

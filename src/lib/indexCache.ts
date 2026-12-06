import type { IndexedChunk, SearchIndex } from "./search";

/**
 * Persisted index cache. Fingerprints decide reuse, so a reload after editing
 * one note re-chunks and re-embeds only that note.
 */

export const INDEX_CACHE_KEY = "signal-desk.search.index.v1";

type StoredChunk = {
  id: string;
  noteId: string;
  heading: string;
  text: string;
  counts: [string, number][];
  length: number;
  vector: number[];
  fingerprint: string;
};

export type StoredIndex = {
  version: 1;
  builtAt: number;
  noteFingerprints: Record<string, string>;
  chunks: StoredChunk[];
};

export function serialiseIndex(index: SearchIndex): StoredIndex {
  return {
    version: 1,
    builtAt: index.builtAt,
    noteFingerprints: Object.fromEntries(index.noteFingerprints),
    chunks: index.chunks.map((chunk) => ({
      id: chunk.id,
      noteId: chunk.noteId,
      heading: chunk.heading,
      text: chunk.text,
      counts: [...chunk.termCounts.entries()],
      length: chunk.length,
      vector: [...chunk.vector],
      fingerprint: chunk.fingerprint,
    })),
  };
}

export function hydrateIndex(stored: StoredIndex | null): SearchIndex | null {
  if (!stored || stored.version !== 1 || !Array.isArray(stored.chunks)) return null;
  const chunks: IndexedChunk[] = stored.chunks.map((chunk) => ({
    id: chunk.id,
    noteId: chunk.noteId,
    heading: chunk.heading,
    text: chunk.text,
    termCounts: new Map(chunk.counts),
    length: chunk.length,
    vector: Float32Array.from(chunk.vector),
    fingerprint: chunk.fingerprint,
  }));
  const byNote = new Map<string, IndexedChunk[]>();
  const df = new Map<string, number>();
  for (const chunk of chunks) {
    byNote.set(chunk.noteId, [...(byNote.get(chunk.noteId) ?? []), chunk]);
    for (const term of chunk.termCounts.keys()) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const avgLength = chunks.length
    ? chunks.reduce((sum, chunk) => sum + chunk.length, 0) / chunks.length
    : 0;
  return {
    chunks,
    byNote,
    df,
    avgLength,
    noteFingerprints: new Map(Object.entries(stored.noteFingerprints ?? {})),
    builtAt: stored.builtAt,
    incremental: { reused: 0, rebuilt: 0 },
  };
}

export function readIndexCache(): SearchIndex | null {
  try {
    const raw = window.localStorage.getItem(INDEX_CACHE_KEY);
    return raw ? hydrateIndex(JSON.parse(raw) as StoredIndex) : null;
  } catch {
    return null;
  }
}

export function writeIndexCache(index: SearchIndex) {
  try {
    window.localStorage.setItem(INDEX_CACHE_KEY, JSON.stringify(serialiseIndex(index)));
  } catch {
    /* a full quota only costs a cold index next load */
  }
}

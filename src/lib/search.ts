import { noteText, tokenize } from "./brain";
import { parseRelative } from "./memory";
import type { Note, NoteType } from "./types";

/**
 * Local hybrid retrieval.
 *
 * Lexical scoring is BM25 over structural chunks; the vector side is a
 * deterministic hashed n-gram embedding (no network, no key). The two rank
 * lists are fused with reciprocal rank fusion, and business boosts (recency,
 * link popularity) are applied last so they can only reorder close calls.
 */

export const EMBED_DIM = 1024;
const RRF_K = 10;
const BM25_K1 = 1.2;
const BM25_B = 0.72;
const CHUNK_TARGET = 540;

export type IndexedChunk = {
  id: string;
  noteId: string;
  heading: string;
  text: string;
  termCounts: Map<string, number>;
  length: number;
  vector: Float32Array;
  fingerprint: string;
};

export type SearchIndex = {
  chunks: IndexedChunk[];
  byNote: Map<string, IndexedChunk[]>;
  df: Map<string, number>;
  avgLength: number;
  noteFingerprints: Map<string, string>;
  builtAt: number;
  incremental: { reused: number; rebuilt: number };
};

export type SearchHit = {
  note: Note;
  chunk: IndexedChunk;
  score: number;
  lexicalRank: number | null;
  vectorRank: number | null;
  matched: string[];
  reason: string;
};

export type SearchOptions = {
  limit?: number;
  types?: Set<NoteType>;
  includeInbox?: boolean;
  now?: number;
  weights?: Partial<RankingWeights>;
};

/** Ranking decisions live here so relevance can be swept and compared. */
export type RankingWeights = { lexical: number; vector: number; vectorFloor: number; rrfK: number };

export const DEFAULT_WEIGHTS: RankingWeights = {
  lexical: 1,
  vector: 1,
  vectorFloor: 0.24,
  rrfK: RRF_K,
};

export type JudgedQuery = { query: string; relevant: Record<string, number> };

/* ---------- fingerprints ---------- */

export function hashString(text: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

export function noteFingerprint(note: Note): string {
  const text = [
    note.id,
    note.title,
    note.type,
    note.summary,
    note.updated,
    note.links.join(","),
    ...note.body,
  ].join("\u0001");
  return `${hashString(text).toString(36)}-${text.length.toString(36)}`;
}

/* ---------- chunking ---------- */

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  return clean.length <= max ? clean : `${clean.slice(0, max - 1).trim()}…`;
}

type RawChunk = { heading: string; text: string };

/** Split by markdown headings, then pack paragraphs to roughly one screen. */
export function chunkNote(note: Note): RawChunk[] {
  const out: RawChunk[] = [];
  let heading = note.title;
  let buffer: string[] = [];

  const flush = () => {
    const text = buffer.join(" ").trim();
    if (text) out.push({ heading, text });
    buffer = [];
  };

  const pieces = [note.summary, ...note.body];
  for (const piece of pieces) {
    for (const line of piece.split(/\n/)) {
      const trimmed = line.trim();
      if (!trimmed) continue;
      const headingMatch = trimmed.match(/^(#{2,4})\s+(.*)$/);
      if (headingMatch) {
        flush();
        heading = `${note.title} · ${headingMatch[2].trim()}`;
        continue;
      }
      buffer.push(trimmed);
      if (buffer.join(" ").length >= CHUNK_TARGET) flush();
    }
  }
  flush();
  if (out.length === 0) out.push({ heading: note.title, text: note.summary || note.title });
  return out;
}

/* ---------- embeddings ---------- */

/** Deterministic hashed unigram + bigram embedding, L2 normalised. */
export function embed(text: string): Float32Array {
  const vector = new Float32Array(EMBED_DIM);
  const words = tokenize(text);
  const add = (token: string, weight: number) => {
    const h = hashString(token);
    const index = h % EMBED_DIM;
    const sign = (h >>> 31) === 0 ? 1 : -1;
    vector[index] += sign * weight;
  };
  for (let i = 0; i < words.length; i += 1) {
    add(words[i], 1);
    if (i + 1 < words.length) add(`${words[i]}_${words[i + 1]}`, 0.6);
  }
  let norm = 0;
  for (let i = 0; i < EMBED_DIM; i += 1) norm += vector[i] * vector[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < EMBED_DIM; i += 1) vector[i] /= norm;
  return vector;
}

export function cosine(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < EMBED_DIM; i += 1) dot += a[i] * b[i];
  return dot;
}

function countsOf(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokenize(text)) counts.set(token, (counts.get(token) ?? 0) + 1);
  return counts;
}

function buildChunk(note: Note, raw: RawChunk, position: number): IndexedChunk {
  const text = `${note.title} ${raw.heading} ${raw.text}`;
  const termCounts = countsOf(text);
  return {
    id: `${note.id}#${position}`,
    noteId: note.id,
    heading: raw.heading,
    text: raw.text,
    termCounts,
    length: [...termCounts.values()].reduce((sum, value) => sum + value, 0),
    vector: embed(text),
    fingerprint: `${noteFingerprint(note)}#${position}`,
  };
}

/* ---------- indexing ---------- */

/**
 * Build (or incrementally refresh) the index. Chunks are reused when a note's
 * fingerprint is unchanged, so re-indexing is idempotent and cheap.
 */
export function buildSearchIndex(notes: Note[], previous?: SearchIndex): SearchIndex {
  const reusable = new Map<string, IndexedChunk[]>();
  if (previous) {
    for (const [noteId, chunks] of previous.byNote) reusable.set(noteId, chunks);
  }

  const chunks: IndexedChunk[] = [];
  const byNote = new Map<string, IndexedChunk[]>();
  const noteFingerprints = new Map<string, string>();
  let reused = 0;
  let rebuilt = 0;

  for (const note of notes) {
    const fingerprint = noteFingerprint(note);
    noteFingerprints.set(note.id, fingerprint);
    const prior = reusable.get(note.id);
    if (prior && prior.every((chunk) => chunk.fingerprint.startsWith(fingerprint))) {
      byNote.set(note.id, prior);
      chunks.push(...prior);
      reused += 1;
    } else {
      const fresh = chunkNote(note).map((raw, index) => buildChunk(note, raw, index));
      byNote.set(note.id, fresh);
      chunks.push(...fresh);
      rebuilt += 1;
    }
  }

  const df = new Map<string, number>();
  for (const chunk of chunks) {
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
    noteFingerprints,
    builtAt: Date.now(),
    incremental: { reused, rebuilt },
  };
}

function idf(index: SearchIndex, term: string): number {
  const n = index.chunks.length;
  const df = index.df.get(term) ?? 0;
  return Math.log(1 + (n - df + 0.5) / (df + 0.5));
}

export function bm25(index: SearchIndex, chunk: IndexedChunk, terms: string[]): number {
  if (chunk.length === 0) return 0;
  let score = 0;
  for (const term of terms) {
    const tf = chunk.termCounts.get(term);
    if (!tf) continue;
    const norm = 1 - BM25_B + BM25_B * (chunk.length / (index.avgLength || 1));
    score += idf(index, term) * ((tf * (BM25_K1 + 1)) / (tf + BM25_K1 * norm));
  }
  return score;
}

/* ---------- search ---------- */

export function searchIndexed(
  index: SearchIndex,
  notes: Note[],
  query: string,
  options: SearchOptions = {},
): SearchHit[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [];
  const weights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const byId = new Map(notes.map((note) => [note.id, note]));
  const types = options.types;
  const includeInbox = options.includeInbox ?? true;
  const now = options.now ?? Date.now();
  const queryVector = embed(query);

  const perNote = new Map<
    string,
    { lexical: number; vector: number; chunk: IndexedChunk; matched: Set<string> }
  >();

  for (const chunk of index.chunks) {
    const note = byId.get(chunk.noteId);
    if (!note) continue;
    if (types && !types.has(note.type)) continue;
    if (!includeInbox && note.inbox) continue;
    const lexical = bm25(index, chunk, terms);
    const vector = cosine(queryVector, chunk.vector);
    if (lexical <= 0 && vector < weights.vectorFloor) continue;
    const current = perNote.get(chunk.noteId) ?? {
      lexical: 0,
      vector: 0,
      chunk,
      matched: new Set<string>(),
    };
    if (lexical > current.lexical) {
      current.lexical = lexical;
      current.chunk = chunk;
    }
    current.vector = Math.max(current.vector, vector);
    for (const term of terms) if (chunk.termCounts.has(term)) current.matched.add(term);
    perNote.set(chunk.noteId, current);
  }

  const entries = [...perNote.entries()];
  const lexicalRank = new Map<string, number>();
  [...entries]
    .filter(([, value]) => value.lexical > 0)
    .sort((a, b) => b[1].lexical - a[1].lexical)
    .forEach(([id], rank) => lexicalRank.set(id, rank + 1));
  const vectorRank = new Map<string, number>();
  [...entries]
    .sort((a, b) => b[1].vector - a[1].vector)
    .forEach(([id], rank) => vectorRank.set(id, rank + 1));

  const maxDegree = Math.max(
    1,
    ...notes.map((note) => note.links.length + notes.filter((other) => other.links.includes(note.id)).length),
  );

  const scored = entries.map(([id, value]) => {
    const note = byId.get(id) as Note;
    const fuse =
      weights.lexical / (weights.rrfK + (lexicalRank.get(id) ?? index.chunks.length + weights.rrfK)) +
      weights.vector / (weights.rrfK + (vectorRank.get(id) ?? index.chunks.length + weights.rrfK));
    return { id, value, fuse, note };
  });
  const maxFuse = Math.max(...scored.map((item) => item.fuse), 1e-9);

  const hits: SearchHit[] = scored
    .map(({ id, value, fuse, note }) => {
      const ageDays = Math.max(0, (now - parseRelative(note.updated, now)) / 86_400_000);
      const recency = Math.exp(-ageDays / 90);
      const inbound = notes.reduce((count, other) => count + (other.links.includes(id) ? 1 : 0), 0);
      const popularity = Math.log1p(note.links.length + inbound) / Math.log1p(maxDegree);
      const base = fuse / maxFuse;
      const score = base + 0.06 * recency + 0.04 * popularity;
      const matched = [...value.matched];
      const reason =
        matched.length > 0
          ? `Matches ${matched.slice(0, 3).map((term) => `“${term}”`).join(", ")}`
          : "Semantically close, no shared keyword";
      return {
        note,
        chunk: value.chunk,
        score: Math.round(score * 1000) / 1000,
        lexicalRank: lexicalRank.get(id) ?? null,
        vectorRank: vectorRank.get(id) ?? null,
        matched,
        reason,
      };
    })
    .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title))
    .slice(0, options.limit ?? 8);

  return hits;
}

/* ---------- query log ---------- */

export type QueryLogEntry = { query: string; at: number; hits: number };

const QUERY_LOG_KEY = "signal-desk.search.log.v1";

export function logQuery(query: string, hits: number, now = Date.now()): QueryLogEntry[] {
  const entry: QueryLogEntry = { query: query.trim(), at: now, hits };
  const log = [...readQueryLog(), entry].slice(-200);
  try {
    window.localStorage.setItem(QUERY_LOG_KEY, JSON.stringify(log));
  } catch {
    /* storage can be full or blocked; search keeps working */
  }
  return log;
}

export function readQueryLog(): QueryLogEntry[] {
  try {
    const raw = window.localStorage.getItem(QUERY_LOG_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as QueryLogEntry[];
    return Array.isArray(parsed) ? parsed.filter((entry) => typeof entry?.query === "string") : [];
  } catch {
    return [];
  }
}

export function zeroResultQueries(log: QueryLogEntry[] = readQueryLog()): { query: string; count: number }[] {
  const counts = new Map<string, number>();
  for (const entry of log) {
    if (entry.hits > 0) continue;
    const key = entry.query.trim().toLowerCase();
    if (!key) continue;
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
  return [...counts.entries()]
    .map(([query, count]) => ({ query, count }))
    .sort((a, b) => b.count - a.count);
}

/* ---------- relevance metrics ---------- */

export function ndcgAtK(ranked: string[], relevant: Record<string, number>, k: number): number {
  const dcg = ranked
    .slice(0, k)
    .reduce((sum, id, index) => sum + (2 ** (relevant[id] ?? 0) - 1) / Math.log2(index + 2), 0);
  const ideal = Object.values(relevant)
    .sort((a, b) => b - a)
    .slice(0, k)
    .reduce((sum, grade, index) => sum + (2 ** grade - 1) / Math.log2(index + 2), 0);
  return ideal === 0 ? 0 : dcg / ideal;
}

export function recallAtK(ranked: string[], relevant: Record<string, number>, k: number): number {
  const total = Object.values(relevant).filter((grade) => grade > 0).length;
  if (total === 0) return 0;
  const found = ranked.slice(0, k).filter((id) => (relevant[id] ?? 0) > 0).length;
  return found / total;
}

export type RelevanceReport = {
  queries: number;
  ndcgAt5: number;
  recallAt5: number;
  failures: { query: string; expected: string[]; got: string[] }[];
};

export function evaluateJudged(
  index: SearchIndex,
  notes: Note[],
  judged: JudgedQuery[],
  k = 5,
): RelevanceReport {
  let ndcg = 0;
  let recall = 0;
  const failures: RelevanceReport["failures"] = [];
  for (const item of judged) {
    const hits = searchIndexed(index, notes, item.query, { limit: k * 2 });
    const ranked = hits.map((hit) => hit.note.id);
    const score = ndcgAtK(ranked, item.relevant, k);
    ndcg += score;
    recall += recallAtK(ranked, item.relevant, k);
    if (score < 0.5) {
      failures.push({
        query: item.query,
        expected: Object.entries(item.relevant)
          .sort((a, b) => b[1] - a[1])
          .map(([id]) => id),
        got: ranked.slice(0, k),
      });
    }
  }
  return {
    queries: judged.length,
    ndcgAt5: judged.length ? ndcg / judged.length : 0,
    recallAt5: judged.length ? recall / judged.length : 0,
    failures,
  };
}

/** Lexical-only ranking, kept as the baseline relevance is measured against. */
export function lexicalOnly(
  index: SearchIndex,
  notes: Note[],
  query: string,
  limit = 5,
): string[] {
  const terms = [...new Set(tokenize(query))];
  const byId = new Map(notes.map((note) => [note.id, note]));
  const best = new Map<string, number>();
  for (const chunk of index.chunks) {
    if (!byId.has(chunk.noteId)) continue;
    const score = bm25(index, chunk, terms);
    if (score <= 0) continue;
    best.set(chunk.noteId, Math.max(best.get(chunk.noteId) ?? 0, score));
  }
  return [...best.entries()]
    .sort((a, b) => b[1] - a[1])
    .slice(0, limit)
    .map(([id]) => id);
}

export function excerptOf(hit: SearchHit, max = 220): string {
  const text = hit.chunk.text.replace(/\s+/g, " ").trim();
  const term = hit.matched[0];
  if (!term) return clip(text, max);
  const at = text.toLowerCase().indexOf(term);
  if (at < 0) return clip(text, max);
  const start = Math.max(0, at - 70);
  return `${start > 0 ? "…" : ""}${clip(text.slice(start), max)}`;
}

export function noteTextLength(note: Note): number {
  return noteText(note).length;
}

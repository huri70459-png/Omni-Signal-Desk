import { expandTerms, hashString, noteText, tokenize } from "./text";
import { ageDays } from "./time";
import { EMBED_DIM, hashedEmbed, hashedProvider, type AsyncEmbeddingProvider, type EmbeddingProvider } from "./embeddings";
import type { Note, NoteType } from "./types";
import { STORE_KEYS } from "./store";

/**
 * Local hybrid retrieval.
 *
 * Lexical scoring is BM25 over structural chunks; the vector side is a
 * deterministic hashed n-gram embedding (no network, no key). The two rank
 * lists are fused with reciprocal rank fusion, and business boosts (recency,
 * link popularity) are applied last so they can only reorder close calls.
 *
 * This is the only ranking path. `askBrain` and `suggestLinks` call
 * `searchIndexed` instead of carrying scoring loops of their own.
 */

export { EMBED_DIM };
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

/** Graph statistics computed once per build, so no hit re-scans the notes. */
export type IndexStats = {
  inbound: Map<string, number>;
  maxInbound: number;
  maxDegree: number;
};

export type SearchIndex = {
  chunks: IndexedChunk[];
  byNote: Map<string, IndexedChunk[]>;
  df: Map<string, number>;
  avgLength: number;
  noteFingerprints: Map<string, string>;
  stats: IndexStats;
  builtAt: number;
  incremental: { reused: number; rebuilt: number };
  /** Query embedder for the space the chunk vectors came from. */
  embedQuery?: (text: string) => Float32Array;
};

export type SearchHit = {
  note: Note;
  chunk: IndexedChunk;
  score: number;
  lexicalRank: number | null;
  vectorRank: number | null;
  matched: string[];
  weak: boolean;
  reason: string;
};

export function describeMatch(matched: string[]): { reason: string; weak: boolean } {
  if (matched.length === 0) return { reason: "Weak match — no shared terms", weak: true };
  return {
    reason: `Shared terms: ${matched.slice(0, 3).map((term) => `“${term}”`).join(", ")}`,
    weak: false,
  };
}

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
  vector: 0.9,
  vectorFloor: 0.24,
  rrfK: RRF_K,
};

export type JudgedQuery = {
  query: string;
  relevant: Record<string, number>;
  types?: NoteType[];
  includeInbox?: boolean;
};

/* ---------- fingerprints ---------- */

/**
 * Identity of the indexed text. Raw markdown is the source of truth: two notes
 * can render to the same body while differing in frontmatter or formatting, and
 * that difference must still reindex. Notes without raw (synthesised or seeded)
 * fall back to their rendered fields.
 */
export function noteFingerprint(note: Note): string {
  const source = note.raw ? note.raw : note.body.join("\n\n");
  const text = [
    source,
    String(note.updatedAt ?? note.updated),
    note.type,
    note.title,
    note.summary,
    note.links.join(","),
    JSON.stringify(note.meta ?? {}),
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
  return hashedEmbed(text, EMBED_DIM);
}

export function cosine(a: Float32Array, b: Float32Array): number {
  // Vectors from different embedding spaces share no axes: comparing the
  // overlapping prefix would score noise, so the pair simply has no similarity.
  if (a.length !== b.length) return 0;
  const length = a.length;
  let dot = 0;
  for (let i = 0; i < length; i += 1) dot += a[i] * b[i];
  return dot;
}

function countsOf(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokenize(text)) counts.set(token, (counts.get(token) ?? 0) + 1);
  return counts;
}

type ChunkDraft = { note: Note; raw: RawChunk; position: number; text: string };

function chunkDrafts(note: Note): ChunkDraft[] {
  return chunkNote(note).map((raw, position) => ({
    note,
    raw,
    position,
    text: `${note.title} ${raw.heading} ${raw.text}`,
  }));
}

function buildChunk(draft: ChunkDraft, vector: Float32Array, fingerprintPrefix: string): IndexedChunk {
  const { note, raw, position, text } = draft;
  const termCounts = countsOf(text);
  for (const token of tokenize(note.title)) termCounts.set(token, (termCounts.get(token) ?? 0) + 2);
  return {
    id: `${note.id}#${position}`,
    noteId: note.id,
    heading: raw.heading,
    text: raw.text,
    termCounts,
    length: [...termCounts.values()].reduce((sum, value) => sum + value, 0),
    vector,
    fingerprint: `${fingerprintPrefix}${noteFingerprint(note)}#${position}`,
  };
}

/* ---------- indexing ---------- */

/**
 * Build (or incrementally refresh) the index. Chunks are reused when a note's
 * fingerprint is unchanged, so re-indexing is idempotent and cheap.
 */
function assembleIndex(
  notes: Note[],
  chunks: IndexedChunk[],
  byNote: Map<string, IndexedChunk[]>,
  noteFingerprints: Map<string, string>,
  reused: number,
  rebuilt: number,
  embedQuery?: (text: string) => Float32Array,
): SearchIndex {
  const df = new Map<string, number>();
  for (const chunk of chunks) {
    for (const term of chunk.termCounts.keys()) df.set(term, (df.get(term) ?? 0) + 1);
  }
  const avgLength = chunks.length
    ? chunks.reduce((sum, chunk) => sum + chunk.length, 0) / chunks.length
    : 0;

  const inbound = new Map<string, number>();
  for (const note of notes) {
    for (const target of new Set(note.links)) inbound.set(target, (inbound.get(target) ?? 0) + 1);
  }
  const maxInbound = Math.max(1, ...inbound.values());
  const maxDegree = Math.max(
    1,
    ...notes.map((note) => new Set(note.links).size + (inbound.get(note.id) ?? 0)),
  );

  return {
    chunks,
    byNote,
    df,
    avgLength,
    noteFingerprints,
    stats: { inbound, maxInbound, maxDegree },
    builtAt: Date.now(),
    incremental: { reused, rebuilt },
    embedQuery,
  };
}

/**
 * Build (or incrementally refresh) the index. Chunks are reused when a note's
 * fingerprint is unchanged, so re-indexing is idempotent and cheap. A provider
 * other than the hashed default prefixes fingerprints with its id, so cached
 * vectors from a different embedding space are never reused.
 */
export function buildSearchIndex(
  notes: Note[],
  previous?: SearchIndex,
  provider: EmbeddingProvider = hashedProvider,
): SearchIndex {
  const prefix = provider.id === hashedProvider.id ? "" : `${provider.id}|`;
  const chunks: IndexedChunk[] = [];
  const byNote = new Map<string, IndexedChunk[]>();
  const noteFingerprints = new Map<string, string>();
  let reused = 0;
  let rebuilt = 0;

  for (const note of notes) {
    if (note.generated) continue;
    const fingerprint = `${prefix}${noteFingerprint(note)}`;
    noteFingerprints.set(note.id, fingerprint);
    const prior = previous?.byNote.get(note.id);
    if (prior && prior.every((chunk) => chunk.fingerprint.startsWith(fingerprint))) {
      byNote.set(note.id, prior);
      chunks.push(...prior);
      reused += 1;
    } else {
      const fresh = chunkDrafts(note).map((draft) => buildChunk(draft, provider.embed(draft.text), prefix));
      byNote.set(note.id, fresh);
      chunks.push(...fresh);
      rebuilt += 1;
    }
  }

  return assembleIndex(notes, chunks, byNote, noteFingerprints, reused, rebuilt, (text) => provider.embed(text));
}

/**
 * Build the index against an async provider (the gateway). Not used by the app
 * unless embeddings are switched on: it costs one round trip per chunk.
 */
export async function buildSearchIndexAsync(
  notes: Note[],
  provider: AsyncEmbeddingProvider,
  previous?: SearchIndex,
): Promise<SearchIndex> {
  const prefix = `${provider.id}|`;
  const chunks: IndexedChunk[] = [];
  const byNote = new Map<string, IndexedChunk[]>();
  const noteFingerprints = new Map<string, string>();
  let reused = 0;
  let rebuilt = 0;

  for (const note of notes) {
    if (note.generated) continue;
    const fingerprint = `${prefix}${noteFingerprint(note)}`;
    noteFingerprints.set(note.id, fingerprint);
    const prior = previous?.byNote.get(note.id);
    if (prior && prior.every((chunk) => chunk.fingerprint.startsWith(fingerprint))) {
      byNote.set(note.id, prior);
      chunks.push(...prior);
      reused += 1;
      continue;
    }
    const fresh: IndexedChunk[] = [];
    for (const draft of chunkDrafts(note)) {
      fresh.push(buildChunk(draft, await provider.embed(draft.text), prefix));
    }
    byNote.set(note.id, fresh);
    chunks.push(...fresh);
    rebuilt += 1;
  }

  return assembleIndex(notes, chunks, byNote, noteFingerprints, reused, rebuilt, provider.embedSync);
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
  const typed = [...new Set(tokenize(query))];
  if (typed.length === 0) return [];
  const expanded = expandTerms(typed, index.df);
  const terms = expanded.all;
  const weights = { ...DEFAULT_WEIGHTS, ...options.weights };
  const byId = new Map(notes.map((note) => [note.id, note]));
  const types = options.types;
  const includeInbox = options.includeInbox ?? true;
  const now = options.now ?? Date.now();
  const queryVector = index.embedQuery ? index.embedQuery(query) : embed(query);

  const perNote = new Map<
    string,
    { lexical: number; vector: number; chunk: IndexedChunk; matched: Set<string> }
  >();

  for (const chunk of index.chunks) {
    const note = byId.get(chunk.noteId);
    if (!note) continue;
    if (types && !types.has(note.type)) continue;
    if (!includeInbox && note.inbox) continue;
    const lexicalRaw = bm25(index, chunk, terms);
    const matchedInChunk = terms.reduce((n, term) => n + (chunk.termCounts.has(term) ? 1 : 0), 0);
    const coverage = terms.length ? matchedInChunk / terms.length : 0;
    const lexical = lexicalRaw * (0.55 + 0.45 * coverage);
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

  const { inbound, maxInbound } = index.stats;
  const logInboundMax = Math.log1p(maxInbound);

  const hits: SearchHit[] = entries
    .map(([id, value]) => {
      const note = byId.get(id) as Note;
      const fuse =
        weights.lexical / (weights.rrfK + (lexicalRank.get(id) ?? index.chunks.length + weights.rrfK)) +
        weights.vector / (weights.rrfK + (vectorRank.get(id) ?? index.chunks.length + weights.rrfK));
      const recency = Math.exp(-ageDays(note, now) / 90);
      const inboundLinks = inbound.get(id) ?? 0;
      const popularity = logInboundMax > 0 ? Math.log1p(inboundLinks) / logInboundMax : 0;
      const score = fuse * (1 + 0.06 * recency) * (1 + 0.04 * popularity);
      const matched = [...value.matched];
      const { reason, weak } = describeMatch(matched);
      return {
        note,
        chunk: value.chunk,
        score: Math.round(score * 1000) / 1000,
        lexicalRank: lexicalRank.get(id) ?? null,
        vectorRank: vectorRank.get(id) ?? null,
        matched,
        weak,
        reason,
      };
    })
    .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title))
    .slice(0, options.limit ?? 8);

  return hits;
}

/* ---------- query log ---------- */

export type QueryLogEntry = { query: string; at: number; hits: number };

const QUERY_LOG_KEY = STORE_KEYS.searchLog;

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

export type QueryScore = {
  query: string;
  ndcgAt5: number;
  recallAt5: number;
  recallAt10: number;
  expectedEmpty: boolean;
  ranked: string[];
};

export type RelevanceReport = {
  queries: number;
  ndcgAt5: number;
  recallAt5: number;
  recallAt10: number;
  perQuery: QueryScore[];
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
  let recallTen = 0;
  const perQuery: QueryScore[] = [];
  const failures: RelevanceReport["failures"] = [];
  for (const item of judged) {
    const hits = searchIndexed(index, notes, item.query, {
      limit: Math.max(k * 2, 10),
      types: item.types ? new Set(item.types) : undefined,
      includeInbox: item.includeInbox,
    });
    const ranked = hits
      .filter((hit) => !hit.weak)
      .map((hit) => hit.note.id);
    const expectedEmpty = Object.values(item.relevant).every((grade) => grade <= 0);
    const score = expectedEmpty ? (ranked.length === 0 ? 1 : 0) : ndcgAtK(ranked, item.relevant, k);
    const found5 = expectedEmpty
      ? ranked.length === 0
        ? 1
        : 0
      : recallAtK(ranked, item.relevant, k);
    const found10 = expectedEmpty
      ? found5
      : recallAtK(ranked, item.relevant, 10);
    ndcg += score;
    recall += found5;
    recallTen += found10;
    perQuery.push({
      query: item.query,
      ndcgAt5: score,
      recallAt5: found5,
      recallAt10: found10,
      expectedEmpty,
      ranked: ranked.slice(0, 10),
    });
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
    recallAt10: judged.length ? recallTen / judged.length : 0,
    perQuery,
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

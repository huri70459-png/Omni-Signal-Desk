/**
 * One tokenizer for the whole desk.
 *
 * The old tokenizer stripped everything outside `[a-z0-9\s-]` and dropped
 * words of four characters or fewer, so "RAG", "API", "AI", accents and
 * Devanagari were unsearchable. This one:
 *
 * - normalises with NFKD/NFC and removes only Latin diacritics, so "café"
 *   indexes as "cafe" while Devanagari matras survive;
 * - segments with `Intl.Segmenter`, falling back to a Unicode letter run;
 * - keeps two-letter terms and acronyms, drops stopwords in English and Hindi;
 * - applies a light suffix stem so "linking" and "links" meet "link";
 * - offers a trigram fallback so "retreival" still reaches "retrieval".
 */

const LATIN_DIACRITIC = /([A-Za-z])\p{M}+/gu;
const WORD_RUN = /[\p{L}\p{N}]+/gu;
const HAS_LETTER_OR_NUMBER = /[\p{L}\p{N}]/u;
const SINGLE_SCRIPT_CHAR = /^[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}]$/u;

const EN_STOPWORDS = `a an and are as at be been but by can could did do does for from has have he her him his how i if in into is it its just me more my no not of on or our out she so than that the their them then there these they this to too up us was we were what when where which who why will with would you your
about after again also any because before being both each every few get got let like make many most much need needs now off once one ones only other over own same should some still such take thing things think through time very want way well while without
note notes see also day days week weeks month today yesterday raw idea ideas`.split(/\s+/);

const HI_STOPWORDS = `का के की को में से पर और या है हैं था थी थे एक यह वह ये वो नहीं कि तो भी हम आप मैं अपने इस उस जो कुछ सब बहुत अब यहाँ वहाँ
कर करना किया करते हुआ हुई हुए लिए साथ बाद पहले तक ही जैसे वैसे द्वारा`.split(/\s+/);

export const STOPWORDS = new Set([...EN_STOPWORDS, ...HI_STOPWORDS]);

/** Terms shorter than this are dropped, except single CJK characters. */
export const MIN_TERM_LENGTH = 2;

/** Lowercase, compatibility-normalise, fold Latin accents, unify quotes and dashes. */
export function normalizeText(text: string): string {
  return String(text ?? "")
    .normalize("NFKD")
    .replace(LATIN_DIACRITIC, "$1")
    .normalize("NFC")
    .toLowerCase()
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/(\p{L})'(\p{L})/gu, "$1$2")
    .replace(/[\u2010-\u2015\u2212]/g, "-");
}

let segmenter: Intl.Segmenter | null | undefined;

function wordSegmenter(): Intl.Segmenter | null {
  if (segmenter !== undefined) return segmenter;
  try {
    segmenter = new Intl.Segmenter(undefined, { granularity: "word" });
  } catch {
    segmenter = null;
  }
  return segmenter;
}

function rawWords(text: string): string[] {
  const segment = wordSegmenter();
  if (segment) {
    const words: string[] = [];
    for (const part of segment.segment(text)) {
      if (part.isWordLike) words.push(part.segment);
    }
    return words;
  }
  return text.match(WORD_RUN) ?? [];
}

/**
 * A light, deterministic stem. It only touches English suffixes and leaves a
 * word alone when stripping would take it below two characters.
 */
export function stem(word: string): string {
  if (word.length <= 3) return word;
  let out = word;
  if (out.endsWith("ies") && out.length > 4) out = `${out.slice(0, -3)}y`;
  else if (out.endsWith("sses")) out = out.slice(0, -2);
  else if (out.endsWith("s") && !/(ss|us|is|ous)$/.test(out)) out = out.slice(0, -1);
  if (out.endsWith("ing") && out.length - 3 >= 4) out = out.slice(0, -3);
  else if (out.endsWith("ed") && out.length - 2 >= 4) out = out.slice(0, -2);
  if (out.endsWith("ly") && out.length > 5) out = out.slice(0, -2);
  return out.length >= MIN_TERM_LENGTH ? out : word;
}

function usable(word: string): boolean {
  if (!HAS_LETTER_OR_NUMBER.test(word)) return false;
  if (SINGLE_SCRIPT_CHAR.test(word)) return true;
  if ([...word].length < MIN_TERM_LENGTH) return false;
  return !STOPWORDS.has(word);
}

/** Tokens in index order, normalised, stopword-free and lightly stemmed. */
export function tokenize(text: string): string[] {
  const tokens: string[] = [];
  for (const word of rawWords(normalizeText(text))) {
    if (!usable(word)) continue;
    tokens.push(stem(word));
  }
  return tokens;
}

/** Token counts for the index, built in one pass. */
export function termCounts(text: string): Map<string, number> {
  const counts = new Map<string, number>();
  for (const token of tokenize(text)) counts.set(token, (counts.get(token) ?? 0) + 1);
  return counts;
}

/** FNV-1a over UTF-16 units: one hash for fingerprints and hashed embeddings. */
export function hashString(text: string, seed = 0x811c9dc5): number {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i += 1) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h >>> 0;
}

/** The searchable text of a note: title, summary, then body paragraphs. */
export function noteText(note: { title: string; summary: string; body: string[] }): string {
  return [note.title, note.summary, ...note.body].join(" ");
}

/* ---------- typo fallback ---------- */

/** Padded character trigrams: "rag" → {^ra, rag, ag$}. */
export function trigrams(word: string): Set<string> {
  const padded = `^${word}$`;
  const grams = new Set<string>();
  const chars = [...padded];
  for (let i = 0; i + 3 <= chars.length; i += 1) grams.add(chars.slice(i, i + 3).join(""));
  return grams;
}

/** Sørensen–Dice similarity over trigrams, 0…1. */
export function trigramScore(a: string, b: string): number {
  if (a === b) return 1;
  const left = trigrams(a);
  const right = trigrams(b);
  if (left.size === 0 || right.size === 0) return 0;
  let shared = 0;
  for (const gram of left) if (right.has(gram)) shared += 1;
  return (2 * shared) / (left.size + right.size);
}

/**
 * Vocabulary terms close enough to a term the index has never seen. Candidates
 * are limited by length so a query never scans the whole vocabulary twice.
 */
export function fuzzyMatches(
  term: string,
  vocabulary: Map<string, number>,
  options: { minScore?: number; limit?: number } = {},
): { term: string; score: number }[] {
  const minScore = options.minScore ?? 0.55;
  const limit = options.limit ?? 3;
  const length = [...term].length;
  const found: { term: string; score: number }[] = [];
  for (const candidate of vocabulary.keys()) {
    if (candidate === term) continue;
    if (Math.abs([...candidate].length - length) > 2) continue;
    const score = trigramScore(term, candidate);
    if (score >= minScore) found.push({ term: candidate, score });
  }
  return found.sort((a, b) => b.score - a.score || a.term.localeCompare(b.term)).slice(0, limit);
}

export type ExpandedTerms = {
  /** Query terms the index knows, in query order. */
  terms: string[];
  /** Every term to score, including typo corrections. */
  all: string[];
  /** term → the vocabulary terms it was corrected to. */
  corrections: Map<string, string[]>;
};

/**
 * Query terms plus typo corrections. A term the vocabulary already holds is
 * used as-is; an unknown term contributes its closest vocabulary neighbours,
 * so "retreival" scores "retrieval" without losing the original token.
 */
export function expandTerms(
  terms: string[],
  vocabulary: Map<string, number>,
  options: { minScore?: number; limit?: number } = {},
): ExpandedTerms {
  const kept: string[] = [];
  const corrections = new Map<string, string[]>();
  const all = new Set<string>();
  for (const term of terms) {
    all.add(term);
    if (vocabulary.has(term)) {
      kept.push(term);
      continue;
    }
    const matches = fuzzyMatches(term, vocabulary, options).map((match) => match.term);
    if (matches.length > 0) corrections.set(term, matches);
    for (const match of matches) all.add(match);
  }
  return { terms: kept, all: [...all], corrections };
}

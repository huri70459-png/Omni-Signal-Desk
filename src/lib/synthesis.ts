import { noteText, tokenize } from "./brain";
import type {
  AskResult,
  DueReview,
  Note,
  Passage,
  ReviewEntry,
  ReviewState,
  ReviewVerdict,
  Thread,
} from "./types";

export const DAY = 86_400_000;
export const REVIEW_INTERVALS = [1, 3, 7, 14, 30, 60];

function inRotation(note: Note): boolean {
  return !note.inbox && !note.path.startsWith("archive/");
}

const THREAD_KEY = "signal-desk.threads.v1";
const REVIEW_KEY = "signal-desk.review.v1";

/* ---------- time ---------- */

function clockOffset(text: string, now: number): number | null {
  const match = text.match(/(\d{1,2}):(\d{2})/);
  if (!match) return null;
  const stamp = new Date(now);
  stamp.setHours(Number(match[1]), Number(match[2]), 0, 0);
  return Math.max(0, Math.min(now, now - stamp.getTime()));
}

export function noteAgeMs(updated: string, now = Date.now()): number {
  const text = updated.trim().toLowerCase();
  if (/^(just now|today)/.test(text)) return clockOffset(text, now) ?? 0;
  if (/^yesterday/.test(text)) return DAY + (clockOffset(text, now) ?? 0);
  const match = text.match(/^(\d+)\s*(mo|m|h|d|w|y)/);
  if (!match) return DAY;
  const value = Number(match[1]);
  switch (match[2]) {
    case "h":
      return (value * 3_600_000);
    case "d":
      return value * DAY;
    case "w":
      return value * 7 * DAY;
    case "mo":
      return value * 30 * DAY;
    case "y":
      return value * 365 * DAY;
    default:
      return value * 60_000;
  }
}

export function ageLabel(updated: string): string {
  const text = updated.trim();
  if (/^(just now|today)/i.test(text)) return "today";
  if (/^yesterday/i.test(text)) return "yesterday";
  return `${text} old`;
}

function daysUntil(ms: number, now: number): number {
  return Math.ceil((ms - now) / DAY);
}

export function relativeDue(ms: number, now = Date.now()): string {
  const days = daysUntil(ms, now);
  if (days < 0) return `${Math.abs(days)}d overdue`;
  if (days === 0) return "due today";
  if (days === 1) return "due tomorrow";
  return `due in ${days}d`;
}

/* ---------- ask the brain ---------- */

const TITLE_WEIGHT = 6;
const SUMMARY_WEIGHT = 3;
const BODY_WEIGHT = 1.5;
const MIN_SCORE = 3;
const PASSAGE_LIMIT = 4;

function clip(text: string, max: number): string {
  const clean = text.replace(/\s+/g, " ").trim();
  if (clean.length <= max) return clean;
  const cut = clean.slice(0, max);
  const stop = cut.lastIndexOf(" ");
  return `${cut.slice(0, stop > max * 0.6 ? stop : max).trim()}…`;
}

function bestExcerpt(note: Note, terms: string[]): string {
  const chunks = [note.summary, ...note.body];
  let best = chunks[0] ?? "";
  let bestHits = -1;
  for (const chunk of chunks) {
    for (const sentence of chunk.split(/(?<=[.!?])\s+/)) {
      const line = sentence.trim();
      if (!line) continue;
      const lowered = line.toLowerCase();
      let hits = 0;
      for (const term of terms) if (lowered.includes(term)) hits += 1;
      if (hits > bestHits) {
        best = line;
        bestHits = hits;
      }
    }
  }
  return clip(best, 230);
}

export function askBrain(question: string, notes: Note[]): AskResult {
  const trimmed = question.trim();
  const terms = [...new Set(tokenize(trimmed))];
  if (terms.length === 0 || notes.length === 0) {
    return {
      question: trimmed,
      terms,
      missing: terms,
      passages: [],
      lead: "",
      topLinked: null,
    };
  }

  const scored = notes.map((note) => {
    const titleTokens = new Set(tokenize(note.title));
    const summaryTokens = new Set(tokenize(note.summary));
    const bodyTokens = new Set(tokenize(noteText(note)));
    const hits: string[] = [];
    let score = 0;
    for (const term of terms) {
      let termScore = 0;
      if (titleTokens.has(term)) termScore += TITLE_WEIGHT;
      if (summaryTokens.has(term)) termScore += SUMMARY_WEIGHT;
      if (bodyTokens.has(term) && !titleTokens.has(term) && !summaryTokens.has(term)) termScore += BODY_WEIGHT;
      if (termScore > 0) {
        score += termScore;
        hits.push(term);
      }
    }
    if (note.inbox) score *= 0.6;
    return { note, score, hits };
  });

  const ranked = scored.slice().sort((a, b) => b.score - a.score);
  const strongest = ranked[0];
  if (strongest && strongest.score > 0) {
    for (const candidate of scored) {
      if (candidate.note.id === strongest.note.id) continue;
      if (strongest.note.links.includes(candidate.note.id) || candidate.note.links.includes(strongest.note.id)) {
        candidate.score += 1.2;
      }
    }
  }

  const passages: Passage[] = scored
    .filter((candidate) => candidate.score >= MIN_SCORE)
    .sort((a, b) => b.score - a.score || a.note.title.localeCompare(b.note.title))
    .slice(0, PASSAGE_LIMIT)
    .map((candidate) => ({
      note: candidate.note,
      score: Math.round(candidate.score * 10) / 10,
      hits: candidate.hits,
      excerpt: bestExcerpt(candidate.note, terms),
    }));

  const missing = terms.filter(
    (term) =>
      !notes.some((note) => {
        const text = noteText(note).toLowerCase();
        return text.includes(term);
      }),
  );

  const topLinked =
    passages.length > 1
      ? passages[0].note.links.includes(passages[1].note.id) ||
        passages[1].note.links.includes(passages[0].note.id)
      : null;

  let lead = "";
  if (passages.length === 0) {
    lead = `Nothing in the vault answers “${clip(trimmed, 80)}” yet. Capture the question, then file it against the notes it touches.`;
  } else if (passages.length === 1) {
    lead = `One note carries this: “${passages[0].note.title}”. Nothing else in the vault touches it, so the answer is as thin as that note.`;
  } else {
    lead = `${passages.length} notes answer this. Start with “${passages[0].note.title}”, then “${passages[1].note.title}”.`;
    if (topLinked === true) {
      lead += " Those two are already linked, so the trail is intact.";
    } else if (topLinked === false) {
      lead += " Those two don’t link yet — a thread would hold them together.";
    }
  }

  return { question: trimmed, terms, missing, passages, lead, topLinked };
}

/* ---------- threads ---------- */

function safeParse<T>(key: string): T | null {
  try {
    const raw = window.localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : null;
  } catch {
    return null;
  }
}

function safeWrite(key: string, value: unknown) {
  try {
    window.localStorage.setItem(key, JSON.stringify(value));
  } catch {
    /* storage full or blocked: the desk keeps working in memory */
  }
}

export function readThreads(): Thread[] {
  const parsed = safeParse<Thread[]>(THREAD_KEY);
  if (!Array.isArray(parsed)) return [];
  return parsed
    .filter((thread) => thread && typeof thread.id === "string" && Array.isArray(thread.items))
    .map((thread) => ({
      id: thread.id,
      title: typeof thread.title === "string" ? thread.title : "Untitled thread",
      question: typeof thread.question === "string" ? thread.question : "",
      items: thread.items.filter((id) => typeof id === "string"),
      createdAt: typeof thread.createdAt === "number" ? thread.createdAt : Date.now(),
      updatedAt: typeof thread.updatedAt === "number" ? thread.updatedAt : Date.now(),
    }));
}

export function writeThreads(threads: Thread[]) {
  safeWrite(THREAD_KEY, threads);
}

export function createThread(title: string, question = "", items: string[] = []): Thread {
  const now = Date.now();
  return {
    id: `thread-${now.toString(36)}-${Math.random().toString(36).slice(2, 6)}`,
    title: title.trim() || "Untitled thread",
    question: question.trim(),
    items,
    createdAt: now,
    updatedAt: now,
  };
}

export function threadOutline(thread: Thread, notes: Note[]): string {
  const byId = new Map(notes.map((note) => [note.id, note]));
  const lines = [`# ${thread.title}`];
  if (thread.question) lines.push("", `> ${thread.question}`);
  thread.items.forEach((id, index) => {
    const note = byId.get(id);
    if (!note) return;
    lines.push("", `${index + 1}. ${note.title}`, `   ${note.summary}`);
    if (note.links.length > 0) {
      const linked = note.links
        .map((linkId) => byId.get(linkId))
        .filter((linked): linked is Note => Boolean(linked))
        .slice(0, 3)
        .map((linked) => linked.title);
      if (linked.length > 0) lines.push(`   Links: ${linked.join("; ")}`);
    }
    lines.push(`   Source: ${note.path}`);
  });
  return lines.join("\n");
}

/* ---------- review queue ---------- */

export function readReview(): ReviewState {
  const parsed = safeParse<ReviewState>(REVIEW_KEY);
  if (!parsed || typeof parsed !== "object" || Array.isArray(parsed)) return {};
  const clean: ReviewState = {};
  for (const [id, entry] of Object.entries(parsed)) {
    if (!entry || typeof entry !== "object") continue;
    const candidate = entry as ReviewEntry;
    if (typeof candidate.due !== "number" || typeof candidate.step !== "number") continue;
    clean[id] = {
      step: Math.max(0, Math.min(REVIEW_INTERVALS.length - 1, Math.round(candidate.step))),
      due: candidate.due,
      reviews: typeof candidate.reviews === "number" ? candidate.reviews : 0,
      ...(typeof candidate.lastReviewed === "number" ? { lastReviewed: candidate.lastReviewed } : {}),
    };
  }
  return clean;
}

export function writeReview(state: ReviewState) {
  safeWrite(REVIEW_KEY, state);
}

export function seedReview(notes: Note[], state: ReviewState, now = Date.now()): ReviewState {
  const next: ReviewState = { ...state };
  let changed = false;
  for (const note of notes) {
    if (!inRotation(note) || next[note.id]) continue;
    const touched = now - noteAgeMs(note.updated, now);
    next[note.id] = {
      step: 0,
      due: touched + REVIEW_INTERVALS[0] * DAY,
      reviews: 0,
    };
    changed = true;
  }
  return changed ? next : state;
}

export function dueReviews(state: ReviewState, notes: Note[], now = Date.now()): DueReview[] {
  const due: DueReview[] = [];
  for (const note of notes) {
    const entry = state[note.id];
    if (!entry || !inRotation(note)) continue;
    if (entry.due > now) continue;
    due.push({
      note,
      entry,
      overdueDays: Math.max(0, Math.floor((now - entry.due) / DAY)),
      ageDays: Math.floor(noteAgeMs(note.updated, now) / DAY),
    });
  }
  return due.sort((a, b) => a.entry.due - b.entry.due || b.note.links.length - a.note.links.length);
}

export function advanceReview(
  state: ReviewState,
  id: string,
  verdict: ReviewVerdict,
  now = Date.now(),
): ReviewState {
  const entry = state[id];
  if (!entry) return state;
  if (verdict === "snooze") {
    return { ...state, [id]: { ...entry, due: now + 7 * DAY } };
  }
  const nextStep = verdict === "true" ? Math.min(entry.step + 1, REVIEW_INTERVALS.length - 1) : 0;
  return {
    ...state,
    [id]: {
      step: nextStep,
      due: now + REVIEW_INTERVALS[nextStep] * DAY,
      reviews: entry.reviews + 1,
      lastReviewed: now,
    },
  };
}

export function reviewStats(state: ReviewState, notes: Note[], now = Date.now()) {
  const active = notes.filter(inRotation);
  const due = dueReviews(state, active, now);
  const upcoming = active
    .map((note) => state[note.id])
    .filter((entry): entry is ReviewEntry => Boolean(entry) && entry.due > now)
    .map((entry) => entry.due)
    .sort((a, b) => a - b);
  const startOfToday = new Date(now);
  startOfToday.setHours(0, 0, 0, 0);
  const reviewedToday = Object.values(state).filter(
    (entry) => entry.lastReviewed !== undefined && entry.lastReviewed >= startOfToday.getTime(),
  ).length;
  const inSevenDays = upcoming.filter((due_) => due_ <= now + 7 * DAY).length;
  return {
    due,
    dueCount: due.length,
    reviewedToday,
    nextDue: upcoming[0],
    upcomingWeek: inSevenDays,
    activeCount: active.length,
  };
}

export function reviewReason(entry: ReviewEntry, note: Note, now = Date.now()): string {
  if (entry.lastReviewed === undefined) {
    const age = Math.floor(noteAgeMs(note.updated, now) / DAY);
    if (age <= 1) return "Written today — first pass";
    return `Untouched for ${age} days`;
  }
  const since = Math.max(1, Math.floor((now - entry.lastReviewed) / DAY));
  return `Last reviewed ${since} ${since === 1 ? "day" : "days"} ago · held ${entry.reviews}×`;
}

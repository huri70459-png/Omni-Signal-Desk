export type NoteType =
  | "router"
  | "concept"
  | "client"
  | "product"
  | "content"
  | "decision"
  | "skill"
  | "file";

export type Note = {
  id: string;
  title: string;
  type: NoteType;
  summary: string;
  path: string;
  /** Relative label rendered from `updatedAt` at load time — display only. */
  updated: string;
  /** Epoch ms. The truth for every age, staleness and recency rule. */
  updatedAt: number;
  links: string[];
  body: string[];
  raw?: string;
  inbox?: boolean;
  ambiguous?: boolean;
  /** Compiler output such as a wiki page: never imported as a source note. */
  generated?: boolean;
  meta?: Record<string, string>;
};

export type VaultMeta = {
  name: string;
  path: string;
  owner: string;
  updated: string;
};

export type BrainFile = {
  vault: VaultMeta;
  notes: Note[];
};

export type Suggestion = {
  note: Note;
  score: number;
  reason: string;
};

export type Passage = {
  note: Note;
  excerpt: string;
  score: number;
  hits: string[];
};

export type AskResult = {
  question: string;
  terms: string[];
  missing: string[];
  passages: Passage[];
  lead: string;
  topLinked: boolean | null;
};

export type Thread = {
  id: string;
  title: string;
  question: string;
  items: string[];
  createdAt: number;
  updatedAt: number;
};

export type ReviewVerdict = "true" | "revise" | "snooze";

export type RecallTab = "ask" | "threads" | "review";

export type ReviewEntry = {
  step: number;
  due: number;
  reviews: number;
  lastReviewed?: number;
  seededAt?: number;
};

export type ReviewState = Record<string, ReviewEntry>;

export type DueReview = {
  note: Note;
  entry: ReviewEntry;
  overdueDays: number;
  ageDays: number;
};

export const NOTE_TYPES: { id: NoteType; label: string; color: string }[] = [
  { id: "router", label: "Router", color: "#7CE0C3" },
  { id: "concept", label: "Concepts", color: "#E4C06A" },
  { id: "client", label: "Clients", color: "#F0837A" },
  { id: "product", label: "Products", color: "#8FB4FF" },
  { id: "content", label: "Content", color: "#C7A0FF" },
  { id: "decision", label: "Decisions", color: "#9BE48A" },
  { id: "skill", label: "Skills", color: "#71D2E9" },
  { id: "file", label: "Files", color: "#9BA9A5" },
];

export const TYPE_COLOR = Object.fromEntries(
  NOTE_TYPES.map((t) => [t.id, t.color]),
) as Record<NoteType, string>;

export const TYPE_LABEL = Object.fromEntries(
  NOTE_TYPES.map((t) => [t.id, t.label.replace(/s$/, "")]),
) as Record<NoteType, string>;

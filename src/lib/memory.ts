import type { Note, NoteType } from "./types";
import { dayKey, dayLabel, updatedAt } from "./time";
import { STORE_KEYS } from "./store";

/* ---------- kinds ---------- */

export type MemoryKind =
  | "decision"
  | "relationship"
  | "project"
  | "idea"
  | "practice"
  | "artifact"
  | "reference"
  | "meta";

export const MEMORY_KINDS: { id: MemoryKind; label: string; color: string }[] = [
  { id: "decision", label: "Decision", color: "#9BE48A" },
  { id: "relationship", label: "Relationship", color: "#F0837A" },
  { id: "project", label: "Project", color: "#8FB4FF" },
  { id: "idea", label: "Idea", color: "#E4C06A" },
  { id: "practice", label: "Practice", color: "#71D2E9" },
  { id: "artifact", label: "Artifact", color: "#C7A0FF" },
  { id: "reference", label: "Reference", color: "#9BA9A5" },
  { id: "meta", label: "Meta", color: "#7CE0C3" },
];

export const MEMORY_KIND_BY_ID = Object.fromEntries(
  MEMORY_KINDS.map((kind) => [kind.id, kind]),
) as Record<MemoryKind, (typeof MEMORY_KINDS)[number]>;

const KIND_BY_TYPE: Record<NoteType, MemoryKind> = {
  router: "meta",
  concept: "idea",
  client: "relationship",
  product: "project",
  content: "artifact",
  decision: "decision",
  skill: "practice",
  file: "reference",
};

export function memoryKindOf(type: NoteType): MemoryKind {
  return KIND_BY_TYPE[type];
}

/* ---------- persisted per-memory state ---------- */

export type MemoryOverride = {
  pinned?: boolean;
  forgotten?: boolean;
  recalls?: number;
  lastRecalled?: number;
};

export type MemoryState = Record<string, MemoryOverride>;

const MEMORY_KEY = STORE_KEYS.memory;
const UI_KEY = "signal-desk.memory.ui.v1";

export function readMemoryState(): MemoryState {
  try {
    const raw = window.localStorage.getItem(MEMORY_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as MemoryState;
    return parsed && typeof parsed === "object" ? parsed : {};
  } catch {
    return {};
  }
}

export function writeMemoryState(state: MemoryState) {
  try {
    window.localStorage.setItem(MEMORY_KEY, JSON.stringify(state));
  } catch {
    /* storage can be full or blocked; the session keeps working in memory */
  }
}

/* ---------- memories ---------- */

export type MemoryRecord = {
  id: string;
  note: Note;
  kind: MemoryKind;
  kindLabel: string;
  color: string;
  strength: number;
  connections: number;
  entityIds: string[];
  pinned: boolean;
  forgotten: boolean;
  recalls: number;
  updatedAt: number;
};

export function strengthOf(note: Note, degree: number, now = Date.now()): number {
  const ageDays = Math.max(0, (now - updatedAt(note, now)) / 86_400_000);
  const recency = Math.max(0, 24 - ageDays * 1.5);
  return Math.max(4, Math.min(100, Math.round(30 + Math.min(degree, 8) * 4.5 + recency)));
}

export function strengthLabel(value: number): string {
  if (value >= 75) return "Vivid";
  if (value >= 55) return "Warm";
  if (value >= 35) return "Faint";
  return "Trace";
}

export function deriveMemories(
  notes: Note[],
  degree: Map<string, number>,
  entityIdsByNote: Map<string, string[]>,
  state: MemoryState,
): MemoryRecord[] {
  const now = Date.now();
  return notes.map((note) => {
    const override = state[note.id] ?? {};
    const kind = memoryKindOf(note.type);
    const kindMeta = MEMORY_KIND_BY_ID[kind];
    const links = degree.get(note.id) ?? 0;
    const pinned = Boolean(override.pinned);
    const recalls = override.recalls ?? 0;
    const base = strengthOf(note, links, now);
    const boosted = Math.max(4, Math.min(100, base + (pinned ? 10 : 0) + Math.min(recalls, 6) * 2));
    return {
      id: note.id,
      note,
      kind,
      kindLabel: kindMeta.label,
      color: kindMeta.color,
      strength: boosted,
      connections: links,
      entityIds: entityIdsByNote.get(note.id) ?? [],
      pinned,
      forgotten: Boolean(override.forgotten),
      recalls,
      updatedAt: updatedAt(note, now),
    };
  });
}

/* ---------- entities ---------- */

export type EntityKind = "company" | "product" | "concept" | "channel" | "practice" | "decision";

export const ENTITY_KINDS: { id: EntityKind; label: string; color: string }[] = [
  { id: "company", label: "Company", color: "#F0837A" },
  { id: "product", label: "Product", color: "#8FB4FF" },
  { id: "concept", label: "Concept", color: "#E4C06A" },
  { id: "channel", label: "Channel", color: "#C7A0FF" },
  { id: "practice", label: "Practice", color: "#71D2E9" },
  { id: "decision", label: "Decision", color: "#9BE48A" },
];

const ENTITY_KIND_BY_ID = Object.fromEntries(
  ENTITY_KINDS.map((kind) => [kind.id, kind]),
) as Record<EntityKind, (typeof ENTITY_KINDS)[number]>;

const ENTITY_KIND_BY_TYPE: Partial<Record<NoteType, EntityKind>> = {
  client: "company",
  product: "product",
  concept: "concept",
  content: "channel",
  skill: "practice",
  decision: "decision",
};

export type EntityRecord = {
  id: string;
  name: string;
  kind: EntityKind;
  kindLabel: string;
  color: string;
  summary: string;
  anchorIds: string[];
  noteIds: string[];
  mentionCount: number;
  linkCount: number;
};

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

function anchorName(note: Note): string | null {
  if (!ENTITY_KIND_BY_TYPE[note.type]) return null;
  const parts = note.title.split(/\s+[—–]\s+|\s+-\s+/);
  if (note.type === "decision") {
    const raw = (
      parts.length > 1 ? parts.slice(1).join(" — ") : note.title.replace(/^decision\s*[—:-]\s*/i, "")
    ).trim();
    return raw ? raw.charAt(0).toUpperCase() + raw.slice(1) : raw;
  }
  return parts[0].trim();
}

function tokens(value: string): string[] {
  return value.toLowerCase().split(/[^a-z0-9]+/).filter(Boolean);
}

function isPrefix(shorter: string[], longer: string[]): boolean {
  if (shorter.length === 0 || shorter.length > longer.length) return false;
  return shorter.every((token, index) => token === longer[index]);
}

/** Group notes that name the same subject ("Apex" and "Apex HVAC"). */
export function deriveEntities(notes: Note[]): EntityRecord[] {
  type Bucket = { names: string[]; notes: Note[]; kind: EntityKind };
  const buckets: Bucket[] = [];
  const byId = new Map(notes.map((note) => [note.id, note]));

  for (const note of notes) {
    const name = anchorName(note);
    const kind = ENTITY_KIND_BY_TYPE[note.type];
    if (!name || !kind) continue;
    const nameTokens = tokens(name);
    if (nameTokens.length === 0) continue;
    const existing = buckets.find((bucket) => {
      if (bucket.kind !== kind) return false;
      return bucket.names.some((candidate) => {
        const candidateTokens = tokens(candidate);
        return isPrefix(candidateTokens, nameTokens) || isPrefix(nameTokens, candidateTokens);
      });
    });
    if (existing) {
      existing.notes.push(note);
      existing.names.push(name);
    } else {
      buckets.push({ names: [name], notes: [note], kind });
    }
  }

  return buckets
    .map((bucket) => {
      const display = [...bucket.names].sort((a, b) => b.length - a.length)[0];
      const anchorIds = bucket.notes.map((note) => note.id);
      const anchors = new Set(anchorIds);
      const noteIds = new Set(anchorIds);
      for (const note of notes) {
        if (note.links.some((target) => anchors.has(target))) noteIds.add(note.id);
      }
      const links = new Set<string>();
      for (const id of noteIds) {
        const note = byId.get(id);
        if (!note) continue;
        for (const target of note.links) {
          if (target !== id && noteIds.has(target)) links.add([id, target].sort().join("::"));
        }
      }
      const canonical =
        bucket.notes.find((note) => note.title.trim() === display) ??
        [...bucket.notes].sort((a, b) => b.title.length - a.title.length)[0];
      const summary = canonical?.summary ?? "";
      const kindMeta = ENTITY_KIND_BY_ID[bucket.kind];
      return {
        id: `entity-${slug(display)}`,
        name: display,
        kind: bucket.kind,
        kindLabel: kindMeta.label,
        color: kindMeta.color,
        summary,
        anchorIds,
        noteIds: [...noteIds],
        mentionCount: noteIds.size,
        linkCount: links.size,
      };
    })
    .sort((a, b) => b.mentionCount - a.mentionCount || a.name.localeCompare(b.name));
}

export function entityIdsByNote(entities: EntityRecord[]): Map<string, string[]> {
  const map = new Map<string, string[]>();
  for (const entity of entities) {
    for (const noteId of entity.noteIds) {
      const list = map.get(noteId) ?? [];
      list.push(entity.id);
      map.set(noteId, list);
    }
  }
  return map;
}

/* ---------- timeline ---------- */

export type TimelineGroup = { key: string; label: string; items: MemoryRecord[] };

export function groupTimeline(memories: MemoryRecord[], now = Date.now()): TimelineGroup[] {
  const map = new Map<string, TimelineGroup>();
  for (const memory of [...memories].sort((a, b) => b.updatedAt - a.updatedAt)) {
    const key = dayKey(memory.updatedAt);
    const group = map.get(key) ?? { key, label: dayLabel(memory.updatedAt, now), items: [] };
    group.items.push(memory);
    map.set(key, group);
  }
  return [...map.values()];
}

/* ---------- files ---------- */

export type FileNode = {
  name: string;
  path: string;
  children: FileNode[];
  notes: Note[];
};

export function buildFileTree(notes: Note[]): FileNode {
  const root: FileNode = { name: "vault", path: "", children: [], notes: [] };
  for (const note of notes) {
    if (note.generated) continue;
    const parts = note.path.split("/").filter(Boolean);
    const fileName = parts.pop() ?? note.title;
    let node = root;
    let path = "";
    for (const part of parts) {
      path = path ? `${path}/${part}` : part;
      let child = node.children.find((entry) => entry.name === part);
      if (!child) {
        child = { name: part, path, children: [], notes: [] };
        node.children.push(child);
      }
      node = child;
    }
    node.notes.push({ ...note, path: [...parts, fileName].join("/") });
  }
  const sortNode = (node: FileNode) => {
    node.children.sort((a, b) => a.name.localeCompare(b.name));
    node.notes.sort((a, b) => a.title.localeCompare(b.title));
    node.children.forEach(sortNode);
  };
  sortNode(root);
  return root;
}

/* ---------- workspace preferences ---------- */

export type DockTab = "files" | "diff" | "details";
export type Density = "cozy" | "compact";
export type MemoryTab = "memories" | "entities" | "timeline" | "graph";

export type WorkspacePrefs = {
  leftOpen: boolean;
  rightOpen: boolean;
  leftWidth: number;
  rightWidth: number;
  density: Density;
  dock: DockTab;
};

export const DEFAULT_PREFS: WorkspacePrefs = {
  leftOpen: true,
  rightOpen: true,
  leftWidth: 252,
  rightWidth: 348,
  density: "cozy",
  dock: "files",
};

export function readPrefs(): WorkspacePrefs {
  try {
    const raw = window.localStorage.getItem(UI_KEY);
    if (!raw) return DEFAULT_PREFS;
    const parsed = JSON.parse(raw) as Partial<WorkspacePrefs>;
    return {
      leftOpen: parsed.leftOpen ?? DEFAULT_PREFS.leftOpen,
      rightOpen: parsed.rightOpen ?? DEFAULT_PREFS.rightOpen,
      leftWidth: clamp(parsed.leftWidth ?? DEFAULT_PREFS.leftWidth, 208, 360),
      rightWidth: clamp(parsed.rightWidth ?? DEFAULT_PREFS.rightWidth, 292, 460),
      density: parsed.density === "compact" ? "compact" : "cozy",
      dock: parsed.dock === "diff" || parsed.dock === "details" ? parsed.dock : "files",
    };
  } catch {
    return DEFAULT_PREFS;
  }
}

export function writePrefs(prefs: WorkspacePrefs) {
  try {
    window.localStorage.setItem(UI_KEY, JSON.stringify(prefs));
  } catch {
    /* ignore */
  }
}

export function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

/* ---------- search ---------- */

export function matchesMemory(memory: MemoryRecord, term: string): boolean {
  if (!term) return true;
  const haystack = `${memory.note.title} ${memory.note.summary} ${memory.note.body.join(" ")} ${memory.kindLabel}`;
  return haystack.toLowerCase().includes(term);
}

export function matchesEntity(entity: EntityRecord, term: string): boolean {
  if (!term) return true;
  return `${entity.name} ${entity.summary} ${entity.kindLabel}`.toLowerCase().includes(term);
}

export function countLabel(count: number, singular: string, plural = `${singular}s`): string {
  return `${count} ${count === 1 ? singular : plural}`;
}

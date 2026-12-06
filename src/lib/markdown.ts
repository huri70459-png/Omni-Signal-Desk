import { NOTE_TYPES, type Note, type NoteType } from "./types";

const MD_EXT = /\.(md|markdown)$/i;
const TYPE_VALUES = new Set<string>(NOTE_TYPES.map((type) => type.id));
const DAY = 86_400_000;

const FOLDER_TYPES: Record<string, NoteType> = {
  inbox: "concept",
  clients: "client",
  client: "client",
  products: "product",
  product: "product",
  decisions: "decision",
  decision: "decision",
  content: "content",
  skills: "skill",
  skill: "skill",
  files: "file",
  archive: "concept",
};

export type RawFile = { path: string; text: string; lastModified: number };

export type ParseIssue = { path: string; message: string };

export type ImportResult = {
  notes: Note[];
  issues: ParseIssue[];
  unresolved: { from: string; target: string }[];
  files: number;
};

export function isMarkdown(path: string): boolean {
  return MD_EXT.test(path);
}

export function slugify(value: string): string {
  return (
    value
      .toLowerCase()
      .replace(MD_EXT, "")
      .replace(/[^a-z0-9]+/g, "-")
      .replace(/^-|-$/g, "")
      .slice(0, 64) || "note"
  );
}

export function basename(path: string): string {
  return path.split("/").pop() ?? path;
}

export function formatUpdated(lastModified: number, now = Date.now()): string {
  const elapsed = Math.max(0, now - lastModified);
  if (elapsed < 3_600_000) return "Just now";
  if (elapsed < DAY) return `${Math.floor(elapsed / 3_600_000)}h ago`;
  const days = Math.floor(elapsed / DAY);
  if (days === 1) return "Yesterday";
  if (days < 14) return `${days}d ago`;
  if (days < 60) return `${Math.round(days / 7)}w ago`;
  return `${Math.round(days / 30)}mo ago`;
}

function splitFrontmatter(text: string): { data: Record<string, string>; body: string } {
  const match = text.match(/^\uFEFF?---\r?\n([\s\S]*?)\r?\n---\r?\n?/);
  if (!match) return { data: {}, body: text };
  const data: Record<string, string> = {};
  for (const line of match[1].split(/\r?\n/)) {
    if (/^\s*[-#]/.test(line)) continue;
    const index = line.indexOf(":");
    if (index <= 0) continue;
    const key = line.slice(0, index).trim().toLowerCase();
    const value = line
      .slice(index + 1)
      .trim()
      .replace(/^["']|["']$/g, "");
    if (key) data[key] = value;
  }
  return { data, body: text.slice(match[0].length) };
}

function inferType(path: string, frontmatter: Record<string, string>, fileTitle: string): NoteType {
  const declared = (frontmatter.type ?? "").toLowerCase();
  if (TYPE_VALUES.has(declared)) return declared as NoteType;
  const folder = path.includes("/") ? path.split("/")[0].toLowerCase() : "";
  if (FOLDER_TYPES[folder]) return FOLDER_TYPES[folder];
  if (fileTitle.toLowerCase() === "claude") return "router";
  return "concept";
}

function wikiTargets(text: string): string[] {
  const targets: string[] = [];
  for (const match of text.matchAll(/\[\[([^\]]+)\]\]/g)) {
    const raw = match[1].split("|")[0].split("#")[0].trim();
    if (raw) targets.push(raw);
  }
  return targets;
}

function plainText(paragraph: string): string {
  return paragraph
    .replace(/\[\[([^\]]+)\]\]/g, (_, inner: string) => inner.split("|").pop()!.split("#")[0].trim())
    .replace(/!\[[^\]]*\]\([^)]*\)/g, "")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/[*_`>]/g, "")
    .replace(/^\s*(?:[-*+]|\d+\.)\s+/gm, "")
    .replace(/\s+/g, " ")
    .trim();
}

export function parseMarkdown(path: string, text: string, lastModified: number, now = Date.now()): Note {
  const { data, body } = splitFrontmatter(text);
  const withoutLinksSection = body.split(/\r?\n##\s+Links\s*\r?\n/i)[0];
  const heading = withoutLinksSection.match(/^#\s+(.+)$/m)?.[1]?.trim() ?? "";
  const fileTitle = basename(path).replace(MD_EXT, "");
  const title = (data.title || heading || fileTitle).trim();
  const type = inferType(path, data, fileTitle);
  const inbox = data.inbox === "true" || path.toLowerCase().startsWith("inbox/");

  const paragraphs = withoutLinksSection
    .split(/\r?\n\s*\r?\n/)
    .map((block) => block.trim())
    .filter(Boolean)
    .map((block) => (block.startsWith("#") ? "" : plainText(block)))
    .filter(Boolean);

  const declaredSummary = data.summary ? plainText(data.summary) : "";
  const summary = (declaredSummary || paragraphs[0] || `Imported from ${path}.`).slice(0, 140);

  const meta: Record<string, string> = {};
  for (const [key, value] of Object.entries(data)) {
    if (["title", "type", "summary", "inbox"].includes(key) || !value) continue;
    meta[key] = value;
  }

  return {
    id: slugify(path),
    title,
    type,
    summary,
    path,
    updated: formatUpdated(lastModified, now),
    links: [],
    body: paragraphs,
    ...(inbox ? { inbox: true } : {}),
    ...(Object.keys(meta).length > 0 ? { meta } : {}),
  };
}

export function importMarkdownFiles(files: RawFile[], now = Date.now()): ImportResult {
  const issues: ParseIssue[] = [];
  const draft: { note: Note; targets: string[] }[] = [];
  const usedIds = new Set<string>();

  for (const file of files) {
    if (!isMarkdown(file.path)) {
      issues.push({ path: file.path, message: "Not a markdown file — skipped." });
      continue;
    }
    if (!file.text.trim()) {
      issues.push({ path: file.path, message: "Empty file — skipped." });
      continue;
    }
    try {
      const note = parseMarkdown(file.path, file.text, file.lastModified, now);
      let id = note.id;
      let suffix = 2;
      while (usedIds.has(id)) id = `${note.id}-${suffix++}`;
      usedIds.add(id);
      draft.push({ note: { ...note, id }, targets: wikiTargets(file.text) });
    } catch {
      issues.push({ path: file.path, message: "Could not read this file — skipped." });
    }
  }

  const lookup = new Map<string, string>();
  for (const { note } of draft) {
    lookup.set(note.title.toLowerCase(), note.id);
    lookup.set(basename(note.path).replace(MD_EXT, "").toLowerCase(), note.id);
  }

  const unresolved: { from: string; target: string }[] = [];
  for (const { note, targets } of draft) {
    const links: string[] = [];
    for (const target of targets) {
      const id = lookup.get(target.toLowerCase());
      if (!id) {
        unresolved.push({ from: note.path, target });
      } else if (id !== note.id && !links.includes(id)) {
        links.push(id);
      }
    }
    note.links = links;
  }

  return {
    notes: draft.map(({ note }) => note),
    issues,
    unresolved,
    files: draft.length,
  };
}

export function parseAgainstVault(
  path: string,
  text: string,
  lastModified: number,
  notes: Note[],
  now = Date.now(),
): Note {
  const note = parseMarkdown(path, text, lastModified, now);
  const lookup = new Map<string, string>();
  for (const candidate of notes) {
    lookup.set(candidate.title.toLowerCase(), candidate.id);
    lookup.set(basename(candidate.path).replace(MD_EXT, "").toLowerCase(), candidate.id);
  }
  const links: string[] = [];
  for (const target of wikiTargets(text)) {
    const id = lookup.get(target.toLowerCase());
    if (id && id !== note.id && !links.includes(id)) links.push(id);
  }
  return { ...note, links };
}

export function serialiseNote(note: Note, all: Note[]): string {  const byId = new Map(all.map((entry) => [entry.id, entry]));
  const frontmatter = ["---", `title: ${note.title.replace(/\s+/g, " ").trim()}`, `type: ${note.type}`];
  for (const [key, value] of Object.entries(note.meta ?? {})) {
    frontmatter.push(`${key}: ${value.replace(/\s+/g, " ").trim()}`);
  }
  if (note.summary) frontmatter.push(`summary: ${note.summary.replace(/\s+/g, " ").trim()}`);
  if (note.inbox) frontmatter.push("inbox: true");
  frontmatter.push("---", "", `# ${note.title}`, "");

  const paragraphs = note.body.length > 0 ? note.body : [];
  for (const paragraph of paragraphs) frontmatter.push(paragraph.trim(), "");

  if (note.links.length > 0) {
    frontmatter.push("## Links", "");
    for (const id of note.links) {
      const target = byId.get(id);
      if (target) frontmatter.push(`- [[${target.title}]]`);
    }
    frontmatter.push("");
  }

  return `${frontmatter.join("\n").replace(/\n+$/, "")}\n`;
}

import type { Note } from "../types";

const TOPICS = [
  "client",
  "decision",
  "project",
  "entity",
  "retrieval",
  "pricing",
  "roadmap",
  "review",
  "launch",
  "hiring",
  "infra",
  "design",
  "budget",
  "research",
  "pipeline",
  "security",
  "onboarding",
  "migration",
  "analytics",
  "quality",
];

const VERBS = [
  "reviewed",
  "tightened",
  "expanded",
  "documented",
  "tested",
  "deferred",
  "shipped",
  "measured",
  "retired",
  "rewrote",
];

const TYPES: Note["type"][] = ["client", "decision", "product", "content", "skill"];

function rng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state * 1664525 + 1013904223) >>> 0;
    return state / 0x100000000;
  };
}

function slug(text: string): string {
  return text
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
}

/**
 * Deterministic stress corpus: `count` connected notes with realistic bodies.
 * Same seed gives the same titles and links, so perf numbers are comparable run to run.
 */
export function stressNotes(count = 2000, seed = 42): Note[] {
  const random = rng(seed);
  const pick = <T,>(items: T[]): T => items[Math.floor(random() * items.length)] as T;
  const notes: Note[] = [];

  for (let index = 0; index < count; index += 1) {
    const type = TYPES[index % TYPES.length] as Note["type"];
    const a = pick(TOPICS);
    const b = pick(TOPICS);
    const verb = pick(VERBS);
    const title = `${a[0]?.toUpperCase()}${a.slice(1)} ${b} ${index + 1}`;
    const body: string[] = [];
    for (let paragraph = 0; paragraph < 3; paragraph += 1) {
      const words: string[] = [];
      for (let word = 0; word < 60; word += 1) words.push(pick(TOPICS));
      body.push(`We ${verb} the ${words.slice(0, 12).join(" ")} work and the ${body.length} pass held.`);
    }
    const links: string[] = [];
    const linkCount = index === 0 ? 0 : 2 + (index % 3);
    for (let link = 0; link < linkCount; link += 1) {
      const target = Math.floor(random() * index);
      const id = `stress-${target + 1}`;
      if (id !== `stress-${index + 1}` && !links.includes(id)) links.push(id);
    }
    notes.push({
      id: `stress-${index + 1}`,
      title,
      type,
      summary: `${verb} ${a} ${b} — pass ${index + 1}.`,
      body,
      path: `${type}s/${slug(title)}.md`,
      links,
      inbox: index % 17 === 0,
      updated: `2026-${String(1 + (index % 12)).padStart(2, "0")}-${String(1 + (index % 28)).padStart(2, "0")}, 09:00`,
      updatedAt: Date.UTC(2026, index % 12, 1 + (index % 28), 9),
    });
  }

  return notes;
}

export const STRESS_QUERIES = [
  "pricing decision on the launch",
  "retrieval quality review",
  "client onboarding migration",
  "security infra hardening",
  "roadmap for analytics",
  "hiring budget",
  "design pipeline",
  "project review with the entity team",
  "RAG API",
  "what did we defer",
];

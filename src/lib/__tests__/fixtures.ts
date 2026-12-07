import { parseRelative } from "../time";
import type { Note, NoteType } from "../types";

type NoteInput = Partial<Note> & { id: string; title: string };

const FIXTURE_NOW = Date.parse("2026-12-06T12:00:00Z");

export function note(input: NoteInput): Note {
  const { id, title, ...rest } = input;
  const updated = rest.updated ?? "Today, 09:00";
  return {
    id,
    title,
    type: "concept" as NoteType,
    summary: "",
    path: `${id}.md`,
    updated,
    updatedAt: rest.updatedAt ?? parseRelative(updated, FIXTURE_NOW),
    links: [],
    body: [],
    raw: "",
    inbox: false,
    ...rest,
  };
}

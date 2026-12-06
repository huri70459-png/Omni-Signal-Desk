import type { Note, NoteType } from "../types";

type NoteInput = Partial<Note> & { id: string; title: string };

export function note(input: NoteInput): Note {
  const { id, title, ...rest } = input;
  return {
    id,
    title,
    type: "concept" as NoteType,
    summary: "",
    path: `${id}.md`,
    updated: "Today, 09:00",
    links: [],
    body: [],
    inbox: false,
    ...rest,
  };
}

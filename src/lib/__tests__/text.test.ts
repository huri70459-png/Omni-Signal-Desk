import { describe, expect, it } from "vitest";
import { note } from "./fixtures";
import { buildSearchIndex, searchIndexed } from "../search";
import {
  STOPWORDS,
  expandTerms,
  normalizeText,
  stem,
  tokenize,
  trigramScore,
} from "../text";

describe("tokenize", () => {
  const cases: { text: string; want: string[] }[] = [
    { text: "RAG", want: ["rag"] },
    { text: "API", want: ["api"] },
    { text: "AI", want: ["ai"] },
    { text: "café", want: ["cafe"] },
    { text: "naïve résumé", want: ["naive", "resume"] },
    { text: "कृत्रिम बुद्धिमत्ता", want: ["कृत्रिम", "बुद्धिमत्ता"] },
    { text: "कृत्रिम बुद्धिमत्ता से नोट", want: ["कृत्रिम", "बुद्धिमत्ता", "नोट"] },
    { text: "the second brain", want: ["second", "brain"] },
    { text: "SECOND BRAIN", want: ["second", "brain"] },
    { text: "second-brain", want: ["second", "brain"] },
    { text: "Second — brain", want: ["second", "brain"] },
    { text: "curly’s apostrophe", want: ["curly", "apostrophe"] },
    { text: "RAG, API and AI.", want: ["rag", "api", "ai"] },
    { text: "queries", want: ["query"] },
    { text: "linking linked links", want: ["link", "link", "link"] },
    { text: "process analysis", want: ["process", "analysis"] },
    { text: "2024-12-06", want: ["2024", "12", "06"] },
    { text: "x markdown", want: ["markdown"] },
    { text: "wire & plug", want: ["wire", "plug"] },
    { text: "The APEX client, with scope!", want: ["apex", "client", "scope"] },
    { text: "note-taking", want: ["taking"] },
  ];

  for (const { text, want } of cases) {
    it(`tokenizes ${JSON.stringify(text)}`, () => {
      expect(tokenize(text)).toEqual(want);
    });
  }

  it("keeps the stopword list out of the index", () => {
    for (const word of ["the", "and", "with"]) expect(STOPWORDS.has(word)).toBe(true);
    for (const word of ["rag", "api", "ai", "brain"]) expect(STOPWORDS.has(word)).toBe(false);
  });

  it("does not strip combining marks outside Latin", () => {
    expect(normalizeText("कृत्रिम")).toBe("कृत्रिम");
  });
});

describe("stem", () => {
  it("leaves short words and already-stemmed words alone", () => {
    expect(stem("rag")).toBe("rag");
    expect(stem("process")).toBe("process");
    expect(stem("analysis")).toBe("analysis");
  });
});

describe("trigram fallback", () => {
  it("scores a transposition high and an unrelated word low", () => {
    expect(trigramScore("retreival", "retrieval")).toBeGreaterThan(0.55);
    expect(trigramScore("retreival", "invoice")).toBeLessThan(0.3);
  });

  it("corrects an unknown term from the vocabulary", () => {
    const vocabulary = new Map([
      ["retrieval", 3],
      ["invoice", 2],
      ["markdown", 4],
    ]);
    const expanded = expandTerms(["retreival"], vocabulary);
    expect(expanded.terms).toEqual([]);
    expect(expanded.corrections.get("retreival")).toContain("retrieval");
  });
});

describe("search with a typo", () => {
  const notes = [
    note({
      id: "retrieval",
      title: "Retrieval pipeline",
      summary: "How retrieval works over the local index.",
      body: ["Retrieval ranks notes and cites them."],
    }),
    note({ id: "invoice", title: "Invoice for Apex", body: ["Rooftop unit replaced."] }),
    note({ id: "markdown", title: "Markdown vault", body: ["Files on disk."] }),
  ];
  const index = buildSearchIndex(notes);

  it("finds retrieval for retreival in the top 3", () => {
    const hits = searchIndexed(index, notes, "retreival", { limit: 3 });
    expect(hits.map((hit) => hit.note.id)).toContain("retrieval");
  });

  it("still finds an exact match first", () => {
    const hits = searchIndexed(index, notes, "retrieval", { limit: 3 });
    expect(hits[0]?.note.id).toBe("retrieval");
  });
});

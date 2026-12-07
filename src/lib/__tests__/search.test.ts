import { describe, expect, it } from "vitest";
import brainJson from "../../../public/brain.json";
import judgedJson from "../../../public/eval/judged-queries.json";
import {
  buildSearchIndex,
  buildSearchIndexAsync,
  cosine,
  describeMatch,
  evaluateJudged,
  lexicalOnly,
  ndcgAtK,
  recallAtK,
  searchIndexed,
} from "../search";
import { hashedProvider, loadGatewayProvider } from "../embeddings";
import type { Note } from "../types";
import { hydrateIndex, serialiseIndex } from "../indexCache";
import { buildFileTree } from "../memory";
import { note } from "./fixtures";
import { hashString } from "../text";
import { EMBED_DIM, hashedEmbed } from "../embeddings";

const brain = brainJson as unknown as { notes: Note[] };
const judged = judgedJson as unknown as { query: string; relevant: Record<string, number> }[];

describe("hybrid retrieval", () => {
  const index = buildSearchIndex(brain.notes);

  it("ranks the judged set above the lexical-only baseline", () => {
    const report = evaluateJudged(index, brain.notes, judged, 5);
    let ndcg = 0;
    let recall = 0;
    for (const item of judged) {
      const ranked = lexicalOnly(index, brain.notes, item.query, 10);
      ndcg += ndcgAtK(ranked, item.relevant, 5);
      recall += recallAtK(ranked, item.relevant, 5);
    }
    const baseline = { ndcg: ndcg / judged.length, recall: recall / judged.length };
    expect(report.queries).toBe(judged.length);
    expect(report.ndcgAt5).toBeGreaterThan(baseline.ndcg);
    expect(report.recallAt5).toBeGreaterThanOrEqual(baseline.recall);
    expect(report.ndcgAt5).toBeGreaterThan(0.8);
    expect(report.recallAt5).toBeGreaterThan(0.7);
  });

  it("finds an exact phrase with a citation chunk", () => {
    const hits = searchIndexed(index, brain.notes, "markdown over a database", { limit: 3 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].chunk.id).toContain(hits[0].note.id);
    expect(hits[0].score).toBeGreaterThan(0);
  });

  it("returns nothing for a query with no shared or nearby terms", () => {
    const hits = searchIndexed(index, brain.notes, "zzzz qqqq", { limit: 5 });
    expect(hits).toHaveLength(0);
  });

  it("filters by note type", () => {
    const hits = searchIndexed(index, brain.notes, "client retainer", {
      limit: 10,
      types: new Set(["client"]),
    });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits.every((hit) => hit.note.type === "client")).toBe(true);
  });
});

describe("P1-01 honest retrieval labels", () => {
  const index = buildSearchIndex(brain.notes);

  it("names the shared terms", () => {
    const hits = searchIndexed(index, brain.notes, "client retainer", { limit: 3 });
    expect(hits.length).toBeGreaterThan(0);
    expect(hits[0].matched.length).toBeGreaterThan(0);
    expect(hits[0].reason).toMatch(/shared terms/i);
    expect(hits[0].weak).toBe(false);
  });

  it("labels a no-shared-term hit weak and never calls it semantic", () => {
    const label = describeMatch([]);
    expect(label.weak).toBe(true);
    expect(label.reason.toLowerCase()).not.toContain("semantic");
    for (const query of ["client retainer", "markdown", "graph"]) {
      for (const hit of searchIndexed(index, brain.notes, query, { limit: 10 })) {
        expect(hit.reason.toLowerCase()).not.toContain("semantically close");
      }
    }
  });
});

describe("incremental indexing", () => {
  it("reuses unchanged notes and rebuilds only the edited one", () => {
    const notes = [
      note({ id: "a", title: "Alpha", body: ["Alpha body about links."] }),
      note({ id: "b", title: "Beta", body: ["Beta body about recall."] }),
    ];
    const first = buildSearchIndex(notes);
    expect(first.incremental.rebuilt).toBe(2);

    const second = buildSearchIndex(notes, first);
    expect(second.incremental.rebuilt).toBe(0);
    expect(second.incremental.reused).toBe(2);

    const edited = [notes[0], { ...notes[1], body: ["Beta body about review queues."] }];
    const third = buildSearchIndex(edited, second);
    expect(third.incremental.rebuilt).toBe(1);
    expect(third.incremental.reused).toBe(1);
    expect(third.byNote.get("b")?.[0].text).toContain("review queues");
  });

  it("reindexes a note whose raw markdown changed but whose body did not", () => {
    const notes = [
      note({ id: "a", title: "Alpha", raw: "---\ntitle: Alpha\nstatus: draft\n---\n\nAlpha body.", body: ["Alpha body."] }),
      note({ id: "b", title: "Beta", raw: "---\ntitle: Beta\n---\n\nBeta body.", body: ["Beta body."] }),
    ];
    const first = buildSearchIndex(notes);
    const retagged = [notes[0], { ...notes[1], raw: "---\ntitle: Beta\nstatus: done\n---\n\nBeta body." }];
    const second = buildSearchIndex(retagged, first);
    expect(second.incremental.rebuilt).toBe(1);
    expect(second.incremental.reused).toBe(1);
    expect(second.noteFingerprints.get("a")).toBe(first.noteFingerprints.get("a"));
    expect(second.noteFingerprints.get("b")).not.toBe(first.noteFingerprints.get("b"));
  });

  it("survives a serialise/hydrate round trip without re-chunking", () => {
    const notes = [
      note({ id: "a", title: "Alpha", body: ["Alpha body about links."] }),
      note({ id: "b", title: "Beta", body: ["Beta body about recall."] }),
    ];
    const first = buildSearchIndex(notes);
    const hydrated = hydrateIndex(serialiseIndex(first));
    expect(hydrated).not.toBeNull();
    expect(hydrated?.chunks).toHaveLength(first.chunks.length);
    expect(hydrated?.byNote.get("a")?.[0].text).toBe(first.byNote.get("a")?.[0].text);
    const rerun = buildSearchIndex(notes, hydrated ?? undefined);
    expect(rerun.incremental.rebuilt).toBe(0);
    expect(rerun.incremental.reused).toBe(2);
    const hits = searchIndexed(rerun, notes, "links", { limit: 3 });
    expect(hits[0].note.id).toBe("a");
  });
});

describe("relevance metrics", () => {
  it("scores a perfect ranking as 1 and an empty ranking as 0", () => {
    const relevant = { a: 3, b: 2 };
    expect(ndcgAtK(["a", "b"], relevant, 2)).toBeCloseTo(1);
    expect(ndcgAtK([], relevant, 2)).toBe(0);
    expect(recallAtK(["x", "a"], relevant, 2)).toBe(0.5);
    expect(recallAtK(["a", "b"], relevant, 2)).toBe(1);
  });
});

describe("generated pages stay out of derived surfaces", () => {
  const digest = note({
    id: "wiki-digest",
    title: "Wiki digest",
    path: "wiki/digest.md",
    body: ["Weekly digest of the retrieval work."],
    generated: true,
  });
  const live = note({ id: "retrieval", title: "Retrieval notes", body: ["Hybrid retrieval notes."] });

  it("is never indexed for search", () => {
    const index = buildSearchIndex([...brain.notes, digest]);
    const hits = searchIndexed(index, brain.notes, "Weekly digest of the retrieval work", { limit: 10 });
    expect(hits.map((hit) => hit.note.id)).not.toContain("wiki-digest");
  });

  it("never appears in the vault file tree", () => {
    const tree = buildFileTree([live, digest]);
    const paths: string[] = [];
    const walk = (node: { path: string; children: { path: string; children: unknown[] }[]; notes: { path: string }[] }) => {
      if (node.path) paths.push(node.path);
      for (const child of node.children) walk(child as never);
      for (const entry of node.notes) paths.push(entry.path);
    };
    walk(tree as never);
    expect(paths).toContain("retrieval.md");
    expect(paths).not.toContain("wiki/digest.md");
  });
});

describe("P2-06 embedding providers", () => {
  it("keeps the hashed ranking when the embedding gateway is down", async () => {
    const down = await loadGatewayProvider("http://127.0.0.1:1", { timeoutMs: 250 });
    expect(down).toBeNull();
    const fallback = buildSearchIndex(brain.notes);
    const explicit = buildSearchIndex(brain.notes, undefined, hashedProvider);
    expect(fallback.chunks.map((chunk) => chunk.id)).toEqual(explicit.chunks.map((chunk) => chunk.id));
    expect(searchIndexed(fallback, brain.notes, "apex rooftop").map((hit) => hit.note.id)).toEqual(
      searchIndexed(explicit, brain.notes, "apex rooftop").map((hit) => hit.note.id),
    );
  });

  it("wraps a gateway that answers with a vector", async () => {
    const calls: string[] = [];
    const fetchImpl = (async (input: string) => {
      calls.push(String(input));
      return {
        ok: true,
        json: async () => ({ vector: [3, 4, 0, 0, 0, 0, 0, 0], model: "fake-embed" }),
      };
    }) as unknown as typeof fetch;
    const provider = await loadGatewayProvider("http://gateway.test", { fetchImpl });
    expect(provider?.id).toBe("gateway:fake-embed:8");
    const vector = await provider!.embed("anything");
    expect(vector[0]).toBeCloseTo(0.6, 5);
    expect(vector[1]).toBeCloseTo(0.8, 5);
    expect(calls).toEqual(["http://gateway.test/embed", "http://gateway.test/embed"]);
  });

  it("returns null when the gateway answers without a usable vector", async () => {
    const fetchImpl = (async () => ({ ok: true, json: async () => ({ vector: [] }) })) as unknown as typeof fetch;
    expect(await loadGatewayProvider("http://gateway.test", { fetchImpl })).toBeNull();
    const failing = (async () => ({ ok: false, status: 503, json: async () => ({}) })) as unknown as typeof fetch;
    expect(await loadGatewayProvider("http://gateway.test", { fetchImpl: failing })).toBeNull();
  });

  it("builds an index against an async provider with its own fingerprint prefix", async () => {
    const provider = {
      id: "fake:8",
      dim: 8,
      embed: async (text: string) =>
        Float32Array.from(Array.from({ length: 8 }, (_, i) => ((text.charCodeAt(i % text.length) || 1) % 7) / 7)),
    };
    const index = await buildSearchIndexAsync(brain.notes, provider);
    expect(index.chunks.length).toBeGreaterThan(0);
    expect(index.chunks.every((chunk) => chunk.vector.length === 8)).toBe(true);
    expect(index.chunks.every((chunk) => chunk.fingerprint.startsWith("fake:8|"))).toBe(true);
    expect(searchIndexed(index, brain.notes, "apex").length).toBeGreaterThan(0);
    expect(index.noteFingerprints.get("client-apex")?.startsWith("fake:8|")).toBe(true);
  });
});

describe("query vectors follow the index's embedding space", () => {
  it("scores a query through the provider that built the index", async () => {
    const space = (word: string) => {
      const lower = word.toLowerCase();
      const axis = lower.includes("striped") || lower.includes("zebra") ? 0 : 1;
      const vector = Float32Array.from([0, 0, 0, 0]);
      vector[axis] = 1;
      return vector;
    };
    const provider = {
      id: "probe:4",
      dim: 4,
      embed: async (text: string) => space(text),
      embedSync: (text: string) => space(text),
    };
    const notes = [
      note({ id: "zebra", title: "Zebra crossings", body: ["Painted stripes on the road."] }),
      note({ id: "ledger", title: "Invoice ledger", body: ["Numbers and dates."] }),
    ];
    const index = await buildSearchIndexAsync(notes, provider);

    expect(index.embedQuery).toBeTypeOf("function");
    expect(index.chunks.every((chunk) => chunk.vector.length === 4)).toBe(true);
    const hits = searchIndexed(index, notes, "striped", { limit: 5 });
    expect(hits[0]?.note.id).toBe("zebra");
    expect(hits.find((hit) => hit.note.id === "ledger")).toBeUndefined();
  });

  it("keeps the hashed space when the provider has no sync query embedder", async () => {
    const provider = {
      id: "probe:4",
      dim: 4,
      embed: async () => Float32Array.from([1, 0, 0, 0]),
    };
    const notes = [note({ id: "alpha", title: "Alpha plan", body: ["A short body."] })];
    const index = await buildSearchIndexAsync(notes, provider);
    expect(index.embedQuery).toBeUndefined();
    expect(searchIndexed(index, notes, "alpha", { limit: 5 })[0]?.note.id).toBe("alpha");
  });

  it("treats vectors from different dimensions as unrelated", () => {
    const four = Float32Array.from([1, 0, 0, 0]);
    const eight = Float32Array.from([1, 0, 0, 0, 0, 0, 0, 0]);
    expect(cosine(four, four)).toBeCloseTo(1);
    expect(cosine(four, eight)).toBe(0);
  });
});

describe("hashed embedding collisions (P1-01)", () => {
  it("a bucket collision is a weak vector-only hit, never a term match", () => {
    // "aaix" and "aaud" are different words that land in the same
    // hashedEmbed bucket (same sign), which is the collision under test.
    const query = "aaix";
    const body = "aaud";
    expect(hashString(query) % EMBED_DIM).toBe(hashString(body) % EMBED_DIM);
    expect(hashString(query) >>> 31).toBe(hashString(body) >>> 31);
    expect(cosine(hashedEmbed(query), hashedEmbed(body))).toBeGreaterThan(0.9);

    const notes = [
      note({ id: "colliding-note", title: "Quarterly logistics", type: "concept", body: [body] }),
      note({ id: "other-note", title: "Kitchen inventory", type: "concept", body: ["pantry shelves and spices"] }),
    ];
    const index = buildSearchIndex(notes);
    const hit = searchIndexed(index, notes, query, { limit: 5 }).find(
      (entry) => entry.note.id === "colliding-note",
    );

    expect(hit, "the colliding note must still be retrievable").toBeDefined();
    expect(hit?.matched).toEqual([]);
    expect(hit?.weak).toBe(true);
    expect(hit?.reason).toBe("Weak match — no shared terms");
    expect(hit?.reason).not.toContain("Shared terms");
  });
});

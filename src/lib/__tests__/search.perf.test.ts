import { describe, expect, it } from "vitest";
import { GRAPH_RENDER_CAP, buildSceneModel, buildGraph, capGraphModel } from "../graph";
import { buildSearchIndex, searchIndexed } from "../search";
import { STRESS_QUERIES, stressNotes } from "./stress";

const COUNT = 2000;
const FORCES = { repel: 285, linkDistance: 86, gravity: 0.07 };

const elapsed = (work: () => void): number => {
  const started = performance.now();
  work();
  return performance.now() - started;
};

/** Warm-up runs pay the JIT cost; the gate watches the best of several samples. */
const bestOf = (runs: number, work: () => void): number =>
  Math.min(...Array.from({ length: runs }, () => elapsed(work)));

describe(`2 000-note budget (${COUNT} notes)`, () => {
  const notes = stressNotes(COUNT);

  it("builds the retriever index inside 400 ms", () => {
    const index = buildSearchIndex(notes);
    expect(index.byNote.size).toBe(COUNT);
    const ms = bestOf(5, () => void buildSearchIndex(notes));
    expect(ms).toBeLessThan(400);
  });

  it("keeps the p95 query inside 50 ms", () => {
    const index = buildSearchIndex(notes);
    const times: number[] = [];
    for (let round = 0; round < 3; round += 1) {
      for (const query of STRESS_QUERIES) {
        let hits = 0;
        times.push(
          elapsed(() => {
            hits = searchIndexed(index, notes, query, { limit: 20 }).length;
          }),
        );
        expect(hits, query).toBeGreaterThan(0);
      }
    }
    times.sort((a, b) => a - b);
    const p95 = times[Math.ceil(times.length * 0.95) - 1];
    expect(p95).toBeLessThan(50);
  });

  it("builds the full graph model quickly", () => {
    const model = buildGraph(notes);
    expect(model.nodes).toHaveLength(COUNT);
    expect(model.edges.length).toBeGreaterThan(COUNT);
    expect(bestOf(5, () => buildGraph(notes))).toBeLessThan(200);
  });

  it("caps the drawn graph and lays the capped scene out inside a frame budget", () => {
    const model = buildGraph(notes);
    const capped = capGraphModel(model, GRAPH_RENDER_CAP);
    expect(capped.model.nodes).toHaveLength(GRAPH_RENDER_CAP);
    expect(capped.hidden).toBe(COUNT - GRAPH_RENDER_CAP);
    expect(capped.model.nodes[0].degree).toBeGreaterThanOrEqual(
      capped.model.nodes[capped.model.nodes.length - 1].degree,
    );

    const flatMs = bestOf(3, () => {
      buildSceneModel(capped.model, { forces: FORCES, width: 1200, height: 800, project3d: false });
    });
    const spaceMs = bestOf(3, () => {
      buildSceneModel(capped.model, { forces: FORCES, width: 1200, height: 800, project3d: true });
    });
    expect(flatMs).toBeLessThan(600);
    expect(spaceMs).toBeLessThan(800);
  }, 20_000);
});

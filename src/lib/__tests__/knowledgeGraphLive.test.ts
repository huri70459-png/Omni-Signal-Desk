import { describe, expect, it } from "vitest";
import graphMemorySource from "../../../packages/core/src/graphMemory.mjs?raw";
import entityResolutionSource from "../../../packages/core/src/entityResolution.mjs?raw";
import { LIVE_GRAPH_EVENTS } from "../../components/memory/KnowledgeGraphView";

// Read-side chatter: a recall or a note write-back leaves the graph's shape as it was.
const NON_SHAPE_EVENTS = new Set(["GRAPH_MEMORY_RECALL", "GRAPH_MEMORY_WRITEBACK"]);

const emittedTypes = (): Set<string> => {
  const types = new Set<string>();
  for (const source of [graphMemorySource, entityResolutionSource]) {
    for (const match of source.matchAll(/type: "((?:GRAPH|ENTITY)_[A-Z_]+)"/g)) {
      types.add(match[1]);
    }
  }
  return types;
};

describe("KnowledgeGraphView live repaint", () => {
  it("covers every merge and delete the server announces", () => {
    const removals = [...emittedTypes()].filter((type) => /_(MERGED|DELETED)$/.test(type)).sort();
    expect([...LIVE_GRAPH_EVENTS].sort()).toEqual(removals);
  });

  it("names events that actually exist in the server sources", () => {
    const emitted = emittedTypes();
    for (const type of LIVE_GRAPH_EVENTS) expect(emitted.has(type)).toBe(true);
  });

  it("does not repaint on recall or write-back chatter", () => {
    for (const type of NON_SHAPE_EVENTS) expect(LIVE_GRAPH_EVENTS).not.toContain(type);
  });
});

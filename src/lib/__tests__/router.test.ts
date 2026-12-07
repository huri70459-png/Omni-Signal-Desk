import { describe, expect, it } from "vitest";
import { parseHash } from "../router";

describe("parseHash", () => {
  it("opens every memory tab from the URL", () => {
    expect(parseHash("#/memory/graph")).toEqual({ name: "memory", tab: "graph" });
    expect(parseHash("#/memory/timeline")).toEqual({ name: "memory", tab: "timeline" });
    expect(parseHash("#/memory/entities")).toEqual({ name: "memory", tab: "entities" });
  });

  it("falls back to memories for an unknown tab", () => {
    expect(parseHash("#/memory/nope")).toEqual({ name: "memory", tab: "memories" });
    expect(parseHash("#/memory")).toEqual({ name: "memory", tab: "memories" });
  });

  it("keeps the main graph route separate from the memory tab", () => {
    expect(parseHash("#/graph")).toEqual({ name: "graph" });
  });
});

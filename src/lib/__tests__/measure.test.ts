import { describe, expect, it } from "vitest";
import { ellipsizeLabel, measureLabel } from "../measure";

const FONT = '500 10.5px "Inter Variable", Inter, system-ui, sans-serif';

describe("ellipsizeLabel without a canvas (node)", () => {
  it("keeps short text untouched and cuts long text at 24 characters", () => {
    expect(ellipsizeLabel("Short title", 160, FONT)).toBe("Short title");
    const long = ellipsizeLabel("A title that runs far past any label box", 160, FONT);
    expect(long.endsWith("…")).toBe(true);
    expect(long.length).toBe(24);
  });

  it("measures 0 without a canvas and caches the cut", () => {
    expect(measureLabel("anything", FONT)).toBe(0);
    const cache = new Map<string, string>();
    const first = ellipsizeLabel("A title that runs far past any label box", 160, FONT, cache);
    expect(cache.size).toBe(1);
    expect(ellipsizeLabel("A title that runs far past any label box", 160, FONT, cache)).toBe(first);
  });
});

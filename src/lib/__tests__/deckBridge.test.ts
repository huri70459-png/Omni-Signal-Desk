import { describe, expect, it } from "vitest";
import deck from "../../../public/CORTEX-ULTRON.html?raw";

/* The deck is a static HTML asset, so its message bridge is checked as a
 * contract on the source: a guard change or an unescaped interpolation has to
 * fail here rather than in a browser someone has to watch. */
const listenerChunks = deck
  .split("window.addEventListener('message'")
  .slice(1)
  .map((chunk: string) => chunk.split("\n});")[0]);

function functionBody(name: string): string {
  const start = deck.indexOf(`function ${name}(`);
  if (start < 0) throw new Error(`${name} is missing from the deck`);
  const end = deck.indexOf("\n}", start);
  return deck.slice(start, end + 2);
}

describe("CORTEX deck message bridge", () => {
  it("guards every message listener by origin and parent frame", () => {
    expect(listenerChunks.length).toBeGreaterThanOrEqual(4);
    for (const chunk of listenerChunks) {
      expect(chunk).toContain("if(!fromParent(event))return;");
    }
    expect(functionBody("fromParent")).toContain("event.origin===location.origin");
    expect(functionBody("fromParent")).toContain("event.source===window.parent");
  });

  it("accepts only the same-origin parent frame", () => {
    const source = functionBody("fromParent");
    const build = new Function("location", "window", `${source}; return fromParent;`) as (
      loc: { origin: string },
      win: { parent?: unknown },
    ) => (event: { origin: string; source: unknown }) => boolean;

    const parent = { name: "parent" };
    const framed = build({ origin: "https://desk.test" }, { parent });
    expect(framed({ origin: "https://desk.test", source: parent })).toBe(true);
    expect(framed({ origin: "https://evil.test", source: parent })).toBe(false);
    expect(framed({ origin: "https://desk.test", source: { name: "other" } })).toBe(false);

    const self: { parent?: unknown; name: string } = { name: "self" };
    self.parent = self;
    const standalone = build({ origin: "https://desk.test" }, self);
    expect(standalone({ origin: "https://desk.test", source: self })).toBe(true);
    expect(standalone({ origin: "https://evil.test", source: self })).toBe(false);
  });

  it("escapes agent task fields before they reach the activity feed", () => {
    const body = functionBody("renderAgentTasks");
    expect(body).not.toContain("${task.prompt");
    expect(body).not.toContain("${task.status}");
    expect(body).not.toContain("${task.error}");
    expect(body).not.toContain("${task.detail}");
    expect(body).toContain("esc(prompt.slice(0,90))");
    expect(body).toContain("esc(String(task.error))");
    expect(body).toContain("esc(String(task.detail))");
  });

  it("escapes graph memory payloads before they reach the activity feed", () => {
    expect(deck).toContain("esc(String(payload.entity");
    expect(deck).toContain("esc(String(payload.relation");
    expect(deck).toContain("esc(String(payload.model");
  });
});

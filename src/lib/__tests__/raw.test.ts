import { describe, expect, it } from "vitest";
import { parseMarkdown } from "../markdown";

const NOW = new Date("2026-12-06T12:00:00Z").getTime();

describe("P0-01 raw text", () => {
  it("keeps the exact source bytes on every parsed note", () => {
    const source = "---\r\ntitle: Scope\r\n---\r\n# Scope\r\n\r\n**Bold** stays.\r\n\r\n| a | b |\r\n| - | - |\r\n| 1 | 2 |";
    const parsed = parseMarkdown("decisions/scope.md", source, NOW, NOW);
    expect(parsed.raw).toBe(source);
    expect(parsed.raw).toContain("**Bold**");
    expect(parsed.raw).toContain("\r\n");
  });

  it("keeps raw for a note with no frontmatter and no trailing newline", () => {
    const source = "# Loose\n\nOne line.";
    expect(parseMarkdown("loose.md", source, NOW, NOW).raw).toBe(source);
  });
});

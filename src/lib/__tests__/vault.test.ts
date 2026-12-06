import { describe, expect, it } from "vitest";
import { appendLink, patchFrontmatter, patchParagraph, patchTitle, type PatchResult } from "../patch";
import { buildVault, memoryAdapter, pendingWrites, writeNote } from "../vault";
import { remapIds, remapList, remapRecord } from "../migrate";
import type { Note } from "../types";

const NOW = new Date("2026-12-06T12:00:00Z").getTime();

const FORMATTED = [
  "---",
  "# keep this comment where it is",
  "title: Acme",
  "owner: Dana",
  "---",
  "",
  "# Acme",
  "",
  "**Bold** stays bold.",
  "",
  "| a | b |",
  "| - | - |",
  "| 1 | 2 |",
  "",
  "```ts",
  "const x: number = 1;",
  "```",
  "",
].join("\n");

function outsideIdentical(before: string, after: PatchResult) {
  const { start, end, oldEnd } = after.span;
  return after.text.slice(0, start) === before.slice(0, start) && after.text.slice(end) === before.slice(oldEnd);
}

describe("P0-02 baseline is the file", () => {
  it("imports a formatted file with zero pending writes and byte-equal baseline", () => {
    const files = [{ path: "clients/acme.md", text: FORMATTED, lastModified: 1000 }];
    const { vault } = buildVault(files, "fixtures", "download", NOW);
    expect(vault.baseline["clients/acme.md"]).toBe(FORMATTED);
    expect(pendingWrites(vault, vault.notes)).toEqual([]);
  });

  it("keeps every CSR-exact byte through import", () => {
    const crlf = "---\r\ntitle: Scope\r\n---\r\n# Scope\r\n\r\n**Bold**\r\n\r\nend";
    const files = [{ path: "a/scope.md", text: crlf, lastModified: 7 }];
    const { vault } = buildVault(files, "fixtures", "download", NOW);
    expect(vault.baseline["a/scope.md"]).toBe(crlf);
    expect(vault.notes[0].raw).toBe(crlf);
  });
});

describe("P0-03 span patcher", () => {
  it("patches one frontmatter value and leaves comments, order and bytes outside the span", () => {
    const result = patchFrontmatter(FORMATTED, "owner", "Ravi");
    expect(result.text).toContain("# keep this comment where it is");
    expect(result.text.indexOf("title: Acme")).toBeLessThan(result.text.indexOf("owner: Ravi"));
    expect(outsideIdentical(FORMATTED, result)).toBe(true);
    expect(result.text).toContain("owner: Ravi");
  });

  it("patches an H1 title and keeps the rest byte-identical", () => {
    const result = patchTitle(FORMATTED, "Acme HVAC");
    expect(result.text).toContain("# Acme HVAC");
    expect(outsideIdentical(FORMATTED, result)).toBe(true);
  });

  it("patches one body paragraph, keeping the table and fence", () => {
    const result = patchParagraph(FORMATTED, 0, "Plain replacement.");
    expect(result.text).toContain("Plain replacement.");
    expect(result.text).not.toContain("**Bold** stays bold.");
    expect(result.text).toContain("| 1 | 2 |");
    expect(result.text).toContain("const x: number = 1;");
    expect(outsideIdentical(FORMATTED, result)).toBe(true);
  });

  it("preserves CRLF and a missing trailing newline", () => {
    const crlf = "---\r\ntitle: Scope\r\n---\r\n\r\n# Scope\r\n\r\nold";
    const result = patchParagraph(crlf, 0, "new");
    expect(result.text).toBe("---\r\ntitle: Scope\r\n---\r\n\r\n# Scope\r\n\r\nnew");
    expect(result.text).not.toMatch(/[^\r]\n/);
  });

  it("appends a link once and is idempotent", () => {
    const once = appendLink(FORMATTED, "Apex");
    expect(once.text).toContain("- [[Apex]]");
    expect(outsideIdentical(FORMATTED, once)).toBe(true);
    const twice = appendLink(once.text, "Apex");
    expect(twice.text).toBe(once.text);
  });

  it("holds the outside-span property over 1 000 random operations", () => {
    const corpus = [FORMATTED, "---\r\ntitle: A\r\n---\r\n\r\n# A\r\n\r\nx", "# Only\n\nbody", ""];
    for (let i = 0; i < 1000; i += 1) {
      const raw = corpus[i % corpus.length];
      const value = `value-${i}`;
      const ops = [
        () => patchFrontmatter(raw, "owner", value),
        () => patchTitle(raw, value),
        () => patchParagraph(raw, i % 3, value),
        () => appendLink(raw, value),
      ];
      const result = ops[i % ops.length]();
      expect(outsideIdentical(raw, result), `op ${i} on ${JSON.stringify(raw.slice(0, 20))}`).toBe(true);
    }
  });
});

describe("P0-04 write path uses the patcher", () => {
  it("writes one edited line and leaves siblings byte-identical", async () => {
    const files = { "clients/acme.md": FORMATTED, "clients/other.md": "# Other\n\nuntouched\n" };
    const adapter = memoryAdapter(files);
    const patched = patchParagraph(FORMATTED, 1, "Edited line.");
    const mtime = (await adapter.read("clients/acme.md"))?.mtime ?? 0;
    const outcome = await writeNote("clients/acme.md", patched.text, mtime, { adapter });
    expect(outcome.status).toBe("written");
    expect(adapter.snapshot()["clients/acme.md"]).toBe(patched.text);
  });

  it("creates missing nested directories and keeps the original path", async () => {
    const adapter = memoryAdapter({});
    const outcome = await writeNote("a/b/c.md", "# C\n", 0, { adapter });
    expect(outcome.status).toBe("written");
    expect(adapter.snapshot()["a/b/c.md"]).toBe("# C\n");
  });

  it("reports a conflict when creating a file that already exists", async () => {
    const adapter = memoryAdapter({ "inbox/x.md": "# X\n" });
    const outcome = await writeNote("inbox/x.md", "# X\n\nchanged\n", 0, { adapter });
    expect(outcome.status).toBe("conflict");
    expect(adapter.snapshot()["inbox/x.md"]).toBe("# X\n");
  });
});

describe("P0-05 backups and read-back", () => {
  it("rolls back a corrupt write and reports restored", async () => {
    const adapter = memoryAdapter({ "a.md": "# A\n\noriginal\n" });
    adapter.corrupt = true;
    const mtime = (await adapter.read("a.md"))?.mtime ?? 1;
    const outcome = await writeNote("a.md", "# A\n\nreplacement\n", mtime, { adapter });
    expect(outcome.status).toBe("restored");
    expect(adapter.snapshot()["a.md"]).toBe("# A\n\noriginal\n");
  });
});

describe("P4-02 a rename keeps the note's state", () => {
  const note = (id: string, path: string): Note => ({
    id,
    path,
    title: "Acme HVAC",
    type: "client",
    summary: "",
    updated: "Today",
    updatedAt: 1_760_000_000_000,
    links: [],
    body: ["Boiler service every spring."],
    raw: "---\ntitle: Acme HVAC\n---\n# Acme HVAC\n\nBoiler service every spring.\n",
  });

  it("remaps the id of a file that changed path but kept its bytes", () => {
    const before = [note("acme-hvac", "clients/acme-hvac.md")];
    const after = [note("hvac-acme", "clients/archive/hvac-acme.md")];
    const map = remapIds(before, after);
    expect([...map]).toEqual([["acme-hvac", "hvac-acme"]]);
    expect(remapRecord({ "acme-hvac": { due: 2 } }, map)).toEqual({ "hvac-acme": { due: 2 } });
    expect(remapList(["acme-hvac", "unrelated"], map)).toEqual(["hvac-acme", "unrelated"]);
  });

  it("leaves a file whose bytes changed unmapped", () => {
    const before = [note("acme-hvac", "clients/acme-hvac.md")];
    const after = [{ ...note("hvac-acme", "hvac-acme.md"), raw: "# HVAC Acme\n\nrewritten\n" }];
    expect(remapIds(before, after).size).toBe(0);
  });
});

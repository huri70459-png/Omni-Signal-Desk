import { describe, expect, it } from "vitest";
import { patchParagraph, patchFrontmatter } from "../patch";
import { buildVault, memoryAdapter, pendingWrites, writeNote } from "../vault";
import { VAULT_CORPUS } from "./vault-corpus";

const NOW = 1_700_000_100_000;

describe("P0-08 corpus round-trip", () => {
  it("imports every corpus file and writes back only the edited one", async () => {
    const { vault } = buildVault(VAULT_CORPUS, "corpus", "download", NOW);

    expect(vault.notes).toHaveLength(VAULT_CORPUS.length);
    for (const file of VAULT_CORPUS) expect(vault.baseline[file.path]).toBe(file.text);
    expect(pendingWrites(vault, vault.notes)).toEqual([]);

    const adapter = memoryAdapter(Object.fromEntries(VAULT_CORPUS.map((file) => [file.path, file.text])));
    const target = vault.notes.find((note) => note.path === "decisions/scope.md")!;
    const patched = patchFrontmatter(patchParagraph(target.raw!, 0, "Narrow the first release.").text, "owner", "Ravi");

    const mtime = (await adapter.read(target.path))?.mtime ?? 0;
    const outcome = await writeNote(target.path, patched.text, mtime, { adapter });
    expect(outcome.status).toBe("written");

    const snapshot = adapter.snapshot();
    for (const file of VAULT_CORPUS) {
      if (file.path === target.path) {
        expect(snapshot[file.path]).toBe(patched.text);
      } else {
        expect(snapshot[file.path]).toBe(file.text);
      }
    }
    expect(pendingWrites(vault, vault.notes)).toEqual([]);
  });
});

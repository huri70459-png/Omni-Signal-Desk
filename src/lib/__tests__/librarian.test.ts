import { describe, expect, it } from "vitest";
import {
  applyProposal,
  mergeLedger,
  recordApplied,
  revertProposal,
  verifyCites,
  type Proposal,
} from "../librarian";
import { note } from "./fixtures";

const base = { confidence: 0.7, sourceIds: ["a"], origin: "heuristic" as const, createdAt: 1 };

function linkProposal(id: string, state: Proposal["state"] = "proposed"): Proposal {
  return {
    ...base,
    id,
    kind: "link",
    title: "Old title",
    rationale: "Old rationale",
    action: { type: "link", a: "a", b: "b" },
    state,
  };
}

describe("ledger merging", () => {
  it("refreshes undecided proposals but keeps decided ones", () => {
    const existing = [linkProposal("link:a:b", "applied")];
    const fresh = [{ ...linkProposal("link:a:b"), title: "New title" }];
    expect(mergeLedger(existing, fresh)[0].title).toBe("Old title");

    const pending = mergeLedger([linkProposal("link:a:b")], fresh);
    expect(pending[0].title).toBe("New title");
    expect(pending[0].createdAt).toBe(1);
    expect(pending[0].state).toBe("proposed");
  });

  it("drops a superseded drift snapshot and records a rejection", () => {
    const drift = (id: string, state: Proposal["state"]): Proposal => ({
      ...base,
      id,
      kind: "drift",
      title: "Alignment is 74/100",
      rationale: "old",
      action: { type: "memo", text: "triage" },
      state,
    });
    const merged = mergeLedger([drift("drift:old", "proposed"), drift("drift:rejected", "rejected")], []);
    expect(merged.map((proposal) => proposal.id)).toEqual(["drift:rejected"]);
  });

  it("applies a link proposal symmetrically and is idempotent", () => {
    const notes = [note({ id: "a", title: "Alpha" }), note({ id: "b", title: "Beta" })];
    const proposal = linkProposal("link:a:b");
    const once = applyProposal(proposal, notes);
    expect(once.changed).toBe(true);
    expect(once.notes[0].links).toContain("b");
    expect(once.notes[1].links).toContain("a");
    const twice = applyProposal(proposal, once.notes);
    expect(twice.notes[0].links.filter((id) => id === "b")).toHaveLength(1);
  });
});

const RAW_A = "---\ntype: concept\ntitle: Alpha\n---\n\n# Alpha\n\nUnit 4 rooftop unit replaced in June.\n";
const RAW_B = "---\ntype: client\ntitle: Beta\n---\n\n# Beta\n\nThe rooftop unit invoice for June.\n";

function vault() {
  return [
    note({ id: "a", title: "Alpha", raw: RAW_A, body: ["Unit 4 rooftop unit replaced in June."] }),
    note({ id: "b", title: "Beta", raw: RAW_B, body: ["The rooftop unit invoice for June."] }),
  ];
}

function typed(input: Partial<Proposal> & Pick<Proposal, "id" | "kind" | "action">): Proposal {
  return {
    ...base,
    title: "Typed proposal",
    rationale: "Shared rooftop unit.",
    origin: "model",
    cites: [{ noteId: "a", quote: "rooftop unit replaced" }],
    state: "proposed",
    ...input,
  } as Proposal;
}

describe("P1-03 typed actions", () => {
  it("applies rename, retag and retire through the patcher", () => {
    const renamed = applyProposal(
      typed({ id: "rename:a", kind: "rename", action: { type: "rename", noteId: "a", title: "Alpha rooftop" } }),
      vault(),
    );
    expect(renamed.notes[0].title).toBe("Alpha rooftop");
    expect(renamed.notes[0].raw).toContain("# Alpha rooftop");
    expect(renamed.notes[0].raw).toContain("title: Alpha rooftop");

    const retagged = applyProposal(
      typed({ id: "retag:a", kind: "retag", action: { type: "retag", noteId: "a", noteType: "product" } }),
      vault(),
    );
    expect(retagged.notes[0].type).toBe("product");
    expect(retagged.notes[0].raw).toContain("type: product");

    const retired = applyProposal(
      typed({ id: "retire:a", kind: "retire", action: { type: "retire", noteId: "a" } }),
      vault(),
    );
    expect(retired.notes[0].path.startsWith("archive/")).toBe(true);
    expect(retired.notes[0].meta?.retired).toBe("true");
    expect(retired.notes).toHaveLength(2);
  });

  it("treats split as a memo that touches no file", () => {
    const result = applyProposal(
      typed({ id: "split:a", kind: "split", action: { type: "memo", text: "Split at the invoice section." } }),
      vault(),
    );
    expect(result.changed).toBe(false);
    expect(result.notes).toEqual(vault());
  });

  it("applies the same merge twice as one merge", () => {
    const proposal = typed({
      id: "merge:a:b",
      kind: "merge",
      action: { type: "merge", keep: "a", fold: "b" },
    });
    const first = applyProposal(proposal, vault());
    expect(first.changed).toBe(true);
    const second = applyProposal(proposal, first.notes);
    expect(second.changed).toBe(false);
    expect(second.notes).toEqual(first.notes);

    const ledger = recordApplied(mergeLedger([], [proposal]), proposal.id, first.undo);
    const again = mergeLedger(ledger, [proposal]);
    expect(again).toHaveLength(1);
    expect(again[0].state).toBe("applied");
  });

  it("records the pre-edit text and undoes byte-identically", () => {
    const proposal = typed({
      id: "link:a:b",
      kind: "link",
      action: { type: "link", a: "a", b: "b" },
    });
    const applied = applyProposal(proposal, vault());
    expect(applied.undo?.before).toHaveLength(2);

    const ledger = recordApplied([{ ...proposal, state: "proposed" }], proposal.id, applied.undo);
    const reverted = revertProposal(ledger[0], applied.notes);
    expect(reverted.changed).toBe(true);
    expect(reverted.notes[0].raw).toBe(RAW_A);
    expect(reverted.notes[1].raw).toBe(RAW_B);
    expect(reverted.notes).toEqual(vault());
  });

  it("refuses to undo over an edit made since", () => {
    const proposal = typed({
      id: "retag:a",
      kind: "retag",
      action: { type: "retag", noteId: "a", noteType: "product" },
    });
    const applied = applyProposal(proposal, vault());
    const ledger = recordApplied([{ ...proposal, state: "proposed" }], proposal.id, applied.undo);
    const edited = applied.notes.map((entry) =>
      entry.id === "a" ? { ...entry, raw: `${entry.raw ?? ""}\nA later paragraph.\n` } : entry,
    );
    const reverted = revertProposal(ledger[0], edited);
    expect(reverted.changed).toBe(false);
    expect(reverted.detail).toMatch(/changed since/);
    expect(reverted.notes).toEqual(edited);
  });

  it("verifies citations against the note text and drops fabricated ones", () => {
    const verified = verifyCites(
      [
        { noteId: "a", quote: "rooftop unit replaced" },
        { noteId: "a", quote: "the boiler was condemned" },
        { noteId: "ghost", quote: "rooftop unit replaced" },
        { noteId: "b", quote: "unit" },
      ],
      vault(),
    );
    expect(verified).toEqual([{ noteId: "a", quote: "rooftop unit replaced" }]);
  });
});

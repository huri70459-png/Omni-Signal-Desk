import { describe, expect, it } from "vitest";
import { applyProposal, mergeLedger, type Proposal } from "../librarian";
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

import { describe, expect, it } from "vitest";
import goalsRaw from "../../../public/vault/goals.md?raw";
import { computeDrift, matchesGoal, parseGoals } from "../goals";
import { note } from "./fixtures";

const markdown = goalsRaw;

describe("goals artifact", () => {
  it("parses objectives, key results and non-goals", () => {
    const goals = parseGoals(markdown);
    expect(goals.goals).toHaveLength(3);
    expect(goals.goals[0].id).toBe("signal-desk-v1");
    expect(goals.goals[0].keyResults).toHaveLength(3);
    expect(goals.goals[0].anchors).toContain("signal desk");
    expect(goals.nonGoals).toHaveLength(3);
    expect(goals.owner).toBe("workshop");
  });

  it("matches notes through anchor phrases", () => {
    const goals = parseGoals(markdown);
    const signal = note({
      id: "signal",
      title: "Signal Desk launch",
      summary: "Positioning for the second brain launch.",
      body: ["The graph is the product."],
    });
    const unrelated = note({ id: "x", title: "Bee keeping", summary: "Hive notes." });
    expect(matchesGoal(signal, goals.goals[0])).toBe(true);
    expect(matchesGoal(unrelated, goals.goals[0])).toBe(false);
  });
});

describe("drift", () => {
  const goals = parseGoals(markdown);

  it("is deterministic and attributes every penalty", () => {
    const notes = [
      note({ id: "inbox-a", title: "Loose capture", inbox: true, path: "inbox/loose.md" }),
      note({ id: "orphan", title: "Isolated note", path: "memory/orphan.md" }),
      note({ id: "orphan-two", title: "Another isolated note", path: "memory/orphan-two.md" }),
      note({
        id: "linked",
        title: "Signal Desk decision",
        type: "decision",
        summary: "Ship the graph first.",
        path: "decisions/ship.md",
        links: ["orphan"],
      }),
    ];
    const first = computeDrift(notes, goals, { now: Date.UTC(2026, 11, 6) });
    const second = computeDrift(notes, goals, { now: Date.UTC(2026, 11, 6) });
    expect(first.score).toBe(second.score);
    expect(first.score).toBeLessThan(100);
    expect(first.contributors.map((item) => item.id)).toContain("inbox-backlog");
    expect(first.contributors.map((item) => item.id)).toContain("orphans");
    expect(first.goals).toHaveLength(3);
  });

  it("gives a fully linked, goal-anchored vault a clean score", () => {
    const notes = [
      note({
        id: "a",
        title: "Signal Desk graph",
        summary: "Graph notes for the launch.",
        path: "projects/signal-desk/graph.md",
        links: ["b"],
      }),
      note({
        id: "b",
        title: "Apex retainer audit",
        summary: "Client audit for Apex.",
        path: "clients/apex/audit.md",
        links: ["a"],
      }),
    ];
    const report = computeDrift(notes, goals, { now: Date.UTC(2026, 11, 6) });
    expect(report.contributors).toHaveLength(0);
    expect(report.score).toBe(100);
    expect(report.band).toBe("on-goal");
  });
});

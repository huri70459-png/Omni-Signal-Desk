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

  it("weighs review debt by the real due count, not a divide", () => {
    const notes = [
      note({ id: "a", title: "Signal Desk graph", path: "projects/a.md", links: ["b"] }),
      note({ id: "b", title: "Signal Desk recall", path: "projects/b.md", links: ["a"] }),
    ];
    const goals = parseGoals(markdown);
    const reviewDebt = (dueCount: number) => {
      const report = computeDrift(notes, goals, { dueCount, reviewActive: dueCount, now: Date.UTC(2026, 11, 6) });
      return report.contributors.find((item) => item.id === "review-debt")?.weight ?? 0;
    };
    expect(reviewDebt(1)).toBe(1.5);
    expect(reviewDebt(2)).toBe(3);
    expect(reviewDebt(24)).toBe(24);
    expect(reviewDebt(60)).toBe(24);
    const report = computeDrift(notes, goals, { dueCount: 24, reviewActive: 24, now: Date.UTC(2026, 11, 6) });
    expect(report.dueCount).toBe(24);
    expect(report.score).toBeGreaterThanOrEqual(0);
    expect(report.score).toBeLessThanOrEqual(100);
  });

  it("reports no-data instead of 100 when the review schedule is empty", () => {
    const notes = [note({ id: "a", title: "Signal Desk graph", path: "projects/a.md" })];
    const report = computeDrift(notes, parseGoals(markdown), {
      dueCount: 0,
      reviewActive: 0,
      now: Date.UTC(2026, 11, 6),
    });
    expect(report.state).toBe("no-data");
    expect(report.score).toBe(0);
    expect(report.contributors).toEqual([]);
  });

  it("keeps the score inside 0..100 across random vaults", () => {
    const goals = parseGoals(markdown);
    let seed = 42;
    const random = () => {
      seed = (seed * 1103515245 + 12345) % 2 ** 31;
      return seed / 2 ** 31;
    };
    const types = ["concept", "client", "decision", "product"] as const;
    for (let round = 0; round < 50; round += 1) {
      const count = 1 + Math.floor(random() * 30);
      const notes = Array.from({ length: count }, (_, index) =>
        note({
          id: `n${round}-${index}`,
          title: `${index % 2 === 0 ? "Signal Desk" : "Apex"} note ${index}`,
          type: types[Math.floor(random() * types.length)],
          path: `${random() > 0.5 ? "projects" : "archive"}/n${index}.md`,
          links: random() > 0.5 ? [`n${round}-${Math.floor(random() * count)}`] : [],
          inbox: random() > 0.85,
        }),
      );
      const report = computeDrift(notes, goals, {
        dueCount: Math.floor(random() * 60),
        reviewActive: 30,
        now: Date.UTC(2026, 11, 6),
      });
      expect(report.score).toBeGreaterThanOrEqual(0);
      expect(report.score).toBeLessThanOrEqual(100);
      expect(["on-goal", "drifting", "off-goal"]).toContain(report.band);
    }
  });
});

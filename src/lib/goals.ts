import { baseUrl } from "./base";
import { noteText, tokenize } from "./text";
import { updatedAt } from "./time";
import type { Note } from "./types";

/**
 * Goals are a first-class artifact: `public/vault/goals.md`.
 * Drift is computed here in code from the vault itself; a model may write the
 * memo, never the number.
 */

export type Goal = {
  id: string;
  title: string;
  project: string;
  owner: string;
  anchors: string[];
  keyResults: string[];
};

export type GoalSet = {
  source: string;
  updated: string;
  owner: string;
  goals: Goal[];
  nonGoals: string[];
};

export type GoalProgress = {
  goal: Goal;
  noteIds: string[];
  recentIds: string[];
  coverage: number;
  lastTouchedDays: number | null;
  keyResults: number;
};

export type DriftContributor = {
  id: string;
  label: string;
  weight: number;
  detail: string;
  noteIds: string[];
  suggestion: string;
};

export type DriftReport = {
  score: number;
  band: "on-goal" | "drifting" | "off-goal";
  /** "no-data" means the review schedule is empty, so no score would be honest. */
  state: "ok" | "no-data";
  dueCount: number;
  contributors: DriftContributor[];
  goals: GoalProgress[];
  noteCount: number;
  computedAt: number;
};

const EMPTY_GOALS: GoalSet = {
  source: "/vault/goals.md",
  updated: "",
  owner: "",
  goals: [],
  nonGoals: [],
};

export function parseGoals(markdown: string): GoalSet {
  const lines = markdown.replace(/\r\n/g, "\n").split("\n");
  const goals: Goal[] = [];
  const nonGoals: string[] = [];
  let updated = "";
  let owner = "";
  let current: Goal | null = null;
  let section = "goals";

  for (const raw of lines) {
    const line = raw.trim();
    if (/^updated:\s*/i.test(line)) updated = line.replace(/^updated:\s*/i, "").trim();
    if (/^owner:\s*/i.test(line)) owner = line.replace(/^owner:\s*/i, "").trim();
    if (/^non-goals?:/i.test(line)) {
      section = "nonGoals";
      current = null;
      continue;
    }
    if (line.startsWith("## ")) {
      section = "goals";
      current = {
        id: slug(line.slice(3)) || `goal-${goals.length + 1}`,
        title: line.slice(3).trim(),
        project: "",
        owner: "",
        anchors: [],
        keyResults: [],
      };
      goals.push(current);
      continue;
    }
    if (section === "nonGoals") {
      const item = line.match(/^[-*]\s+(.*)$/);
      if (item) nonGoals.push(item[1].trim());
      continue;
    }
    if (!current) continue;
    const field = line.match(/^[-*]\s*([a-z][a-z ]*):\s*(.*)$/i);
    if (field) {
      const key = field[1].trim().toLowerCase();
      const value = field[2].trim();
      if (key === "id" && value) current.id = slug(value) || current.id;
      else if (key === "project") current.project = value;
      else if (key === "owner") current.owner = value;
      else if (key === "anchors") {
        current.anchors = value
          .split(",")
          .map((anchor) => anchor.trim().toLowerCase())
          .filter(Boolean);
      } else if (key === "kr" || key === "key result") {
        if (value) current.keyResults.push(value);
      }
      continue;
    }
    if (/^Goals?:/i.test(line)) continue;
  }

  return { ...EMPTY_GOALS, updated, owner, goals, nonGoals };
}

function slug(value: string): string {
  return value
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-|-$/g, "");
}

export async function loadGoals(signal?: AbortSignal): Promise<GoalSet> {
  const response = await fetch(baseUrl("/vault/goals.md"), { signal, cache: "no-store" });
  if (!response.ok) throw new Error(`Goals artifact returned ${response.status}.`);
  return parseGoals(await response.text());
}

function anchorsFor(goal: Goal): string[] {
  const derived = tokenize(`${goal.title} ${goal.project}`).filter((token) => token.length > 3);
  return [...new Set([...goal.anchors, ...derived])];
}

export function matchesGoal(note: Note, goal: Goal): boolean {
  const haystack = noteText(note).toLowerCase();
  return anchorsFor(goal).some((anchor) => anchor && haystack.includes(anchor));
}

export function goalProgress(notes: Note[], goals: GoalSet, now = Date.now()): GoalProgress[] {
  const active = notes.filter((note) => !note.path.startsWith("archive/"));
  return goals.goals.map((goal) => {
    const matched = active.filter((note) => matchesGoal(note, goal));
    const recent = matched.filter(
      (note) => now - updatedAt(note, now) <= 30 * 86_400_000,
    );
    const ages = matched.map((note) => (now - updatedAt(note, now)) / 86_400_000);
    return {
      goal,
      noteIds: matched.map((note) => note.id),
      recentIds: recent.map((note) => note.id),
      coverage: matched.length === 0 ? 0 : Math.round((recent.length / matched.length) * 100),
      lastTouchedDays: ages.length ? Math.round(Math.min(...ages)) : null,
      keyResults: goal.keyResults.length,
    };
  });
}

export type DriftOptions = { dueCount?: number; reviewActive?: number; now?: number };

export function computeDrift(notes: Note[], goals: GoalSet, options: DriftOptions = {}): DriftReport {
  const now = options.now ?? Date.now();
  const dueCount = Math.max(0, Math.round(options.dueCount ?? 0));
  const active = notes.filter((note) => !note.path.startsWith("archive/"));
  const contributors: DriftContributor[] = [];

  const inbox = active.filter((note) => note.inbox);
  const staleInbox = inbox.filter((note) => now - updatedAt(note, now) > 7 * 86_400_000);
  if (inbox.length > 0) {
    contributors.push({
      id: "inbox-backlog",
      label: "Captures still unfiled",
      weight: Math.min(24, inbox.length * 4),
      detail: `${inbox.length} in the inbox${staleInbox.length ? `, ${staleInbox.length} older than a week` : ""}. Unfiled captures are the cheapest signal to lose.`,
      noteIds: inbox.map((note) => note.id),
      suggestion: "Run one triage pass: pick a note, add three links, file it.",
    });
  }

  const linked = new Set(notes.flatMap((note) => note.links));
  const orphans = active.filter(
    (note) => !note.inbox && note.links.length === 0 && !linked.has(note.id),
  );
  if (orphans.length > 0) {
    contributors.push({
      id: "orphans",
      label: "Notes with no link either way",
      weight: Math.min(20, orphans.length * 4),
      detail: `${orphans.length} filed notes are isolated, so nothing will ever resurface them.`,
      noteIds: orphans.map((note) => note.id),
      suggestion: "Approve the librarian’s link proposals, or attach each orphan to its parent hub.",
    });
  }

  const goalsGrowth = goals.goals.length > 0;
  const offGoal = goalsGrowth
    ? active.filter((note) => {
        if (note.inbox || note.type === "router" || note.type === "skill") return false;
        if (now - updatedAt(note, now) > 45 * 86_400_000) return false;
        return !goals.goals.some((goal) => matchesGoal(note, goal));
      })
    : [];
  if (offGoal.length > 0) {
    contributors.push({
      id: "off-goal",
      label: "Recent notes no goal claims",
      weight: Math.min(24, offGoal.length * 3),
      detail: `${offGoal.length} recently touched notes match no goal anchor. Either a goal is missing or the work drifted.`,
      noteIds: offGoal.map((note) => note.id),
      suggestion: "Link each note to a goal, or add the goal the work actually serves.",
    });
  }

  const staleDecisions = active.filter(
    (note) =>
      note.type === "decision" &&
      note.links.length === 0 &&
      now - updatedAt(note, now) > 60 * 86_400_000,
  );
  if (staleDecisions.length > 0) {
    contributors.push({
      id: "stale-decisions",
      label: "Decisions without an evidence trail",
      weight: Math.min(12, staleDecisions.length * 5),
      detail: `${staleDecisions.length} decisions have no outgoing link, so their reasoning cannot be checked.`,
      noteIds: staleDecisions.map((note) => note.id),
      suggestion: "Add one receipt link per decision — the note that made the call necessary.",
    });
  }

  if (dueCount > 0) {
    contributors.push({
      id: "review-debt",
      label: "Review debt",
      weight: Math.min(24, dueCount * 1.5),
      detail: `${dueCount} notes are due for spaced recall. Recall debt turns strong notes into trivia.`,
      noteIds: [],
      suggestion: "Clear the review queue before capturing anything new.",
    });
  }

  const measured = options.reviewActive === undefined ? "ok" : options.reviewActive > 0 ? "ok" : "no-data";
  const penalty = contributors.reduce((sum, item) => sum + item.weight, 0);
  const score = measured === "no-data" ? 0 : Math.max(0, Math.min(100, 100 - penalty));
  return {
    score,
    band: measured === "no-data" ? "drifting" : score >= 75 ? "on-goal" : score >= 45 ? "drifting" : "off-goal",
    state: measured,
    dueCount,
    contributors: measured === "no-data" ? [] : contributors.sort((a, b) => b.weight - a.weight),
    goals: goalProgress(active, goals, now),
    noteCount: notes.length,
    computedAt: now,
  };
}

export function driftReason(report: DriftReport): string {
  if (report.state === "no-data") {
    return "No review schedule yet: open Review once and the drift score has something to measure.";
  }
  if (report.contributors.length === 0) return "Every note is filed, linked and inside a goal.";
  const top = report.contributors[0];
  return `${top.label}: ${top.detail}`;
}

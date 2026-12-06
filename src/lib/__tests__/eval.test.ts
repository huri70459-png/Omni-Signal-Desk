import { describe, expect, it } from "vitest";
import brainJson from "../../../public/brain.json";
import judgedJson from "../../../public/eval/judged-queries.json";
import baselineJson from "../../../public/eval/baseline.json";
import { buildSearchIndex, evaluateJudged, type JudgedQuery } from "../search";
import type { Note } from "../types";

type QueryScore = { ndcgAt5: number; recallAt5: number; recallAt10: number };
type Baseline = { overall: QueryScore; perQuery: Record<string, QueryScore> };

const GATES = { ndcgAt5: 0.9, recallAt5: 0.78, recallAt10: 0.9, maxDrop: 0.01 };

const notes = (brainJson as unknown as { notes: Note[] }).notes;
const judged = judgedJson as JudgedQuery[];
const baseline = baselineJson as Baseline;
const shuffled =
  (globalThis as { process?: { env?: Record<string, string | undefined> } }).process?.env
    ?.SIGNAL_EVAL_SHUFFLE === "1";

const labels = shuffled
  ? judged.map((item, i) => ({ ...item, relevant: judged[(i + 1) % judged.length].relevant }))
  : judged;

const index = buildSearchIndex(notes);
const report = evaluateJudged(index, notes, labels, 5);

function line(label: string, value: number, gate: number) {
  return `${label.padEnd(10)} ${value.toFixed(4)}  (gate ${gate.toFixed(2)})`;
}

describe("relevance eval gate", () => {
  it("prints the three metrics", () => {
    console.log("");
    console.log(`judged queries: ${report.queries}${shuffled ? "  [labels rotated by SIGNAL_EVAL_SHUFFLE]" : ""}`);
    console.log(line("nDCG@5", report.ndcgAt5, GATES.ndcgAt5));
    console.log(line("recall@5", report.recallAt5, GATES.recallAt5));
    console.log(line("recall@10", report.recallAt10, GATES.recallAt10));
    expect(report.queries).toBe(judged.length);
  });

  it("meets the nDCG@5, recall@5 and recall@10 gates", () => {
    expect(report.ndcgAt5).toBeGreaterThanOrEqual(GATES.ndcgAt5);
    expect(report.recallAt5).toBeGreaterThanOrEqual(GATES.recallAt5);
    expect(report.recallAt10).toBeGreaterThanOrEqual(GATES.recallAt10);
  });

  it("has no judged query more than 0.01 below its baseline score", () => {
    const regressions: string[] = [];
    for (const score of report.perQuery) {
      const base = baseline.perQuery[score.query];
      if (!base) {
        regressions.push(`${score.query}: no baseline entry`);
        continue;
      }
      const drops = (["ndcgAt5", "recallAt5", "recallAt10"] as const).filter(
        (key) => score[key] < base[key] - GATES.maxDrop,
      );
      if (drops.length > 0) {
        regressions.push(`${score.query}: ${drops.map((key) => `${key} ${score[key].toFixed(3)} < ${(base[key] - GATES.maxDrop).toFixed(3)}`).join(", ")}`);
      }
    }
    expect(regressions, regressions.join("\n")).toEqual([]);
  });
});

describe("judged set coverage", () => {
  it("keeps 60 queries including the P2-05 categories", () => {
    const hasEmpty = judged.some((item) => Object.keys(item.relevant).length === 0);
    const hasFilter = judged.some((item) => Array.isArray(item.types) && item.types.length > 0);
    const hasDevanagari = judged.some((item) => /[\u0900-\u097F]/.test(item.query));
    const hasAccent = judged.some((item) => /[^\x00-\x7F]/.test(item.query) && !/[\u0900-\u097F]/.test(item.query));
    const hasAcronym = judged.some((item) => /\b[A-Z]{2,}\b/.test(item.query));
    expect(judged.length).toBeGreaterThanOrEqual(60);
    expect({ hasEmpty, hasFilter, hasDevanagari, hasAccent, hasAcronym }).toEqual({
      hasEmpty: true,
      hasFilter: true,
      hasDevanagari: true,
      hasAccent: true,
      hasAcronym: true,
    });
    expect(Object.keys(baseline.perQuery).sort()).toEqual(judged.map((item) => item.query).sort());
  });
});

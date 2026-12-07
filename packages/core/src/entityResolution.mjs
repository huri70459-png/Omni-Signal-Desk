/**
 * Entity resolution: find near-duplicate memory nodes, ask the local model
 * whether they are the same entity, and merge the pair without losing edges.
 *
 * Candidate pairs are bounded by cosine distance in SQL (same type only), the
 * judge must answer YES in so many words, and a failed merge leaves both nodes
 * in place. A pair whose nodes are already gone — merged earlier in the same
 * run, or removed before the run — is skipped, never recorded. Every real merge
 * emits ENTITY_MERGED into the telemetry queue.
 */
import { emitTelemetryEvent } from "./memoryQueue.mjs";

export const DUPLICATE_DISTANCE = 0.15;
export const MAX_JUDGED_PAIRS = 5;

// Merging copies edges onto the kept node first; without the dedupe below the
// same relation would appear once per former duplicate. Shared with the
// operator-driven merge in graphMemory.mjs.
export const MERGE_STATEMENTS = (keepId, dropId) => [
  { sql: `UPDATE "MemoryEdge" SET "sourceId" = $1 WHERE "sourceId" = $2`, values: [keepId, dropId] },
  { sql: `UPDATE "MemoryEdge" SET "targetId" = $1 WHERE "targetId" = $2`, values: [keepId, dropId] },
  { sql: `DELETE FROM "MemoryEdge" WHERE "sourceId" = "targetId"`, values: [] },
  {
    sql: `DELETE FROM "MemoryEdge" a USING "MemoryEdge" b
          WHERE a.ctid > b.ctid AND a."sourceId" = b."sourceId"
            AND a."targetId" = b."targetId" AND a.relation = b.relation`,
    values: [],
  },
  { sql: `DELETE FROM "MemoryNode" WHERE id = $1`, values: [dropId] },
];

export function judgePrompt(pair) {
  const clip = (text) => String(text ?? "").replace(/\s+/g, " ").trim().slice(0, 300);
  return `You are an entity resolution judge for a knowledge graph.
Two memory nodes of type "${pair.keepType}" may describe the same real entity.

A: ${clip(pair.keepContent)}
B: ${clip(pair.dropContent)}

Answer on two lines: YES or NO, then one short reason.`;
}

export function parseVerdict(answer) {
  const text = String(answer ?? "").trim();
  if (!text) return { merge: false, reason: "the judge returned nothing" };
  const lines = text.split("\n").map((line) => line.trim()).filter(Boolean);
  const first = lines[0] || "";
  const match = first.match(/^\W*(yes|no)\b/i);
  if (!match) return { merge: false, reason: `the judge did not answer YES or NO: ${first.slice(0, 80)}` };
  const merge = match[1].toLowerCase() === "yes";
  const rest = first.slice(match[0].length).replace(/^[\s,.:;-]+/, "");
  const reason = (rest || lines.slice(1).join(" ")).trim().slice(0, 160);
  return { merge, reason: reason || (merge ? "same entity" : "different entities") };
}

export function createEntityResolver({
  prisma = null,
  chat,
  model = "system",
  threshold = DUPLICATE_DISTANCE,
  limit = MAX_JUDGED_PAIRS,
  emit = emitTelemetryEvent,
  now = Date.now,
} = {}) {
  async function candidates() {
    return prisma.$queryRaw`
      SELECT a.id AS "keepId", a.content AS "keepContent", a.type AS "keepType",
             b.id AS "dropId", b.content AS "dropContent", b.type AS "dropType",
             (a.embedding <=> b.embedding) AS "distance"
      FROM "MemoryNode" a
      JOIN "MemoryNode" b ON a.id < b.id AND a.type = b.type
      WHERE a.embedding IS NOT NULL AND b.embedding IS NOT NULL
        AND (a.embedding <=> b.embedding) < ${threshold}
      ORDER BY "distance" ASC
      LIMIT ${limit}
    `;
  }

  async function mergePair(pair) {
    if (pair.keepId === pair.dropId) throw new Error("refusing to merge a node into itself");
    // Both nodes are re-read here: the candidate list is fetched once per run, so
    // an earlier pair in the same run may already have merged one of them away.
    const [kept, dropped] = await Promise.all([
      prisma.memoryNode.findUnique({ where: { id: pair.keepId } }),
      prisma.memoryNode.findUnique({ where: { id: pair.dropId } }),
    ]);
    if (!kept || !dropped) throw new Error("both nodes must exist to merge them");
    const statements = MERGE_STATEMENTS(pair.keepId, pair.dropId);
    // One transaction, so a failure cannot leave half the edges moved. Without
    // it, each statement is awaited before the next one is even created.
    if (typeof prisma.$transaction === "function") {
      // The last statement is the node delete; anything but 1 row means the drop
      // node was already gone, so the merge must not be recorded as a success.
      const results = await prisma.$transaction(statements.map((s) => prisma.$executeRawUnsafe(s.sql, ...s.values)));
      if (Number(results[results.length - 1]) !== 1) throw new Error(`node ${pair.dropId} no longer exists`);
      return;
    }
    let removedRows = 0;
    for (const statement of statements) removedRows = await prisma.$executeRawUnsafe(statement.sql, ...statement.values);
    if (Number(removedRows) !== 1) throw new Error(`node ${pair.dropId} no longer exists`);
  }

  async function resolveDuplicateEntities() {
    if (!prisma) return { checked: 0, merged: [], skipped: [{ reason: "no database configured" }] };
    if (typeof chat !== "function") return { checked: 0, merged: [], skipped: [{ reason: "no judge model configured" }] };

    const pairs = await candidates();
    if (!Array.isArray(pairs) || pairs.length === 0) return { checked: 0, merged: [], skipped: [] };

    const merged = [];
    const skipped = [];
    const removed = new Set();
    for (const pair of pairs) {
      if (removed.has(pair.keepId) || removed.has(pair.dropId)) {
        skipped.push({ pair: [pair.keepId, pair.dropId], reason: "stale pair: a node was merged earlier in this run" });
        continue;
      }
      let verdict;
      try {
        verdict = parseVerdict(await chat(judgePrompt(pair)));
      } catch (error) {
        skipped.push({ pair: [pair.keepId, pair.dropId], reason: `judge failed: ${error?.message || String(error)}` });
        continue;
      }
      if (!verdict.merge) {
        skipped.push({ pair: [pair.keepId, pair.dropId], reason: verdict.reason });
        continue;
      }
      try {
        await mergePair(pair);
      } catch (error) {
        skipped.push({ pair: [pair.keepId, pair.dropId], reason: `merge failed: ${error?.message || String(error)}` });
        continue;
      }
      const record = {
        keptId: pair.keepId,
        mergedId: pair.dropId,
        type: pair.keepType,
        distance: Math.round(Number(pair.distance) * 1000) / 1000,
        reason: verdict.reason,
        model,
        timestamp: now(),
      };
      removed.add(pair.dropId);
      merged.push(record);
      emit({ type: "ENTITY_MERGED", payload: record });
    }
    return { checked: pairs.length, merged, skipped };
  }

  return { resolveDuplicateEntities };
}

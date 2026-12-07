import assert from "node:assert/strict";
import test from "node:test";
import {
  DUPLICATE_DISTANCE,
  createEntityResolver,
  judgePrompt,
  parseVerdict,
} from "../../packages/core/src/entityResolution.mjs";

const PAIR = {
  keepId: "n_old",
  keepContent: "Acme Inc — client since 2023",
  keepType: "Client",
  dropId: "n_new",
  dropContent: "Acme Incorporated",
  dropType: "Client",
  distance: 0.0712,
};

function fakePrisma(pairs = [PAIR]) {
  const calls = [];
  return {
    calls,
    $queryRaw: async (_strings, ...values) => {
      calls.push({ kind: "query", values });
      return pairs;
    },
    memoryNode: {
      findUnique: async ({ where }) => ({ id: where.id }),
    },
    $executeRawUnsafe: async (sql, ...values) => {
      calls.push({ kind: "exec", sql, values });
      return 1;
    },
  };
}

function resolverWith({ pairs, answer = "YES\nthe same company", prisma } = {}) {
  const emitted = [];
  const db = prisma === undefined ? fakePrisma(pairs) : prisma;
  const resolver = createEntityResolver({
    prisma: db,
    chat: async () => answer,
    model: "qwen3:8b",
    emit: (event) => emitted.push(event),
    now: () => 5_000,
  });
  return { resolver, db, emitted };
}

test("the judge only merges on an explicit YES", () => {
  assert.equal(parseVerdict("YES\nthe same company").merge, true);
  assert.equal(parseVerdict("yes, same entity").merge, true);
  assert.equal(parseVerdict("NO — two different firms").merge, false);
  assert.equal(parseVerdict("Maybe?").merge, false);
  assert.equal(parseVerdict("").merge, false);
});

test("the judge prompt carries both nodes, clipped", () => {
  const prompt = judgePrompt({ ...PAIR, keepContent: "x".repeat(500) });
  assert.match(prompt, /Acme Incorporated/);
  assert.match(prompt, /Client/);
  assert.ok(prompt.length < 900);
});

test("candidates are bounded by the distance threshold and the pair limit", async () => {
  const { resolver, db } = resolverWith({ pairs: [] });
  await resolver.resolveDuplicateEntities();
  const query = db.calls.find((call) => call.kind === "query");
  assert.deepEqual(query.values, [DUPLICATE_DISTANCE, 5]);
});

test("a YES merge moves both edge directions onto the kept node, then deletes the duplicate", async () => {
  const { resolver, db, emitted } = resolverWith();
  const result = await resolver.resolveDuplicateEntities();
  assert.equal(result.checked, 1);
  assert.equal(result.merged.length, 1);
  assert.equal(emitted[0].type, "ENTITY_MERGED");
  assert.equal(emitted[0].payload.keptId, "n_old");
  assert.equal(emitted[0].payload.mergedId, "n_new");
  assert.equal(emitted[0].payload.distance, 0.071);
  assert.equal(emitted[0].payload.model, "qwen3:8b");

  const execs = db.calls.filter((call) => call.kind === "exec");
  assert.match(execs[0].sql, /SET "sourceId" = \$1 WHERE "sourceId" = \$2/);
  assert.deepEqual(execs[0].values, ["n_old", "n_new"]);
  assert.match(execs[1].sql, /SET "targetId" = \$1 WHERE "targetId" = \$2/);
  assert.deepEqual(execs[1].values, ["n_old", "n_new"]);
  assert.equal(execs.some((call) => /"sourceId" = "targetId"/.test(call.sql)), true);
  assert.match(execs.at(-1).sql, /DELETE FROM "MemoryNode" WHERE id = \$1/);
  assert.deepEqual(execs.at(-1).values, ["n_new"]);
});

test("a merge runs as one transaction, and a failed one merges nothing", async () => {
  const batches = [];
  const prisma = {
    $queryRaw: async () => [PAIR],
    memoryNode: { findUnique: async ({ where }) => ({ id: where.id }) },
    $executeRawUnsafe: (sql, ...values) => ({ sql, values }),
    $transaction: async (statements) => {
      batches.push(statements);
      return statements.map(() => 1);
    },
  };
  const resolver = createEntityResolver({ prisma, chat: async () => "YES", emit: () => {} });
  const result = await resolver.resolveDuplicateEntities();
  assert.equal(batches.length, 1);
  assert.equal(batches[0].length, 5);
  assert.equal(result.merged.length, 1);

  const emitted = [];
  const failing = {
    $queryRaw: async () => [PAIR],
    memoryNode: { findUnique: async ({ where }) => ({ id: where.id }) },
    $executeRawUnsafe: (sql, ...values) => ({ sql, values }),
    $transaction: async () => {
      throw new Error("deadlock detected");
    },
  };
  const failed = createEntityResolver({ prisma: failing, chat: async () => "YES", emit: (e) => emitted.push(e) });
  const outcome = await failed.resolveDuplicateEntities();
  assert.equal(outcome.merged.length, 0);
  assert.match(outcome.skipped[0].reason, /merge failed: deadlock detected/);
  assert.equal(emitted.length, 0);
});

test("a NO leaves both nodes and both edge sets alone", async () => {
  const { resolver, db, emitted } = resolverWith({ answer: "NO\ndifferent companies" });
  const result = await resolver.resolveDuplicateEntities();
  assert.equal(result.merged.length, 0);
  assert.equal(result.skipped[0].reason, "different companies");
  assert.equal(db.calls.filter((call) => call.kind === "exec").length, 0);
  assert.equal(emitted.length, 0);
});

test("a judge or merge failure is skipped, never fatal", async () => {
  const failingChat = createEntityResolver({ prisma: fakePrisma(), chat: async () => { throw new Error("Ollama answered 500"); }, emit: () => {} });
  const judged = await failingChat.resolveDuplicateEntities();
  assert.equal(judged.merged.length, 0);
  assert.match(judged.skipped[0].reason, /judge failed: Ollama answered 500/);

  const failingMerge = {
    $queryRaw: async () => [PAIR],
    memoryNode: { findUnique: async ({ where }) => ({ id: where.id }) },
    $executeRawUnsafe: async () => {
      throw new Error("relation does not exist");
    },
  };
  const resolver = createEntityResolver({ prisma: failingMerge, chat: async () => "YES", emit: () => {} });
  const merged = await resolver.resolveDuplicateEntities();
  assert.equal(merged.merged.length, 0);
  assert.match(merged.skipped[0].reason, /merge failed/);
});

test("no database or no judge is reported, not crashed on", async () => {
  const noDb = createEntityResolver({ chat: async () => "YES" });
  assert.deepEqual((await noDb.resolveDuplicateEntities()).checked, 0);
  const noChat = createEntityResolver({ prisma: fakePrisma() });
  assert.match((await noChat.resolveDuplicateEntities()).skipped[0].reason, /no judge model/);
});

// Stale-pair fakes: an in-memory store honouring Prisma's return contract —
// $executeRawUnsafe resolves to an affected-row count, $transaction(array) to the
// array of counts. Not atomic (atomicity is Prisma's job); no test below
// exercises mid-merge rollback.
function graphFake({ nodes, edges = [], pairs }) {
  const state = {
    nodes: new Map(nodes.map((n) => [n.id, { ...n }])),
    edges: edges.map((e) => ({ ...e })),
  };
  const assertNode = (id) => {
    if (!state.nodes.has(id)) throw new Error(`FK violation: no MemoryNode ${id}`);
  };
  return {
    state,
    memoryNode: { findUnique: async ({ where }) => state.nodes.get(where.id) ?? null },
    $queryRaw: async () => pairs,
    $executeRawUnsafe: async (sql, ...values) => {
      if (sql.startsWith('UPDATE "MemoryEdge" SET "sourceId"')) {
        const [keep, drop] = values;
        const hit = state.edges.filter((e) => e.sourceId === drop);
        if (hit.length) assertNode(keep);
        hit.forEach((e) => { e.sourceId = keep; });
        return hit.length;
      }
      if (sql.startsWith('UPDATE "MemoryEdge" SET "targetId"')) {
        const [keep, drop] = values;
        const hit = state.edges.filter((e) => e.targetId === drop);
        if (hit.length) assertNode(keep);
        hit.forEach((e) => { e.targetId = keep; });
        return hit.length;
      }
      if (sql.includes('WHERE "sourceId" = "targetId"')) {
        const before = state.edges.length;
        state.edges = state.edges.filter((e) => e.sourceId !== e.targetId);
        return before - state.edges.length;
      }
      if (sql.includes("a.ctid > b.ctid")) {
        const seen = new Set();
        const kept = [];
        let removed = 0;
        for (const e of state.edges) {
          const key = `${e.sourceId}|${e.targetId}|${e.relation}`;
          if (seen.has(key)) { removed += 1; continue; }
          seen.add(key);
          kept.push(e);
        }
        state.edges = kept;
        return removed;
      }
      if (sql.startsWith('DELETE FROM "MemoryNode"')) {
        return state.nodes.delete(values[0]) ? 1 : 0;
      }
      throw new Error(`unexpected SQL: ${sql}`);
    },
    $transaction: async (ops) => Promise.all(ops),
  };
}

const stalePair = (keepId, dropId) => ({
  keepId, keepContent: keepId, keepType: "Concept",
  dropId, dropContent: dropId, dropType: "Concept",
  distance: 0.05,
});

const staleResolver = (prisma, events) =>
  createEntityResolver({ prisma, chat: async () => "YES\nsame entity", emit: (e) => events.push(e), now: () => 1_700_000_000_000 });

test("stale drop in-run: no phantom merge, one skip, one event", async () => {
  const prisma = graphFake({ nodes: [{ id: "a" }, { id: "b" }, { id: "c" }], pairs: [stalePair("a", "c"), stalePair("b", "c")] });
  const events = [];
  const result = await staleResolver(prisma, events).resolveDuplicateEntities();
  assert.equal(result.merged.length, 1);
  assert.equal(events.length, 1);
  assert.ok(result.skipped.some((s) => /stale/.test(s.reason)));
  assert.equal(prisma.state.nodes.has("c"), false);
  assert.equal(prisma.state.nodes.has("b"), true);
});

test("stale keep in-run with isolated drop: node c survives (data-loss pin)", async () => {
  const prisma = graphFake({ nodes: [{ id: "a" }, { id: "b" }, { id: "c" }], pairs: [stalePair("a", "b"), stalePair("b", "c")] });
  const events = [];
  const result = await staleResolver(prisma, events).resolveDuplicateEntities();
  assert.equal(result.merged.length, 1);
  assert.equal(prisma.state.nodes.has("c"), true);
  assert.ok(result.skipped.some((s) => /stale/.test(s.reason)));
});

test("cross-run drop gone: affected-rows guard records a skip, emits nothing", async () => {
  const prisma = graphFake({ nodes: [{ id: "a" }], pairs: [stalePair("a", "b")] });
  const events = [];
  const result = await staleResolver(prisma, events).resolveDuplicateEntities();
  assert.equal(result.merged.length, 0);
  assert.equal(events.length, 0);
  assert.ok(result.skipped.some((s) => /no longer exists|must exist/.test(s.reason)));
});

test("cross-run keep gone with isolated drop: pre-check saves the drop node", async () => {
  const prisma = graphFake({ nodes: [{ id: "b" }], pairs: [stalePair("a", "b")] });
  const events = [];
  const result = await staleResolver(prisma, events).resolveDuplicateEntities();
  assert.equal(result.merged.length, 0);
  assert.equal(prisma.state.nodes.has("b"), true);
  assert.ok(result.skipped.some((s) => /must exist/.test(s.reason)));
});

test("regression: a live pair still merges, re-routes edges, emits once", async () => {
  const prisma = graphFake({
    nodes: [{ id: "a" }, { id: "b" }, { id: "c" }],
    edges: [{ id: "e1", sourceId: "b", targetId: "c", relation: "RELATED_TO" }],
    pairs: [stalePair("a", "b")],
  });
  const events = [];
  const result = await staleResolver(prisma, events).resolveDuplicateEntities();
  assert.equal(result.merged.length, 1);
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "ENTITY_MERGED");
  assert.equal(events[0].payload.keptId, "a");
  assert.equal(prisma.state.edges[0].sourceId, "a");
  assert.equal(prisma.state.nodes.has("b"), false);
});

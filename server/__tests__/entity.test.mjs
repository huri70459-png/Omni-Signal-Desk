import assert from "node:assert/strict";
import test from "node:test";
import {
  DUPLICATE_DISTANCE,
  createEntityResolver,
  judgePrompt,
  parseVerdict,
} from "../entityResolution.mjs";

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
    $executeRawUnsafe: (sql, ...values) => ({ sql, values }),
    $transaction: async (statements) => {
      batches.push(statements);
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

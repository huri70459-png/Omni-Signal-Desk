import assert from "node:assert/strict";
import test from "node:test";
import { createMemory } from "../../packages/core/src/graphMemory.mjs";
import {
  createTelemetryCursor,
  drainMemoryEvents,
  emitMemoryEvent,
  memoryEventQueue,
  telemetryHeadSeq,
} from "../../packages/core/src/memoryQueue.mjs";

function fakePrisma(nodes, edges = []) {
  return {
    $queryRaw: async () => nodes,
    $executeRaw: async () => 1,
    memoryEdge: { findMany: async () => edges },
  };
}

const embedResponse = (dims = 768) => ({
  ok: true,
  json: async () => ({ embedding: Array.from({ length: dims }, (_, i) => (i === 0 ? 1 : 0)) }),
});

test("recall returns the nearest node with its graph relation and emits one event", async () => {
  drainMemoryEvents();
  const memory = createMemory({
    prisma: fakePrisma(
      [{ id: "n1", content: "Omni signal deck uses Prisma and pgvector", type: "Architecture" }],
      [{ relation: "USES_TECH" }],
    ),
    ollamaUrl: "http://127.0.0.1:11434",
  });
  const original = globalThis.fetch;
  globalThis.fetch = async () => embedResponse();
  try {
    const recalled = await memory.recallMemory("how does the deck store memory?");
    assert.equal(recalled.primaryNode.id, "n1");
    assert.equal(recalled.connections[0].relation, "USES_TECH");
  } finally {
    globalThis.fetch = original;
  }
  const events = drainMemoryEvents();
  assert.equal(events.length, 1);
  assert.equal(events[0].type, "GRAPH_MEMORY_RECALL");
  assert.equal(events[0].payload.relation, "USES_TECH");
});

test("recall without a database is null and emits nothing", async () => {
  drainMemoryEvents();
  const memory = createMemory({ prisma: null, ollamaUrl: "http://127.0.0.1:11434" });
  assert.equal(await memory.recallMemory("anything"), null);
  assert.equal(drainMemoryEvents().length, 0);
});

test("recall rejects an embedding that is empty or non-numeric", async () => {
  const memory = createMemory({ prisma: fakePrisma([]), ollamaUrl: "http://127.0.0.1:11434" });
  const original = globalThis.fetch;
  try {
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ embedding: [] }) });
    await assert.rejects(() => memory.recallMemory("q"), /no usable embedding/);
    globalThis.fetch = async () => ({ ok: true, json: async () => ({ embedding: ["x", null] }) });
    await assert.rejects(() => memory.recallMemory("q"), /no usable embedding/);
  } finally {
    globalThis.fetch = original;
  }
});

test("write-back stores the run and emits one event", async () => {
  drainMemoryEvents();
  let inserted = 0;
  const prisma = {
    $executeRaw: async () => {
      inserted += 1;
      return 1;
    },
  };
  const memory = createMemory({ prisma, ollamaUrl: "http://127.0.0.1:11434" });
  const original = globalThis.fetch;
  globalThis.fetch = async () => embedResponse();
  try {
    const result = await memory.writeBackToMemory("Successfully completed task: ship it", "TaskResult");
    assert.match(result.id, /^m_[0-9a-f]{16}$/);
  } finally {
    globalThis.fetch = original;
  }
  assert.equal(inserted, 1);
  const events = drainMemoryEvents();
  assert.equal(events[0].type, "GRAPH_MEMORY_WRITEBACK");
});

test("the queue keeps at most 50 events and drains everything", () => {
  memoryEventQueue.length = 0;
  for (let i = 0; i < 60; i += 1) emitMemoryEvent({ type: "GRAPH_MEMORY_RECALL", payload: { i } });
  assert.equal(memoryEventQueue.length, 50);
  const drained = drainMemoryEvents();
  assert.equal(drained.length, 50);
  assert.equal(drained[0].payload.i, 10);
  assert.equal(drainMemoryEvents().length, 0);
});

test("two streams each receive the same event (regression: a shared drain gave it to one)", () => {
  memoryEventQueue.length = 0;
  const firstTab = createTelemetryCursor();
  const secondTab = createTelemetryCursor();
  emitMemoryEvent({ type: "GRAPH_NODES_MERGED", payload: { nodes: 2 } });
  const first = firstTab();
  const second = secondTab();
  assert.deepEqual(
    first.map((e) => e.type),
    ["GRAPH_NODES_MERGED"],
  );
  assert.deepEqual(
    second.map((e) => e.type),
    ["GRAPH_NODES_MERGED"],
  );
  assert.equal(first[0].seq, second[0].seq);
  assert.equal(firstTab().length, 0, "a stream must not repeat what it already delivered");
  assert.equal(secondTab().length, 0);
});

test("a stream only receives events emitted after it connected", () => {
  memoryEventQueue.length = 0;
  emitMemoryEvent({ type: "GRAPH_MEMORY_RECALL", payload: { stale: true } });
  const lateTab = createTelemetryCursor();
  assert.equal(lateTab().length, 0);
  emitMemoryEvent({ type: "GRAPH_MEMORY_WRITEBACK", payload: { fresh: true } });
  assert.deepEqual(
    lateTab().map((e) => e.payload.fresh),
    [true],
  );
});

test("a slow stream advances past events the 50-event cap trimmed away", () => {
  memoryEventQueue.length = 0;
  const slowTab = createTelemetryCursor();
  for (let i = 0; i < 60; i += 1) emitMemoryEvent({ type: "GRAPH_MEMORY_RECALL", payload: { i } });
  const pending = slowTab();
  assert.equal(pending.length, 50);
  assert.equal(pending[0].payload.i, 10);
  assert.equal(pending[pending.length - 1].seq, telemetryHeadSeq());
  assert.equal(slowTab().length, 0);
});

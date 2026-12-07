import assert from "node:assert/strict";
import test from "node:test";
import { createMemory } from "../../packages/core/src/graphMemory.mjs";
import { MERGE_STATEMENTS } from "../../packages/core/src/entityResolution.mjs";

/** Fake Prisma client: real memoryNode/memoryEdge models over Maps, with the
 *  raw-SQL merge statements simulated so the shared MERGE_STATEMENTS path is
 *  exercised end to end without a Postgres instance. */
function fakePrisma() {
  const nodes = new Map();
  const edges = new Map();
  let seq = 0;
  const removeIncident = (id) => {
    for (const [edgeId, edge] of edges) {
      if (edge.sourceId === id || edge.targetId === id) edges.delete(edgeId);
    }
  };
  const nodeModel = {
    async findUnique({ where }) {
      return nodes.get(where.id) ?? null;
    },
    async findMany({ take }) {
      return [...nodes.values()]
        .sort((a, b) => (b.createdAt ?? 0) - (a.createdAt ?? 0))
        .slice(0, take)
        .map((n) => ({ ...n }));
    },
    async deleteMany({ where }) {
      if (!nodes.has(where.id)) return { count: 0 };
      nodes.delete(where.id);
      removeIncident(where.id);
      return { count: 1 };
    },
  };
  const edgeModel = {
    async count({ where }) {
      let n = 0;
      for (const edge of edges.values()) {
        if (where.OR.some((c) => (c.sourceId ? edge.sourceId === c.sourceId : edge.targetId === c.targetId))) n += 1;
      }
      return n;
    },
    async findMany(args) {
      const { where, include, take, orderBy } = args;
      let out = [];
      if (where?.OR) {
        for (const edge of edges.values()) {
          if (where.OR.some((c) => (c.sourceId ? edge.sourceId === c.sourceId : edge.targetId === c.targetId))) {
            out.push({
              ...edge,
              source: include?.source ? nodes.get(edge.sourceId) : undefined,
              target: include?.target ? nodes.get(edge.targetId) : undefined,
            });
          }
        }
      } else {
        for (const edge of edges.values()) out.push({ ...edge });
      }
      if (orderBy?.createdAt === "asc") out = out.sort((a, b) => (a.createdAt ?? 0) - (b.createdAt ?? 0));
      return out.slice(0, take ?? out.length);
    },
    async upsert({ where, update, create }) {
      if (edges.has(where.id)) {
        edges.set(where.id, { ...edges.get(where.id), ...update });
        return edges.get(where.id);
      }
      edges.set(create.id, { ...create });
      return edges.get(create.id);
    },
  };
  const prisma = {
    nodes,
    edges,
    memoryNode: nodeModel,
    memoryEdge: edgeModel,
    $queryRaw: async () => [],
    $executeRaw: async () => 0,
    $executeRawUnsafe: async (sql, ...values) => {
      // Simulate the shared merge statements against the Maps.
      if (/UPDATE "MemoryEdge" SET "sourceId"/.test(sql)) {
        for (const edge of edges.values()) if (edge.sourceId === values[1]) edge.sourceId = values[0];
        return 1;
      }
      if (/UPDATE "MemoryEdge" SET "targetId"/.test(sql)) {
        for (const edge of edges.values()) if (edge.targetId === values[1]) edge.targetId = values[0];
        return 1;
      }
      if (/DELETE FROM "MemoryEdge" WHERE "sourceId" = "targetId"/.test(sql)) {
        for (const [id, edge] of edges) if (edge.sourceId === edge.targetId) edges.delete(id);
        return 1;
      }
      if (/DELETE FROM "MemoryEdge" a USING "MemoryEdge" b/.test(sql)) return 0;
      if (/DELETE FROM "MemoryNode" WHERE id/.test(sql)) {
        return nodes.delete(values[0]) ? 1 : 0;
      }
      return 0;
    },
    $transaction: async (promises) => Promise.all(promises),
    nextId: () => `n${++seq}`,
  };
  return prisma;
}

function memoryWith(emit = () => {}) {
  const prisma = fakePrisma();
  const memory = createMemory({ prisma, emit, adminEmit: emit });
  return { prisma, memory };
}

test("loadGraph returns nodes and edges with createdAt and honours no-db", async () => {
  const disabled = createMemory({ prisma: null });
  assert.deepEqual(await disabled.loadGraph(), { nodes: [], edges: [], prisma: false });

  const { prisma, memory } = memoryWith();
  prisma.nodes.set("n1", { id: "n1", content: "A", type: "client", createdAt: 1 });
  prisma.nodes.set("n2", { id: "n2", content: "B", type: "client", createdAt: 2 });
  prisma.edges.set("e1", { id: "e1", sourceId: "n1", targetId: "n2", relation: "RELATED_TO", weight: 1, createdAt: 3 });
  const graph = await memory.loadGraph();
  assert.equal(graph.prisma, true);
  assert.equal(graph.nodes.length, 2);
  assert.equal(graph.edges.length, 1);
  assert.equal(graph.edges[0].createdAt, 3);
});

test("deleteNode removes the node, reports removed edge count, and 404s unknown ids", async () => {
  const { prisma, memory } = memoryWith();
  prisma.nodes.set("n1", { id: "n1", content: "A", type: "client" });
  prisma.nodes.set("n2", { id: "n2", content: "B", type: "client" });
  prisma.edges.set("e1", { id: "e1", sourceId: "n1", targetId: "n2", relation: "RELATED_TO", weight: 1 });
  const result = await memory.deleteNode("n1");
  assert.deepEqual(result, { id: "n1", edgesRemoved: 1 });
  assert.equal(prisma.nodes.has("n1"), false);
  assert.equal(prisma.edges.has("e1"), false);
  await assert.rejects(() => memory.deleteNode("missing"), /no memory node missing/);
});

test("mergeNodes keeps one node, moves its edges, and refuses self-merge or missing nodes", async () => {
  const { prisma, memory } = memoryWith();
  prisma.nodes.set("keep", { id: "keep", content: "Same", type: "client" });
  prisma.nodes.set("drop", { id: "drop", content: "Same Ltd", type: "client" });
  prisma.nodes.set("other", { id: "other", content: "Other", type: "client" });
  prisma.edges.set("e1", { id: "e1", sourceId: "drop", targetId: "other", relation: "RELATED_TO", weight: 1 });
  prisma.edges.set("e2", { id: "e2", sourceId: "other", targetId: "drop", relation: "RELATED_TO", weight: 1 });
  const result = await memory.mergeNodes("keep", "drop");
  assert.deepEqual(result, { keptId: "keep", droppedId: "drop" });
  assert.equal(prisma.nodes.has("drop"), false);
  assert.equal(prisma.nodes.has("keep"), true);
  // Both former edges now attach to keep, pointing at other.
  assert.equal(prisma.edges.size, 2);
  for (const edge of prisma.edges.values()) {
    assert.ok(edge.sourceId === "keep" || edge.targetId === "keep");
    assert.equal(edge.sourceId === "drop" || edge.targetId === "drop", false);
  }
  await assert.rejects(() => memory.mergeNodes("x", "x"), /itself/);
  await assert.rejects(() => memory.mergeNodes("keep", "ghost"), /must exist/);
});

test("expandNode returns the node, its neighbours and connecting edges", async () => {
  const { prisma, memory } = memoryWith();
  prisma.nodes.set("n1", { id: "n1", content: "A", type: "client", createdAt: 1 });
  prisma.nodes.set("n2", { id: "n2", content: "B", type: "decision", createdAt: 2 });
  prisma.edges.set("e1", { id: "e1", sourceId: "n1", targetId: "n2", relation: "RELATED_TO", weight: 1 });
  const expanded = await memory.expandNode("n1");
  assert.equal(expanded.node.id, "n1");
  assert.deepEqual(expanded.neighbours.map((n) => n.id), ["n2"]);
  assert.equal(expanded.edges.length, 1);
  await assert.rejects(() => memory.expandNode("ghost"), /no memory node ghost/);
});

test("linkNodes upserts one edge per triple, normalises the relation and validates", async () => {
  const events = [];
  const { prisma, memory } = memoryWith((event) => events.push(event));
  prisma.nodes.set("n1", { id: "n1", content: "A", type: "client" });
  prisma.nodes.set("n2", { id: "n2", content: "B", type: "client" });
  const edge = await memory.linkNodes("n1", "n2", "uses tech", 2);
  assert.equal(edge.relation, "USES_TECH");
  assert.equal(edge.weight, 2);
  // A second link on the same triple upserts instead of duplicating.
  await memory.linkNodes("n1", "n2", "USES_TECH", 5);
  assert.equal(prisma.edges.size, 1);
  assert.equal(events.filter((e) => e.type === "GRAPH_EDGE_CREATED").length, 2);
  await assert.rejects(() => memory.linkNodes("n1", "n1"), /itself/);
  await assert.rejects(() => memory.linkNodes("n1", "ghost"), /must exist/);
  await assert.rejects(() => memory.linkNodes("n1", "n2", "   "), /relation/);
});

test("the shared merge statement set is unchanged: five statements ending in the node delete", () => {
  const statements = MERGE_STATEMENTS("keep", "drop");
  assert.equal(statements.length, 5);
  assert.match(statements[0].sql, /SET "sourceId" = \$1 WHERE "sourceId" = \$2/);
  assert.match(statements.at(-1).sql, /DELETE FROM "MemoryNode" WHERE id = \$1/);
});

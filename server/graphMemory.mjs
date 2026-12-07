/**
 * Hybrid retrieval (vector search + graph traversal) and run-to-memory
 * write-back for the orchestrator.
 *
 * The schema is Prisma's MemoryNode / MemoryEdge with a pgvector(768) column
 * (prisma/schema.prisma). Embeddings come from Ollama's nomic-embed-text, so a
 * missing database or model surfaces as a null recall / skipped write-back
 * instead of invented context.
 */
import { createHash } from "node:crypto";
import { emitMemoryEvent, emitTelemetryEvent } from "./memoryQueue.mjs";
import { MERGE_STATEMENTS } from "./entityResolution.mjs";

export const EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || "nomic-embed-text";

async function getEmbedding(text, { ollamaUrl, fetchImpl = fetch, timeoutMs = 4000 } = {}) {
  const response = await fetchImpl(`${String(ollamaUrl).replace(/\/$/, "")}/api/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    signal: AbortSignal.timeout(timeoutMs),
    body: JSON.stringify({ model: EMBED_MODEL, prompt: text }),
  });
  if (!response.ok) throw new Error(`Ollama embeddings answered ${response.status}`);
  const data = await response.json();
  const embedding = data.embedding;
  if (!Array.isArray(embedding) || embedding.length === 0 || !embedding.every(Number.isFinite)) {
    throw new Error("Ollama returned no usable embedding");
  }
  return embedding;
}

export function createMemory({ prisma, ollamaUrl, emit = emitMemoryEvent, adminEmit = emitTelemetryEvent } = {}) {
  async function recallMemory(query) {
    if (!prisma) return null;
    const queryEmbedding = await getEmbedding(query, { ollamaUrl });
    const vector = `[${queryEmbedding.join(",")}]`;

    const nodes = await prisma.$queryRaw`
      SELECT id, content, type
      FROM "MemoryNode"
      WHERE embedding IS NOT NULL
      ORDER BY embedding <=> ${vector}::vector
      LIMIT 3
    `;
    if (!Array.isArray(nodes) || nodes.length === 0) return null;

    const primaryNode = nodes[0];
    const connections = await prisma.memoryEdge.findMany({
      where: { sourceId: primaryNode.id },
      include: { target: true },
    });

    emit({
      type: "GRAPH_MEMORY_RECALL",
      payload: {
        entity: `${String(primaryNode.content).slice(0, 40)}...`,
        relation: connections.length > 0 ? connections[0].relation : "ISOLATED",
        model: EMBED_MODEL,
        timestamp: Date.now(),
      },
    });
    return { primaryNode, connections };
  }

  async function writeBackToMemory(content, type, relations = []) {
    if (!prisma) return null;
    const embedding = await getEmbedding(content, { ollamaUrl });
    const vector = `[${embedding.join(",")}]`;
    const id = `m_${createHash("sha1").update(`${type}:${content}`).digest("hex").slice(0, 16)}`;

    await prisma.$executeRaw`
      INSERT INTO "MemoryNode" (id, content, type, embedding, "createdAt")
      VALUES (${id}, ${content}, ${type}, ${vector}::vector, NOW())
      ON CONFLICT (id) DO NOTHING
    `;
    for (const relation of relations) {
      await prisma.$executeRaw`
        INSERT INTO "MemoryEdge" (id, "sourceId", "targetId", relation, weight)
        VALUES (${`e_${createHash("sha1").update(`${id}:${relation.targetId}:${relation.relation}`).digest("hex").slice(0, 16)}`}, ${id}, ${relation.targetId}, ${relation.relation}, ${relation.weight ?? 1})
        ON CONFLICT (id) DO NOTHING
      `;
    }

    emit({
      type: "GRAPH_MEMORY_WRITEBACK",
      payload: {
        entity: `${content.slice(0, 40)}...`,
        model: "System",
        timestamp: Date.now(),
      },
    });
    return { id };
  }

  // ---- Interactive graph administration (right-click actions) ----
  // The whole graph with the timestamps temporal playback filters on. Bounded
  // so a grown database cannot stall the dashboard on one request.
  async function loadGraph(limit = 2_000) {
    if (!prisma) return { nodes: [], edges: [], prisma: false };
    const bounded = Math.max(1, Math.min(10_000, Math.floor(Number(limit) || 2_000)));
    const nodes = await prisma.memoryNode.findMany({
      orderBy: { createdAt: "desc" },
      take: bounded,
      select: { id: true, content: true, type: true, createdAt: true },
    });
    const nodeIds = new Set(nodes.map((n) => n.id));
    const edges = await prisma.memoryEdge.findMany({
      orderBy: { createdAt: "asc" },
      take: bounded * 4,
      select: { id: true, sourceId: true, targetId: true, relation: true, weight: true, createdAt: true },
    });
    // Only edges whose both ends made the node bound.
    const visible = edges.filter((e) => nodeIds.has(e.sourceId) && nodeIds.has(e.targetId));
    return { nodes, edges: visible, prisma: true };
  }

  async function deleteNode(id) {
    if (!prisma) throw new Error("no database configured");
    const edges = await prisma.memoryEdge.count({
      where: { OR: [{ sourceId: id }, { targetId: id }] },
    });
    // Edges carry onDelete: Cascade, so one delete clears the incident edges.
    const deleted = await prisma.memoryNode.deleteMany({ where: { id } });
    if (deleted.count === 0) throw new Error(`no memory node ${id}`);
    adminEmit({ type: "GRAPH_NODE_DELETED", payload: { id, edgesRemoved: edges, timestamp: Date.now() } });
    return { id, edgesRemoved: edges };
  }

  async function mergeNodes(keepId, dropId) {
    if (!prisma) throw new Error("no database configured");
    if (keepId === dropId) throw new Error("refusing to merge a node into itself");
    const kept = await prisma.memoryNode.findUnique({ where: { id: keepId } });
    const dropped = await prisma.memoryNode.findUnique({ where: { id: dropId } });
    if (!kept || !dropped) throw new Error("both nodes must exist to merge them");
    const statements = MERGE_STATEMENTS(keepId, dropId);
    if (typeof prisma.$transaction === "function") {
      await prisma.$transaction(statements.map((s) => prisma.$executeRawUnsafe(s.sql, ...s.values)));
    } else {
      for (const statement of statements) await prisma.$executeRawUnsafe(statement.sql, ...statement.values);
    }
    adminEmit({
      type: "GRAPH_NODES_MERGED",
      payload: { keptId: keepId, droppedId: dropId, timestamp: Date.now() },
    });
    return { keptId: keepId, droppedId: dropId };
  }

  async function expandNode(id) {
    if (!prisma) throw new Error("no database configured");
    const node = await prisma.memoryNode.findUnique({ where: { id } });
    if (!node) throw new Error(`no memory node ${id}`);
    const connections = await prisma.memoryEdge.findMany({
      where: { OR: [{ sourceId: id }, { targetId: id }] },
      include: { source: true, target: true },
      take: 200,
    });
    const neighbours = new Map();
    for (const edge of connections) {
      const other = edge.sourceId === id ? edge.target : edge.source;
      if (other && !neighbours.has(other.id)) neighbours.set(other.id, { id: other.id, content: other.content, type: other.type, createdAt: other.createdAt });
    }
    return { node, neighbours: [...neighbours.values()], edges: connections };
  }

  async function linkNodes(sourceId, targetId, relation = "RELATED_TO", weight = 1) {
    if (!prisma) throw new Error("no database configured");
    if (sourceId === targetId) throw new Error("refusing to link a node to itself");
    const clean = String(relation ?? "")
      .toUpperCase()
      .replace(/[^A-Za-z0-9]+/g, "_")
      .replace(/^_+|_+$/g, "");
    if (!clean) throw new Error("relation must contain letters, digits or underscores");
    const [source, target] = await Promise.all([
      prisma.memoryNode.findUnique({ where: { id: sourceId } }),
      prisma.memoryNode.findUnique({ where: { id: targetId } }),
    ]);
    if (!source || !target) throw new Error("both nodes must exist to link them");
    const id = `e_${createHash("sha1").update(`${sourceId}:${targetId}:${clean}`).digest("hex").slice(0, 16)}`;
    const edge = await prisma.memoryEdge.upsert({
      where: { id },
      update: { weight: Number(weight) || 1 },
      create: { id, sourceId, targetId, relation: clean, weight: Number(weight) || 1 },
    });
    adminEmit({ type: "GRAPH_EDGE_CREATED", payload: { id: edge.id, sourceId, targetId, relation: clean, timestamp: Date.now() } });
    return edge;
  }

  return { recallMemory, writeBackToMemory, loadGraph, deleteNode, mergeNodes, expandNode, linkNodes };
}

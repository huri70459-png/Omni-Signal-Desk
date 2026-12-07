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
import { emitMemoryEvent } from "./memoryQueue.mjs";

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
  if (!Array.isArray(embedding) || embedding.length !== 768) {
    throw new Error(`expected a 768-dimension embedding, got ${Array.isArray(embedding) ? embedding.length : typeof embedding}`);
  }
  return embedding;
}

export function createMemory({ prisma, ollamaUrl, emit = emitMemoryEvent } = {}) {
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

  return { recallMemory, writeBackToMemory };
}

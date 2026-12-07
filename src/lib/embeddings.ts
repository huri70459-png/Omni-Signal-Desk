import { hashString, tokenize } from "./text";

/**
 * Embedding providers.
 *
 * The default is a deterministic hashed n-gram embedding: no network, no key,
 * and stable across reloads. A gateway provider is opt-in — it proxies to the
 * librarian sidecar, which in turn calls Ollama's embedding endpoint. It stays
 * off unless `loadGatewayProvider` gets a vector back and the eval shows a gain
 * (see PLAN P2-06), because a remote provider that scores worse is pure cost.
 */

export const EMBED_DIM = 1024;

export type EmbeddingProvider = {
  id: string;
  dim: number;
  embed(text: string): Float32Array;
};

export type AsyncEmbeddingProvider = {
  id: string;
  dim: number;
  embed(text: string): Promise<Float32Array>;
  /** Query-time embedding when the caller cannot await (the search path is sync). */
  embedSync?(text: string): Float32Array;
};

export function normaliseVector(vector: Float32Array): Float32Array {
  let norm = 0;
  for (let i = 0; i < vector.length; i += 1) norm += vector[i] * vector[i];
  norm = Math.sqrt(norm) || 1;
  for (let i = 0; i < vector.length; i += 1) vector[i] /= norm;
  return vector;
}

export function hashedEmbed(text: string, dim = EMBED_DIM): Float32Array {
  const vector = new Float32Array(dim);
  const words = tokenize(text);
  const add = (token: string, weight: number) => {
    const h = hashString(token);
    const index = h % dim;
    const sign = (h >>> 31) === 0 ? 1 : -1;
    vector[index] += sign * weight;
  };
  for (let i = 0; i < words.length; i += 1) {
    add(words[i], 1);
    if (i + 1 < words.length) add(`${words[i]}_${words[i + 1]}`, 0.6);
  }
  return normaliseVector(vector);
}

export const hashedProvider: EmbeddingProvider = {
  id: `hashed-${EMBED_DIM}`,
  dim: EMBED_DIM,
  embed: (text) => hashedEmbed(text, EMBED_DIM),
};

type GatewayOptions = {
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
};

async function postEmbed(
  baseUrl: string,
  text: string,
  fetchImpl: typeof fetch,
  timeoutMs: number,
): Promise<{ vector: Float32Array; model: string }> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const response = await fetchImpl(`${baseUrl.replace(/\/$/, "")}/embed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      body: JSON.stringify({ text }),
      signal: controller.signal,
    });
    if (!response.ok) throw new Error(`gateway /embed answered ${response.status}`);
    const data = (await response.json()) as { vector?: unknown; model?: unknown };
    if (!Array.isArray(data.vector) || data.vector.length === 0) {
      throw new Error("gateway /embed returned no vector");
    }
    const vector = Float32Array.from(data.vector.map((value) => Number(value) || 0));
    return { vector: normaliseVector(vector), model: String(data.model || "unknown") };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * Probe the gateway for a working embedding provider. Any refusal, timeout,
 * missing model or malformed vector returns null so the caller keeps the
 * hashed provider — the local index must never depend on the network.
 */
export async function loadGatewayProvider(
  baseUrl: string,
  options: GatewayOptions = {},
): Promise<AsyncEmbeddingProvider | null> {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 1500;
  try {
    const probe = await postEmbed(baseUrl, "probe", fetchImpl, timeoutMs);
    if (probe.vector.length < 8) return null;
    return {
      id: `gateway:${probe.model}:${probe.vector.length}`,
      dim: probe.vector.length,
      embed: async (text: string) => {
        const result = await postEmbed(baseUrl, text, fetchImpl, timeoutMs);
        if (result.vector.length !== probe.vector.length) {
          throw new Error(`gateway /embed changed dimensions: ${result.vector.length} !== ${probe.vector.length}`);
        }
        return result.vector;
      },
    };
  } catch {
    return null;
  }
}

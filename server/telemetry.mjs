#!/usr/bin/env node
/**
 * Telemetry probes for the CORTEX-ULTRON deck.
 *
 * Every field is measured: Ollama's running models and probe latency, this
 * host's load and memory, the gateway's own RSS, and E2B sandboxes only when
 * E2B_API_KEY is set. Nothing here invents values with Math.random, so an
 * offline probe reports zero models and a null latency instead of noise.
 */
import os from "node:os";

const DEFAULT_OLLAMA_URL = "http://127.0.0.1:11434";
const E2B_SANDBOXES = "https://api.e2b.dev/sandboxes";

function clamp(value, low, high) {
  return Math.max(low, Math.min(high, value));
}

export function sseFrame(event) {
  return `data: ${JSON.stringify(event)}\n\n`;
}

export async function probeOllama({ fetchImpl = fetch, baseUrl = DEFAULT_OLLAMA_URL, timeoutMs = 900 } = {}) {
  const started = Date.now();
  try {
    const response = await fetchImpl(`${String(baseUrl).replace(/\/$/, "")}/api/ps`, {
      signal: AbortSignal.timeout(timeoutMs),
    });
    const latency = Date.now() - started;
    if (!response.ok) return { online: false, latency: null, models: [] };
    const data = await response.json();
    const models = Array.isArray(data?.models) ? data.models : [];
    return {
      online: true,
      latency,
      models: models.map((model) => ({
        name: String(model?.name || ""),
        sizeBytes: Number(model?.size) || 0,
      })),
    };
  } catch {
    return { online: false, latency: null, models: [] };
  }
}

export async function probeSandboxes({ fetchImpl = fetch, apiKey = "", timeoutMs = 1200 } = {}) {
  if (!apiKey) return { configured: false, count: null, status: "not configured" };
  try {
    const response = await fetchImpl(E2B_SANDBOXES, {
      headers: { "X-API-Key": apiKey },
      signal: AbortSignal.timeout(timeoutMs),
    });
    if (!response.ok) return { configured: true, count: null, status: "unreachable" };
    const data = await response.json();
    const list = Array.isArray(data) ? data : Array.isArray(data?.data) ? data.data : [];
    return { configured: true, count: list.length, status: list.length > 0 ? "active" : "idle" };
  } catch {
    return { configured: true, count: null, status: "unreachable" };
  }
}

export function hostStats() {
  const load = os.loadavg()[0] || 0;
  const cores = Math.max(1, os.cpus().length);
  const total = Math.max(1, os.totalmem());
  return {
    cpuUsage: clamp(Math.round((load / cores) * 100), 0, 100),
    memUsage: clamp(Math.round(((total - os.freemem()) / total) * 100), 0, 100),
    gatewayRssMb: Math.round(process.memoryUsage().rss / 1048576),
  };
}

export async function collectTelemetry({
  fetchImpl = fetch,
  ollamaUrl = DEFAULT_OLLAMA_URL,
  e2bKey = "",
  now = Date.now,
} = {}) {
  const [ollama, sandboxes] = await Promise.all([
    probeOllama({ fetchImpl, baseUrl: ollamaUrl }),
    probeSandboxes({ fetchImpl, apiKey: e2bKey }),
  ]);
  return {
    type: "SYSTEM_PERFORMANCE",
    payload: {
      ...hostStats(),
      ollama: ollama.online ? "online" : "offline",
      llmLatency: ollama.latency,
      runningModels: ollama.models.length,
      models: ollama.models.map((model) => model.name).slice(0, 4),
      sandboxStatus: sandboxes.status,
      sandboxCount: sandboxes.count,
      sandboxConfigured: sandboxes.configured,
      timestamp: now(),
    },
  };
}

import assert from "node:assert/strict";
import test from "node:test";
import { collectTelemetry, probeOllama, probeSandboxes, sseFrame } from "../telemetry.mjs";

const ollamaOnline = async (url) => ({
  ok: true,
  json: async () => ({
    models: [{ name: "qwen3:8b", size: 5_000_000_000 }, { name: "nomic-embed-text", size: 274_000_000 }],
  }),
  url,
});

test("online Ollama reports the real model count and probe latency", async () => {
  const fetchImpl = async () => ollamaOnline();
  const probe = await probeOllama({ fetchImpl, baseUrl: "http://127.0.0.1:11434" });
  assert.equal(probe.online, true);
  assert.equal(probe.models.length, 2);
  assert.equal(probe.models[0].name, "qwen3:8b");
  assert.equal(typeof probe.latency, "number");
  assert.ok(probe.latency >= 0);
});

test("offline Ollama yields no models and no latency instead of invented numbers", async () => {
  const fetchImpl = async () => {
    throw new Error("ECONNREFUSED");
  };
  const probe = await probeOllama({ fetchImpl });
  assert.deepEqual(probe, { online: false, latency: null, models: [] });
});

test("E2B is reported as not configured without a key and never guessed", async () => {
  const probe = await probeSandboxes({ apiKey: "" });
  assert.deepEqual(probe, { configured: false, count: null, status: "not configured" });
});

test("a configured but unreachable E2B reports unreachable, not a count", async () => {
  const fetchImpl = async () => {
    throw new Error("ENOTFOUND");
  };
  const probe = await probeSandboxes({ fetchImpl, apiKey: "test-key" });
  assert.deepEqual(probe, { configured: true, count: null, status: "unreachable" });
});

test("collectTelemetry is deterministic for identical probes", async () => {
  const fetchImpl = async () => ollamaOnline();
  const now = () => 1700000000000;
  const first = await collectTelemetry({ fetchImpl, now });
  const second = await collectTelemetry({ fetchImpl, now });
  assert.equal(first.type, "SYSTEM_PERFORMANCE");
  // Gateway RSS and the probe latency are live measurements and move between
  // two probes; every other field must be identical for identical inputs.
  const { gatewayRssMb: rssFirst, llmLatency: latencyFirst, ...stableFirst } = first.payload;
  const { gatewayRssMb: rssSecond, llmLatency: latencySecond, ...stableSecond } = second.payload;
  assert.deepEqual({ ...first, payload: stableFirst }, { ...second, payload: stableSecond });
  assert.ok(Number.isFinite(rssFirst) && Number.isFinite(rssSecond));
  assert.ok(Number.isFinite(latencyFirst) && Number.isFinite(latencySecond));
  assert.ok(first.payload.cpuUsage >= 0 && first.payload.cpuUsage <= 100);
  assert.ok(first.payload.memUsage >= 0 && first.payload.memUsage <= 100);
  assert.equal(first.payload.runningModels, 2);
  assert.equal(first.payload.sandboxStatus, "not configured");
});

test("sseFrame writes one parseable data line", () => {
  const frame = sseFrame({ type: "SYSTEM_PERFORMANCE", payload: { cpuUsage: 12 } });
  assert.ok(frame.startsWith("data: "));
  assert.ok(frame.endsWith("\n\n"));
  assert.deepEqual(JSON.parse(frame.slice(6)), { type: "SYSTEM_PERFORMANCE", payload: { cpuUsage: 12 } });
});

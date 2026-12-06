#!/usr/bin/env node
/**
 * Signal Desk librarian gateway.
 *
 * The browser never holds a model key. This sidecar owns provider config,
 * caps input and output, and appends every call to .librarian/traces.jsonl.
 *
 *   OLLAMA_URL=http://127.0.0.1:11434 OLLAMA_MODEL=qwen3:8b npm run librarian
 *   OPENAI_API_KEY=... OPENAI_MODEL=gpt-4.1-mini npm run librarian
 *
 * Routes: GET /health, POST /propose, GET /traces
 */
import { createServer } from "node:http";
import { appendFile, mkdir, readFile } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import path from "node:path";

const PORT = Number(process.env.LIBRARIAN_PORT || 4319);
const HOST = process.env.LIBRARIAN_HOST || "127.0.0.1";
const OLLAMA_URL = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen3:8b";
const OPENAI_BASE = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const MAX_BODY = 512 * 1024;
const MAX_INPUT_CHARS = 24_000;
const MAX_OUTPUT_TOKENS = 1200;
const TRACE_DIR = path.resolve(process.cwd(), ".librarian");
const TRACE_FILE = path.join(TRACE_DIR, "traces.jsonl");

const calls = [];
const LIMIT_PER_MINUTE = 12;
const LIMIT_PER_HOUR = 40;

function allowed() {
  const now = Date.now();
  const minute = calls.filter((at) => now - at < 60_000).length;
  const hour = calls.filter((at) => now - at < 3_600_000).length;
  if (minute >= LIMIT_PER_MINUTE) return "Rate limit: 12 librarian calls per minute.";
  if (hour >= LIMIT_PER_HOUR) return "Rate limit: 40 librarian calls per hour.";
  return null;
}

function json(res, status, payload) {
  const body = JSON.stringify(payload);
  res.writeHead(status, {
    "content-type": "application/json; charset=utf-8",
    "cache-control": "no-store",
    "content-length": Buffer.byteLength(body),
  });
  res.end(body);
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on("data", (chunk) => {
      size += chunk.length;
      if (size > MAX_BODY) {
        reject(new Error("Request body is too large."));
        req.destroy();
        return;
      }
      chunks.push(chunk);
    });
    req.on("end", () => resolve(Buffer.concat(chunks).toString("utf8")));
    req.on("error", reject);
  });
}

async function probeOllama() {
  try {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 900);
    const response = await fetch(`${OLLAMA_URL}/api/tags`, { signal: controller.signal });
    clearTimeout(timer);
    if (!response.ok) return false;
    const data = await response.json();
    const names = (data.models || []).map((model) => model.name);
    return names.length > 0 ? names : true;
  } catch {
    return false;
  }
}

async function provider() {
  const ollama = await probeOllama();
  if (ollama) {
    const names = Array.isArray(ollama) ? ollama : [];
    const model = names.find((name) => name === OLLAMA_MODEL || name.startsWith(`${OLLAMA_MODEL}:`)) || names[0] || OLLAMA_MODEL;
    return { provider: "ollama", model, detail: `Ollama at ${OLLAMA_URL}` };
  }
  if (process.env.OPENAI_API_KEY) {
    return { provider: "openai", model: OPENAI_MODEL, detail: "OpenAI-compatible endpoint" };
  }
  return { provider: "none", model: null, detail: "No Ollama and no OPENAI_API_KEY." };
}

const SYSTEM = `You are the librarian for a markdown second brain.
You may only propose, never assert that something was changed.
Rules:
- Only use note ids that appear in the input. Never invent an id, a title or a fact.
- Propose at most 8 links. A link is worth proposing only when the two notes share a
  subject, a client, a decision or a receipt, and the link is not already present.
- rationale: one sentence naming the shared evidence.
- confidence: 0..1, honest. Below 0.5 means "worth a look", not "do it".
Return strict JSON: {"proposals":[{"title":string,"rationale":string,"confidence":number,"sourceIds":[string,string]}]}`;

function buildUser(body) {
  const notes = Array.isArray(body.notes) ? body.notes.slice(0, 60) : [];
  const goals = Array.isArray(body.goals) ? body.goals : [];
  const lines = notes.map(
    (note) =>
      `- ${note.id} | ${note.type} | ${note.title} | ${note.path} | inbox:${note.inbox ? "yes" : "no"} | links:${(note.links || []).join(",") || "none"} | ${String(note.summary || "").slice(0, 240)}`,
  );
  const goalLines = goals.map((goal) => `- ${goal.title}: ${(goal.anchors || []).join(", ")}`);
  let text = `Notes:\n${lines.join("\n")}\n\nGoals:\n${goalLines.join("\n")}\n\nPropose links.`;
  if (text.length > MAX_INPUT_CHARS) text = `${text.slice(0, MAX_INPUT_CHARS)}\n[truncated]`;
  return text;
}

async function callOllama(model, user) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 60_000);
  try {
    const response = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        stream: false,
        format: "json",
        options: { temperature: 0.2, num_predict: MAX_OUTPUT_TOKENS },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: user },
        ],
      }),
    });
    if (!response.ok) throw new Error(`Ollama answered ${response.status}`);
    const data = await response.json();
    return { text: data.message?.content ?? "", tokens: data.eval_count ?? null };
  } finally {
    clearTimeout(timer);
  }
}

async function callOpenAI(model, user) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(`${OPENAI_BASE}/chat/completions`, {
      method: "POST",
      headers: {
        "content-type": "application/json",
        authorization: `Bearer ${process.env.OPENAI_API_KEY}`,
      },
      signal: controller.signal,
      body: JSON.stringify({
        model,
        temperature: 0.2,
        max_tokens: MAX_OUTPUT_TOKENS,
        response_format: { type: "json_object" },
        messages: [
          { role: "system", content: SYSTEM },
          { role: "user", content: user },
        ],
      }),
    });
    if (!response.ok) {
      const detail = await response.text();
      throw new Error(`OpenAI answered ${response.status}: ${detail.slice(0, 160)}`);
    }
    const data = await response.json();
    return { text: data.choices?.[0]?.message?.content ?? "", tokens: data.usage?.total_tokens ?? null };
  } finally {
    clearTimeout(timer);
  }
}

function parseProposals(text, knownIds) {
  const cleaned = String(text)
    .trim()
    .replace(/^```(?:json)?/i, "")
    .replace(/```$/, "")
    .trim();
  let parsed;
  try {
    parsed = JSON.parse(cleaned);
  } catch {
    const start = cleaned.indexOf("{");
    const end = cleaned.lastIndexOf("}");
    if (start < 0 || end <= start) throw new Error("Model returned no JSON object.");
    parsed = JSON.parse(cleaned.slice(start, end + 1));
  }
  const list = Array.isArray(parsed) ? parsed : parsed.proposals;
  if (!Array.isArray(list)) throw new Error("Model JSON has no proposals array.");
  return list
    .map((item) => {
      const ids = [...new Set((item.sourceIds || []).filter((id) => knownIds.has(id)))];
      const confidence = Number(item.confidence);
      return {
        title: String(item.title || "").slice(0, 160),
        rationale: String(item.rationale || "").slice(0, 400),
        confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.5,
        sourceIds: ids,
      };
    })
    .filter((item) => item.title && item.sourceIds.length >= 2)
    .slice(0, 8);
}

async function trace(entry) {
  try {
    await mkdir(TRACE_DIR, { recursive: true });
    await appendFile(TRACE_FILE, `${JSON.stringify(entry)}\n`, "utf8");
  } catch {
    /* tracing must never break a proposal */
  }
}

const server = createServer(async (req, res) => {
  const url = new URL(req.url || "/", `http://${req.headers.host || "localhost"}`);

  if (req.method === "GET" && url.pathname === "/health") {
    const active = await provider();
    return json(res, 200, {
      ok: true,
      gateway: true,
      ...active,
      limits: { perMinute: LIMIT_PER_MINUTE, perHour: LIMIT_PER_HOUR, maxInputChars: MAX_INPUT_CHARS },
      traceFile: TRACE_FILE,
    });
  }

  if (req.method === "GET" && url.pathname === "/traces") {
    const limit = Math.max(1, Math.min(100, Number(url.searchParams.get("limit") || 20)));
    try {
      const text = await readFile(TRACE_FILE, "utf8");
      const rows = text
        .split("\n")
        .filter(Boolean)
        .slice(-limit)
        .map((line) => {
          try {
            return JSON.parse(line);
          } catch {
            return null;
          }
        })
        .filter(Boolean);
      return json(res, 200, { traces: rows });
    } catch {
      return json(res, 200, { traces: [] });
    }
  }

  if (req.method === "POST" && url.pathname === "/propose") {
    const started = Date.now();
    const limited = allowed();
    if (limited) return json(res, 429, { error: limited });
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
    const knownIds = new Set((body.notes || []).map((note) => note.id));
    const active = await provider();
    if (active.provider === "none") {
      return json(res, 503, {
        error: "No model is reachable. Start Ollama or set OPENAI_API_KEY, then retry.",
        provider: active.provider,
      });
    }
    calls.push(started);
    const user = buildUser(body);
    try {
      const result =
        active.provider === "ollama"
          ? await callOllama(active.model, user)
          : await callOpenAI(active.model, user);
      const proposals = parseProposals(result.text, knownIds);
      const traceId = randomUUID();
      await trace({
        traceId,
        at: new Date(started).toISOString(),
        kind: "propose",
        provider: active.provider,
        model: active.model,
        inputChars: user.length,
        tokens: result.tokens,
        ms: Date.now() - started,
        proposals: proposals.length,
        ok: true,
      });
      return json(res, 200, { traceId, provider: active.provider, model: active.model, proposals });
    } catch (error) {
      await trace({
        traceId: randomUUID(),
        at: new Date(started).toISOString(),
        kind: "propose",
        provider: active.provider,
        model: active.model,
        ms: Date.now() - started,
        ok: false,
        error: error.message,
      });
      return json(res, 502, { error: error.message });
    }
  }

  return json(res, 404, { error: "Not found." });
});

server.listen(PORT, HOST, () => {
  console.log(`Signal Desk librarian on http://${HOST}:${PORT}`);
  console.log(`Ollama: ${OLLAMA_URL} (${OLLAMA_MODEL}) · traces: ${TRACE_FILE}`);
});

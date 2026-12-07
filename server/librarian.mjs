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
import { randomUUID, createHash } from "node:crypto";
import path from "node:path";
import { collectTelemetry, sseFrame } from "./telemetry.mjs";
import { createTask, getTask, listTasks, updateTask } from "./tasks.mjs";
import { runAgent } from "./agent.mjs";
import { createMemory } from "./graphMemory.mjs";
import { createTelemetryCursor } from "./memoryQueue.mjs";
import { createSandboxEngine } from "./sandbox.mjs";
import { createEntityResolver } from "./entityResolution.mjs";

const PORT = Number(process.env.LIBRARIAN_PORT || 4319);
const HOST = process.env.LIBRARIAN_HOST || "127.0.0.1";
const ALLOWED_ORIGINS = new Set(
  (process.env.LIBRARIAN_ALLOWED_ORIGINS || "")
    .split(",")
    .map((origin) => origin.trim())
    .filter(Boolean),
);
const TRACE_TOKEN = process.env.LIBRARIAN_TRACE_TOKEN || "";
const OLLAMA_URL = (process.env.OLLAMA_URL || "http://127.0.0.1:11434").replace(/\/$/, "");
const OLLAMA_MODEL = process.env.OLLAMA_MODEL || "qwen3:8b";
const OPENAI_BASE = (process.env.OPENAI_BASE_URL || "https://api.openai.com/v1").replace(/\/$/, "");
const OPENAI_MODEL = process.env.OPENAI_MODEL || "gpt-4.1-mini";
const MAX_BODY = 512 * 1024;
const MAX_INPUT_CHARS = 24_000;
const MAX_OUTPUT_TOKENS = 1200;
const OLLAMA_EMBED_MODEL = process.env.OLLAMA_EMBED_MODEL || "nomic-embed-text";
const TELEMETRY_INTERVAL_MS = Math.max(500, Number(process.env.TELEMETRY_INTERVAL_MS || 2000));
const E2B_API_KEY = process.env.E2B_API_KEY || "";
const E2B_TEMPLATE_ID = process.env.E2B_TEMPLATE_ID || "";
const ORCHESTRATOR_MODEL = process.env.ORCHESTRATOR_MODEL || process.env.OLLAMA_MODEL || "qwen3:8b";
const MAX_EMBED_CHARS = 4000;
const EMBED_LIMIT_PER_MINUTE = 120;
const TRACE_DIR = path.resolve(process.cwd(), ".librarian");
const TRACE_FILE = path.join(TRACE_DIR, "traces.jsonl");

/* Graph memory is optional: no DATABASE_URL or no generated Prisma client
 * disables recall/write-back instead of failing the gateway. */
let prisma = null;
if (process.env.DATABASE_URL) {
  try {
    const { PrismaClient } = await import("@prisma/client");
    prisma = new PrismaClient({ datasources: { db: { url: process.env.DATABASE_URL } } });
  } catch (error) {
    console.error(`graph memory disabled: ${error?.message || error}`);
  }
}
const memory = createMemory({ prisma, ollamaUrl: OLLAMA_URL });
const sandboxEngine = createSandboxEngine({ apiKey: E2B_API_KEY, templateId: E2B_TEMPLATE_ID });
const entities = createEntityResolver({ prisma, chat: orchestratorChat, model: ORCHESTRATOR_MODEL });

const calls = [];
const LIMIT_PER_MINUTE = Number(process.env.LIBRARIAN_LIMIT_PER_MINUTE) || 12;
const LIMIT_PER_HOUR = Number(process.env.LIBRARIAN_LIMIT_PER_HOUR) || 40;

function allowed() {
  const now = Date.now();
  const minute = calls.filter((at) => now - at < 60_000).length;
  const hour = calls.filter((at) => now - at < 3_600_000).length;
  if (minute >= LIMIT_PER_MINUTE) return `Rate limit: ${LIMIT_PER_MINUTE} librarian calls per minute.`;
  if (hour >= LIMIT_PER_HOUR) return `Rate limit: ${LIMIT_PER_HOUR} librarian calls per hour.`;
  return null;
}

const embedCalls = [];

function embedAllowed() {
  const now = Date.now();
  const minute = embedCalls.filter((at) => now - at < 60_000).length;
  if (minute >= EMBED_LIMIT_PER_MINUTE) {
    return `Rate limit: ${EMBED_LIMIT_PER_MINUTE} embedding calls per minute.`;
  }
  return null;
}

function originAllowed(req) {
  const origin = req.headers.origin;
  if (!origin) return false;
  if (ALLOWED_ORIGINS.has(origin)) return true;
  try {
    const url = new URL(origin);
    if (url.protocol === "http:" && (url.hostname === "localhost" || url.hostname === "127.0.0.1")) return true;
    if (url.protocol === "https:" && (url.hostname.endsWith(".vercel.run") || url.hostname.endsWith(".ml.ai"))) return true;
  } catch {
    return false;
  }
  return false;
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
Every proposal is typed and must be proven by a quotation.
Kinds and their targets:
- link: exactly 2 note ids that share a subject, client, decision or receipt and are not linked yet.
- merge: 2-4 note ids that are near-duplicates; targets[0] is the note that should be kept.
- split: 1 note id whose body holds two unrelated subjects, named in the rationale.
- retire: 1 note id that is finished, superseded or no longer true.
- rename: 1 note id plus "value": a clearer title of 2-120 characters.
- retag: 1 note id plus "value": one of router, concept, client, product, content, decision, skill, file.
Rules:
- Only use note ids that appear in the input. Never invent an id, a title or a fact.
- cites: 1-3 entries of {noteId, quote}. quote must be a verbatim substring, at least 8
  characters, copied from the "text" of that note. A proposal whose quote is not in the
  note is rejected and the whole answer is discarded.
- rationale: one sentence naming the shared evidence.
- confidence: 0..1, honest. Below 0.5 means "worth a look", not "do it".
- Propose at most 8 items.
Return strict JSON: {"proposals":[{"kind":string,"targets":[string],"value":string?,"cites":[{"noteId":string,"quote":string}],"rationale":string,"confidence":number}]}`;

const KIND_ARITY = { link: [2, 2], merge: [2, 4], split: [1, 1], retire: [1, 1], rename: [1, 1], retag: [1, 1] };
const NOTE_TYPES = new Set(["router", "concept", "client", "product", "content", "decision", "skill", "file"]);
const NOTE_TEXT_CHARS = 1200;
const PROMPT_EXCERPT_CHARS = 240;
const MAX_PROPOSALS = 8;

function collapse(value) {
  return String(value ?? "").replace(/\s+/g, " ").trim();
}

function buildUser(body) {
  const notes = Array.isArray(body.notes) ? body.notes.slice(0, 60) : [];
  const goals = Array.isArray(body.goals) ? body.goals : [];
  const lines = notes.map((note) => {
    const excerpt = collapse(note.text).slice(0, PROMPT_EXCERPT_CHARS);
    return `- ${note.id} | ${note.type} | ${note.title} | ${note.path} | inbox:${note.inbox ? "yes" : "no"} | links:${(note.links || []).join(",") || "none"} | text: ${excerpt}`;
  });
  const goalLines = goals.map((goal) => `- ${goal.title}: ${(goal.anchors || []).join(", ")}`);
  let text = `Notes:\n${lines.join("\n")}\n\nGoals:\n${goalLines.join("\n")}\n\nPropose typed changes.`;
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

function unit(vector) {
  let norm = 0;
  for (const value of vector) norm += value * value;
  norm = Math.sqrt(norm) || 1;
  return vector.map((value) => value / norm);
}

async function orchestratorChat(user) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 45_000);
  try {
    const response = await fetch(`${OLLAMA_URL}/api/chat`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({
        model: ORCHESTRATOR_MODEL,
        stream: false,
        options: { temperature: 0.3, num_predict: 600 },
        messages: [{ role: "user", content: user }],
      }),
    });
    if (!response.ok) throw new Error(`Ollama answered ${response.status}`);
    const data = await response.json();
    return data.message?.content ?? "";
  } finally {
    clearTimeout(timer);
  }
}

const CODE_PROMPT = (prompt, plan) => `You are the Omni-Signal orchestrator writing the sandbox script for this plan.
Request: ${prompt}
Plan:
${plan}

Reply with one complete Python 3 script in a single \`\`\`python fence. The script must
implement the plan against the Linux sandbox (no network calls, no secrets), print
what it did, and exit non-zero if a step fails. No prose outside the fence.`;

export function extractCode(answer) {
  const match = String(answer ?? "").match(/```(?:python|py)?[ \t]*\r?\n([\s\S]*?)```/i);
  const code = (match?.[1] || "").trim();
  return code || "";
}

async function executePlan({ prompt, plan, sandbox }) {
  try {
    await sandboxEngine.writeToSandbox({ sandbox, path: "plan.md", content: plan, plan });
    const code = extractCode(await orchestratorChat(CODE_PROMPT(prompt, plan)));
    if (!code) return { skipped: true, reason: "the model returned no runnable code" };
    return await sandboxEngine.executeCodeInSandbox({ sandbox, code, language: "python" });
  } finally {
    await sandboxEngine.kill(sandbox);
  }
}

async function callOllamaEmbed(text) {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 15_000);
  try {
    const input = { model: OLLAMA_EMBED_MODEL, input: text };
    const response = await fetch(`${OLLAMA_URL}/api/embed`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify(input),
    });
    if (response.ok) {
      const data = await response.json();
      const vector = data.embeddings?.[0] ?? data.embedding;
      if (Array.isArray(vector) && vector.length > 0) {
        return { model: OLLAMA_EMBED_MODEL, vector: unit(vector) };
      }
      throw new Error("/api/embed returned no vector");
    }
    const legacy = await fetch(`${OLLAMA_URL}/api/embeddings`, {
      method: "POST",
      headers: { "content-type": "application/json" },
      signal: controller.signal,
      body: JSON.stringify({ model: OLLAMA_EMBED_MODEL, prompt: text }),
    });
    if (!legacy.ok) throw new Error(`Ollama answered ${legacy.status}`);
    const data = await legacy.json();
    if (!Array.isArray(data.embedding) || data.embedding.length === 0) {
      throw new Error("/api/embeddings returned no vector");
    }
    return { model: OLLAMA_EMBED_MODEL, vector: unit(data.embedding) };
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

function parseProposals(text) {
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
  return list.slice(0, MAX_PROPOSALS);
}

function proposalHash(kind, targets, cites) {
  const ids = kind === "link" || kind === "merge" ? [...targets].sort() : targets;
  const quoted = cites.map((cite) => `${cite.noteId}:${cite.quote}`).sort();
  return createHash("sha1").update(JSON.stringify([kind, ids, quoted])).digest("hex").slice(0, 12);
}

function proposalTitle(kind, targets, notes, value) {
  const title = (id) => notes.get(id)?.title || id;
  if (kind === "link") return `Link “${title(targets[0])}” and “${title(targets[1])}”`;
  if (kind === "merge") return `Fold “${title(targets[1])}” into “${title(targets[0])}”`;
  if (kind === "split") return `Split “${title(targets[0])}”`;
  if (kind === "retire") return `Retire “${title(targets[0])}”`;
  if (kind === "rename") return `Rename “${title(targets[0])}” to “${value}”`;
  return `Retag “${title(targets[0])}” as ${value}`;
}

/**
 * A proposal is only returned when it is inside the typed schema, names notes
 * that exist, and every citation is a verbatim substring of the cited note.
 * One bad item rejects the whole answer: nothing half-verified is passed on.
 */
function validateProposals(list, notes) {
  const proposals = [];
  const invalid = [];
  list.forEach((item, index) => {
    const kind = collapse(item?.kind);
    const arity = KIND_ARITY[kind];
    if (!arity) {
      invalid.push({ index, reason: `Unknown kind "${kind}".` });
      return;
    }
    const targets = [...new Set((Array.isArray(item?.targets) ? item.targets : []).map(collapse))].filter(Boolean);
    if (targets.length < arity[0] || targets.length > arity[1]) {
      invalid.push({
        index,
        reason: `${kind} needs ${arity[0] === arity[1] ? arity[0] : `${arity[0]}-${arity[1]}`} distinct note ids.`,
      });
      return;
    }
    const missing = targets.find((id) => !notes.has(id));
    if (missing) {
      invalid.push({ index, reason: `Unknown note id "${missing}".` });
      return;
    }
    const value = collapse(item?.value);
    if (kind === "rename" && (value.length < 2 || value.length > 120)) {
      invalid.push({ index, reason: "rename needs a new title of 2-120 characters." });
      return;
    }
    if (kind === "retag" && !NOTE_TYPES.has(value)) {
      invalid.push({ index, reason: `retag needs one of ${[...NOTE_TYPES].join(", ")}.` });
      return;
    }
    const cites = (Array.isArray(item?.cites) ? item.cites : [])
      .map((cite) => ({ noteId: collapse(cite?.noteId), quote: collapse(cite?.quote) }))
      .filter((cite) => cite.noteId || cite.quote);
    if (cites.length === 0) {
      invalid.push({ index, reason: "Every proposal needs at least one citation." });
      return;
    }
    for (const cite of cites.slice(0, 3)) {
      const cited = notes.get(cite.noteId);
      if (!cited) {
        invalid.push({ index, reason: `Citation names unknown note "${cite.noteId}".` });
        return;
      }
      if (cite.quote.length < 8) {
        invalid.push({ index, reason: `Citation for "${cite.noteId}" is shorter than 8 characters.` });
        return;
      }
      if (!cited.text.includes(cite.quote)) {
        invalid.push({ index, reason: `Quote is not in note "${cite.noteId}": "${cite.quote.slice(0, 60)}"` });
        return;
      }
    }
    const confidence = Number(item?.confidence);
    proposals.push({
      id: `model:${proposalHash(kind, targets, cites.slice(0, 3))}`,
      kind,
      targets,
      ...(value ? { value } : {}),
      cites: cites.slice(0, 3),
      title: proposalTitle(kind, targets, notes, value).slice(0, 160),
      rationale: collapse(item?.rationale).slice(0, 400) || "Proposed by the librarian model.",
      confidence: Number.isFinite(confidence) ? Math.max(0, Math.min(1, confidence)) : 0.5,
    });
  });
  return { proposals: proposals.slice(0, MAX_PROPOSALS), invalid };
}

function noteIndex(body) {
  const notes = new Map();
  for (const note of Array.isArray(body.notes) ? body.notes : []) {
    const id = collapse(note?.id);
    if (!id) continue;
    notes.set(id, {
      id,
      title: collapse(note.title).slice(0, 160),
      text: collapse(note.text).slice(0, NOTE_TEXT_CHARS),
    });
  }
  return notes;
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
    const token = req.headers["x-librarian-token"] || url.searchParams.get("token") || "";
    if (!TRACE_TOKEN || token !== TRACE_TOKEN) {
      return json(res, 401, { error: "Traces require LIBRARIAN_TRACE_TOKEN." });
    }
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

  if (req.method === "GET" && url.pathname === "/telemetry") {
    /* The app's EventSource is same-origin and carries no Origin header, so a
     * missing header has to stay allowed here — originAllowed() rejects it.
     * A present but foreign Origin is refused, which is what stops another
     * site from opening the stream and draining its queue. */
    if (req.headers.origin && !originAllowed(req)) {
      return json(res, 403, { error: "Origin not allowed. Set LIBRARIAN_ALLOWED_ORIGINS for other hosts." });
    }
    res.writeHead(200, {
      "Content-Type": "text/event-stream",
      "Cache-Control": "no-cache, no-transform",
      Connection: "keep-alive",
      "X-Accel-Buffering": "no",
    });
    res.write("retry: 3000\n\n");
    let closed = false;
    let timer = null;
    /* Each stream reads the queue through its own cursor: a second dashboard
     * must see the same memory events, not fight the first one for them. */
    const readNewEvents = createTelemetryCursor();
    req.on("close", () => {
      closed = true;
      if (timer) clearTimeout(timer);
    });
    const tick = async () => {
      if (closed) return;
      try {
        const event = await collectTelemetry({ ollamaUrl: OLLAMA_URL, e2bKey: E2B_API_KEY });
        if (!closed) {
          res.write(sseFrame(event));
          res.write(sseFrame({ type: "AGENT_TASK_UPDATE", payload: { tasks: listTasks() } }));
          for (const memoryEvent of readNewEvents()) res.write(sseFrame(memoryEvent));
        }
      } catch {
        if (!closed) res.write(sseFrame({ type: "TELEMETRY_ERROR", payload: { message: "probe failed" } }));
      }
      if (!closed) timer = setTimeout(tick, TELEMETRY_INTERVAL_MS);
    };
    await tick();
    return;
  }

  if (req.method === "POST" && url.pathname === "/approval/respond") {
    if (!originAllowed(req)) {
      return json(res, 403, { error: "Origin not allowed. Set LIBRARIAN_ALLOWED_ORIGINS for other hosts." });
    }
    if (!String(req.headers["content-type"] || "").includes("application/json")) {
      return json(res, 415, { error: "Use content-type: application/json." });
    }
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return json(res, 400, { error: "Invalid JSON body." });
    }
    const id = typeof body?.id === "string" ? body.id : "";
    if (!id) return json(res, 400, { error: "id is required." });
    if (typeof body?.approved !== "boolean") {
      return json(res, 400, { error: "approved must be a boolean." });
    }
    const resolved = sandboxEngine.resolveApproval(id, body.approved);
    if (!resolved) return json(res, 404, { error: "No pending approval with that id." });
    return json(res, 200, { ok: true, id, approved: body.approved });
  }

  if (req.method === "GET" && url.pathname === "/approval/pending") {
    return json(res, 200, { approvals: sandboxEngine.pendingApprovals() });
  }

  if (req.method === "GET" && url.pathname === "/graph") {
    if (!prisma) return json(res, 503, { error: "Graph memory is disabled: no DATABASE_URL." });
    try {
      const limit = Number(url.searchParams.get("limit") || "") || 2_000;
      const graph = await memory.loadGraph(limit);
      return json(res, 200, graph);
    } catch (error) {
      return json(res, 500, { error: error?.message || "Failed to load graph." });
    }
  }

  const graphNodeMatch = req.method === "POST" && url.pathname.match(/^\/graph\/node\/([^/]+)\/(\w+)$/);
  if (graphNodeMatch) {
    if (!originAllowed(req)) {
      return json(res, 403, { error: "Origin not allowed. Set LIBRARIAN_ALLOWED_ORIGINS for other hosts." });
    }
    if (!String(req.headers["content-type"] || "").includes("application/json")) {
      return json(res, 415, { error: "Use content-type: application/json." });
    }
    if (!prisma) return json(res, 503, { error: "Graph memory is disabled: no DATABASE_URL." });
    const nodeId = decodeURIComponent(graphNodeMatch[1]);
    const op = graphNodeMatch[2];
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return json(res, 400, { error: "Invalid JSON body." });
    }
    try {
      if (op === "delete") {
        return json(res, 200, await memory.deleteNode(nodeId));
      }
      if (op === "merge") {
        const targetId = typeof body?.targetId === "string" ? body.targetId : "";
        if (!targetId) return json(res, 400, { error: "targetId is required." });
        return json(res, 200, await memory.mergeNodes(nodeId, targetId));
      }
      if (op === "expand") {
        return json(res, 200, await memory.expandNode(nodeId));
      }
      if (op === "link") {
        const targetId = typeof body?.targetId === "string" ? body.targetId : "";
        if (!targetId) return json(res, 400, { error: "targetId is required." });
        const relation = typeof body?.relation === "string" ? body.relation : "RELATED_TO";
        const weight = Number(body?.weight) || 1;
        return json(res, 201, await memory.linkNodes(nodeId, targetId, relation, weight));
      }
      return json(res, 404, { error: `Unknown node operation ${op}.` });
    } catch (error) {
      const message = error?.message || String(error);
      const status = /no memory node|must exist/.test(message) ? 404 : 400;
      return json(res, status, { error: message });
    }
  }

  if (req.method === "GET" && url.pathname.startsWith("/orchestrator/")) {
    const taskId = decodeURIComponent(url.pathname.slice("/orchestrator/".length));
    const task = getTask(taskId);
    if (!task) return json(res, 404, { error: "Unknown task id." });
    return json(res, 200, { task });
  }

  if (req.method === "POST" && url.pathname === "/orchestrator") {
    if (!originAllowed(req)) {
      return json(res, 403, { error: "Origin not allowed. Set LIBRARIAN_ALLOWED_ORIGINS for other hosts." });
    }
    if (!String(req.headers["content-type"] || "").includes("application/json")) {
      return json(res, 415, { error: "Use content-type: application/json." });
    }
    const limited = allowed();
    if (limited) return json(res, 429, { error: limited });
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch {
      return json(res, 400, { error: "Invalid JSON body." });
    }
    const query = typeof body?.query === "string" ? body.query.trim() : "";
    if (!query || query.length > 2000) {
      return json(res, 400, { error: "query must be 1-2000 characters." });
    }
    calls.push(Date.now());
    const taskId = `task_${Date.now().toString(36)}_${randomUUID().slice(0, 8)}`;
    createTask({ id: taskId, prompt: query });
    void runAgent(taskId, query, {
      chat: orchestratorChat,
      e2bKey: E2B_API_KEY,
      createSandbox: (input) => sandboxEngine.start(input),
      executePlan,
      resolveEntities: prisma ? entities.resolveDuplicateEntities : undefined,
      memory,
    }).catch((error) => {
      updateTask(taskId, { status: "Failed", error: error?.message || String(error) });
    });
    return json(res, 202, {
      taskId,
      response: `Omni-Signal Orchestrator started for "${query.slice(0, 120)}". Open the Command Deck to watch it.`,
    });
  }

  if (req.method === "POST" && url.pathname === "/propose") {
    const started = Date.now();
    if (!originAllowed(req)) {
      return json(res, 403, { error: "Origin not allowed. Set LIBRARIAN_ALLOWED_ORIGINS for other hosts." });
    }
    if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
      return json(res, 415, { error: "Use content-type: application/json." });
    }
    const limited = allowed();
    if (limited) return json(res, 429, { error: limited });
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
    const notes = noteIndex(body);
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
      const { proposals, invalid } = validateProposals(parseProposals(result.text), notes);
      const traceId = randomUUID();
      if (invalid.length > 0) {
        await trace({
          traceId,
          at: new Date(started).toISOString(),
          kind: "propose",
          provider: active.provider,
          model: active.model,
          inputChars: user.length,
          tokens: result.tokens,
          ms: Date.now() - started,
          proposals: 0,
          rejected: invalid.length,
          ok: false,
        });
        return json(res, 422, {
          error: `${invalid.length} ${invalid.length === 1 ? "proposal was" : "proposals were"} rejected; nothing was applied.`,
          invalid,
          traceId,
        });
      }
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
        kinds: proposals.reduce((count, item) => ({ ...count, [item.kind]: (count[item.kind] || 0) + 1 }), {}),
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

  if (req.method === "POST" && url.pathname === "/embed") {
    if (!originAllowed(req)) {
      return json(res, 403, { error: "Origin not allowed. Set LIBRARIAN_ALLOWED_ORIGINS for other hosts." });
    }
    if (!String(req.headers["content-type"] || "").toLowerCase().startsWith("application/json")) {
      return json(res, 415, { error: "Use content-type: application/json." });
    }
    const limited = embedAllowed();
    if (limited) return json(res, 429, { error: limited });
    let body;
    try {
      body = JSON.parse(await readBody(req));
    } catch (error) {
      return json(res, 400, { error: error.message });
    }
    const text = typeof body.text === "string" ? body.text.trim() : "";
    if (!text) return json(res, 400, { error: "Send { text } with the text to embed." });
    if (text.length > MAX_EMBED_CHARS) {
      return json(res, 413, { error: `text exceeds ${MAX_EMBED_CHARS} characters.` });
    }
    embedCalls.push(Date.now());
    try {
      const result = await callOllamaEmbed(text);
      return json(res, 200, {
        provider: "ollama",
        model: result.model,
        dim: result.vector.length,
        vector: result.vector,
      });
    } catch (error) {
      return json(res, 503, {
        error: `No embedding model is reachable (${error.message}). Run: ollama pull ${OLLAMA_EMBED_MODEL}`,
        provider: "none",
        model: OLLAMA_EMBED_MODEL,
      });
    }
  }

  return json(res, 404, { error: "Not found." });
});

server.listen(PORT, HOST, () => {
  console.log(`Signal Desk librarian on http://${HOST}:${PORT}`);
  console.log(`Ollama: ${OLLAMA_URL} (${OLLAMA_MODEL}) · traces: ${TRACE_FILE}`);
});

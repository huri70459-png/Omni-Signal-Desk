import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";

const GATEWAY = resolve(process.cwd(), "server/librarian.mjs");
const ORIGIN = "http://app.test";
const PLAN = "1. Inspect the vault\n2. Summarise what changed";

let fake;
let gateway;
let limitedGateway;
let base = "";
let limitedBase = "";

function freePort() {
  return new Promise((done) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => done(port));
    });
  });
}

async function waitFor(url) {
  for (let attempt = 0; attempt < 60; attempt += 1) {
    try {
      const response = await fetch(url);
      if (response.ok) return;
    } catch {
      /* not up yet */
    }
    await new Promise((done) => setTimeout(done, 100));
  }
  throw new Error("gateway did not start");
}

async function startGateway(env = {}) {
  const port = await freePort();
  const child = spawn(process.execPath, [GATEWAY], {
    cwd: mkdtempSync(join(tmpdir(), "orchestrator-")),
    env: {
      ...process.env,
      LIBRARIAN_PORT: String(port),
      LIBRARIAN_HOST: "127.0.0.1",
      LIBRARIAN_ALLOWED_ORIGINS: ORIGIN,
      OLLAMA_URL: `http://127.0.0.1:${fake.address().port}`,
      OPENAI_API_KEY: "",
      E2B_API_KEY: "",
      ...env,
    },
    stdio: "ignore",
  });
  const url = `http://127.0.0.1:${port}`;
  await waitFor(`${url}/health`);
  return { child, url };
}

function post(url, body, headers = {}) {
  return fetch(`${url}/orchestrator`, {
    method: "POST",
    headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
    body: typeof body === "string" ? body : JSON.stringify(body),
  });
}

async function settled(url, taskId) {
  for (let attempt = 0; attempt < 40; attempt += 1) {
    const response = await fetch(`${url}/orchestrator/${taskId}`);
    if (response.ok) {
      const { task } = await response.json();
      if (task.status !== "Planning" && task.status !== "Reviewing") return task;
    }
    await new Promise((done) => setTimeout(done, 50));
  }
  throw new Error(`task ${taskId} never settled`);
}

before(async () => {
  fake = createServer((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "qwen3:8b" }] }));
      return;
    }
    if (req.url === "/api/chat") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ message: { content: JSON.stringify({ plan: PLAN }) } }));
      return;
    }
    if (req.url === "/api/embed") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ embeddings: [[3, 4, 0, 0, 0, 0, 0, 0]] }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((done) => fake.listen(0, "127.0.0.1", done));

  const main = await startGateway();
  gateway = main.child;
  base = main.url;
  const limited = await startGateway({ LIBRARIAN_LIMIT_PER_MINUTE: "1" });
  limitedGateway = limited.child;
  limitedBase = limited.url;
});

after(() => {
  gateway?.kill();
  limitedGateway?.kill();
  fake?.close();
});

describe("POST /orchestrator contract", () => {
  it("rejects a foreign origin before reading the body", async () => {
    const response = await post(base, { query: "summarise the week" }, { origin: "https://evil.example" });
    assert.equal(response.status, 403);
    assert.match((await response.json()).error, /Origin not allowed/);
  });

  it("rejects a non-JSON content type", async () => {
    const response = await post(base, "query=summarise", { "content-type": "text/plain" });
    assert.equal(response.status, 415);
  });

  it("rejects an unparsable body", async () => {
    const response = await post(base, "{not json");
    assert.equal(response.status, 400);
    assert.match((await response.json()).error, /Invalid JSON body/);
  });

  it("rejects an empty query and one over 2000 characters", async () => {
    const empty = await post(base, { query: "   " });
    assert.equal(empty.status, 400);
    assert.match((await empty.json()).error, /query must be 1-2000/);

    const long = await post(base, { query: "x".repeat(2001) });
    assert.equal(long.status, 400);
  });

  it("accepts a valid run with 202 and a task id", async () => {
    const response = await post(base, { query: "summarise the week" });
    assert.equal(response.status, 202);
    const body = await response.json();
    assert.match(body.taskId, /^task_[a-z0-9]+_[0-9a-f]{8}$/);
    assert.match(body.response, /Orchestrator started/);
  });

  it("reads the run back by id and lands Blocked without an E2B key", async () => {
    const started = await (await post(base, { query: "draft a client update" })).json();
    const task = await settled(base, started.taskId);
    assert.equal(task.status, "Blocked");
    assert.match(task.detail, /E2B_API_KEY/);
    assert.equal(task.prompt, "draft a client update");
  });

  it("404s an unknown task id", async () => {
    const response = await fetch(`${base}/orchestrator/task_nope_00000000`);
    assert.equal(response.status, 404);
    assert.match((await response.json()).error, /Unknown task id/);
  });
});

describe("POST /orchestrator rate limit", () => {
  it("rejects an empty query without spending budget", async () => {
    const response = await post(limitedBase, { query: "" });
    assert.equal(response.status, 400);
  });

  it("still accepts the first run after a rejected body", async () => {
    const response = await post(limitedBase, { query: "summarise the week" });
    assert.equal(response.status, 202);
  });

  it("refuses the next run at the ceiling", async () => {
    const response = await post(limitedBase, { query: "summarise the week again" });
    assert.equal(response.status, 429);
    assert.match((await response.json()).error, /Rate limit: 1 librarian calls per minute/);
  });
});

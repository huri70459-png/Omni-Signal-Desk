import { spawn, type ChildProcess } from "node:child_process";
import { createServer, type Server } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";

const GATEWAY = resolve(process.cwd(), "server/librarian.mjs");
const ORIGIN = "http://app.test";
const TOKEN = "trace-token-for-tests";

let fake: Server;
let gateway: ChildProcess;
let base = "";

function freePort(): Promise<number> {
  return new Promise((done) => {
    const probe = createServer();
    probe.listen(0, "127.0.0.1", () => {
      const address = probe.address();
      const port = typeof address === "object" && address ? address.port : 0;
      probe.close(() => done(port));
    });
  });
}

async function waitFor(url: string) {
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

beforeAll(async () => {
  fake = createServer((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "qwen3:8b" }] }));
      return;
    }
    if (req.url === "/api/chat") {
      const body = JSON.stringify({
        message: {
          content: JSON.stringify({
            proposals: [
              {
                kind: "link",
                targets: ["a", "b"],
                cites: [{ noteId: "a", quote: "A shared note about retrieval." }],
                rationale: "Shared subject.",
                confidence: 0.9,
              },
            ],
          }),
        },
        eval_count: 7,
      });
      res.writeHead(200, { "content-type": "application/json" });
      res.end(body);
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise<void>((done) => fake.listen(0, "127.0.0.1", () => done()));
  const fakeAddress = fake.address();
  const fakePort = typeof fakeAddress === "object" && fakeAddress ? fakeAddress.port : 0;
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  gateway = spawn(process.execPath, [GATEWAY], {
    cwd: mkdtempSync(join(tmpdir(), "librarian-")),
    env: {
      ...process.env,
      LIBRARIAN_PORT: String(port),
      LIBRARIAN_HOST: "127.0.0.1",
      LIBRARIAN_ALLOWED_ORIGINS: ORIGIN,
      LIBRARIAN_TRACE_TOKEN: TOKEN,
      OLLAMA_URL: `http://127.0.0.1:${fakePort}`,
      OPENAI_API_KEY: "",
    },
    stdio: "ignore",
  });
  await waitFor(`${base}/health`);
}, 30_000);

afterAll(async () => {
  gateway?.kill();
  await new Promise<void>((done) => fake?.close(() => done()));
});

describe("P1-02 gateway hardening", () => {
  it("rejects a POST from a foreign origin", async () => {
    const response = await fetch(`${base}/propose`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ notes: [] }),
    });
    expect(response.status).toBe(403);
  });

  it("rejects a non-JSON content type", async () => {
    const response = await fetch(`${base}/propose`, {
      method: "POST",
      headers: { "content-type": "text/plain", origin: ORIGIN },
      body: "notes",
    });
    expect(response.status).toBe(415);
  });

  it("returns 401 for an unauthenticated /traces", async () => {
    expect((await fetch(`${base}/traces`)).status).toBe(401);
  });

  it("traces counters only, never note text", async () => {
    const secret = "SECRET-NOTE-TEXT-XYZ";
    const response = await fetch(`${base}/propose`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify({
        notes: [
          {
            id: "a",
            title: "A",
            type: "concept",
            path: "a.md",
            links: [],
            summary: secret,
            text: "A shared note about retrieval.",
          },
          {
            id: "b",
            title: "B",
            type: "concept",
            path: "b.md",
            links: [],
            summary: "B",
            text: "Another note about links.",
          },
        ],
      }),
    });
    expect(response.status).toBe(200);
    const traces = await (await fetch(`${base}/traces?token=${TOKEN}`)).text();
    expect(traces).not.toContain(secret);
    expect(traces).toContain("propose");
  });
});

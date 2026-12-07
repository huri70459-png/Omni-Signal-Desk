import { spawn } from "node:child_process";
import { createServer } from "node:http";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { after, before, describe, it } from "node:test";
import assert from "node:assert/strict";

const GATEWAY = resolve(process.cwd(), "server/librarian.mjs");
const ORIGIN = "http://app.test";
const TOKEN = "trace-token-for-tests";

let fake;
let gateway;
let base = "";
let modelAnswer = { proposals: [] };
let embedMode = "ok";

const linkAnswer = {
  proposals: [
    {
      kind: "link",
      targets: ["a", "b"],
      cites: [
        { noteId: "a", quote: "rooftop unit replaced" },
        { noteId: "b", quote: "rooftop unit invoice" },
      ],
      rationale: "Both notes name the same rooftop unit.",
      confidence: 0.82,
    },
  ],
};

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

before(async () => {
  fake = createServer((req, res) => {
    if (req.url === "/api/tags") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ models: [{ name: "qwen3:8b" }] }));
      return;
    }
    if (req.url === "/api/chat") {
      res.writeHead(200, { "content-type": "application/json" });
      res.end(
        JSON.stringify({
          message: { content: JSON.stringify(modelAnswer) },
          eval_count: 7,
        }),
      );
      return;
    }
    if (req.url === "/api/embed") {
      if (embedMode === "missing") {
        res.writeHead(404, { "content-type": "application/json" });
        res.end(JSON.stringify({ error: "model 'nomic-embed-text' not found" }));
        return;
      }
      res.writeHead(200, { "content-type": "application/json" });
      res.end(JSON.stringify({ embeddings: [[3, 4, 0, 0, 0, 0, 0, 0]] }));
      return;
    }
    res.writeHead(404).end();
  });
  await new Promise((done) => fake.listen(0, "127.0.0.1", done));
  const address = fake.address();
  const fakePort = typeof address === "object" && address ? address.port : 0;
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
});

after(() => {
  gateway?.kill();
  fake?.close();
});

describe("P1-02 gateway hardening", () => {
  it("rejects a POST from a foreign origin", async () => {
    const response = await fetch(`${base}/propose`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ notes: [] }),
    });
    assert.equal(response.status, 403);
  });

  it("rejects a non-JSON content type", async () => {
    const response = await fetch(`${base}/propose`, {
      method: "POST",
      headers: { "content-type": "text/plain", origin: ORIGIN },
      body: "notes",
    });
    assert.equal(response.status, 415);
  });

  it("returns 401 for an unauthenticated /traces", async () => {
    const response = await fetch(`${base}/traces`);
    assert.equal(response.status, 401);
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
            text: `${secret} rooftop unit replaced`,
          },
          {
            id: "b",
            title: "B",
            type: "concept",
            path: "b.md",
            links: [],
            summary: "B",
            text: "rooftop unit invoice",
          },
        ],
      }),
    });
    assert.equal(response.status, 200);
    const traces = await (await fetch(`${base}/traces?token=${TOKEN}`)).text();
    assert.equal(traces.includes(secret), false);
    assert.equal(traces.includes("propose"), true);
  });
});

describe("P1-03 typed proposals with verified citations", () => {
  const notes = [
    {
      id: "a",
      title: "Apex rooftop",
      type: "concept",
      path: "apex/rooftop.md",
      links: [],
      summary: "Unit 4",
      text: "Unit 4 rooftop unit replaced in June after the noise complaint.",
    },
    {
      id: "b",
      title: "Apex invoice",
      type: "client",
      path: "apex/invoice.md",
      links: [],
      summary: "June invoice",
      text: "The rooftop unit invoice for June was paid late.",
    },
  ];

  function propose(body) {
    return fetch(`${base}/propose`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN },
      body: JSON.stringify(body),
    });
  }

  it("returns a typed proposal whose citations are verbatim", async () => {
    modelAnswer = linkAnswer;
    const response = await propose({ notes });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.proposals.length, 1);
    const [proposal] = body.proposals;
    assert.equal(proposal.kind, "link");
    assert.deepEqual(proposal.targets, ["a", "b"]);
    assert.equal(proposal.cites.length, 2);
    assert.match(proposal.id, /^model:[0-9a-f]{12}$/);
    for (const cite of proposal.cites) {
      const text = notes.find((note) => note.id === cite.noteId).text;
      assert.equal(text.includes(cite.quote), true, `${cite.quote} must be in ${cite.noteId}`);
    }
  });

  it("gives the same id to the same proposal, so a model refresh cannot duplicate it", async () => {
    modelAnswer = linkAnswer;
    const first = await (await propose({ notes })).json();
    modelAnswer = { proposals: [{ ...linkAnswer.proposals[0], rationale: "Same evidence, reworded." }] };
    const second = await (await propose({ notes })).json();
    assert.equal(first.proposals[0].id, second.proposals[0].id);
  });

  it("rejects a fabricated quote with 422 instead of passing it on", async () => {
    modelAnswer = {
      proposals: [
        {
          kind: "retire",
          targets: ["a"],
          cites: [{ noteId: "a", quote: "the boiler was condemned by the council" }],
          rationale: "Invented evidence.",
          confidence: 0.9,
        },
      ],
    };
    const response = await propose({ notes });
    assert.equal(response.status, 422);
    const body = await response.json();
    assert.equal(body.invalid.length, 1);
    assert.match(body.invalid[0].reason, /not in note/);
    assert.equal(body.proposals, undefined);
  });

  it("rejects a quote attributed to the wrong note", async () => {
    modelAnswer = {
      proposals: [
        {
          kind: "retire",
          targets: ["a"],
          cites: [{ noteId: "b", quote: "Unit 4 rooftop unit replaced" }],
          rationale: "Real sentence, wrong note.",
          confidence: 0.9,
        },
      ],
    };
    const response = await propose({ notes });
    assert.equal(response.status, 422);
  });

  it("rejects an untyped legacy proposal", async () => {
    modelAnswer = {
      proposals: [{ title: "Link a and b", rationale: "Shared subject.", confidence: 0.9, sourceIds: ["a", "b"] }],
    };
    const response = await propose({ notes });
    assert.equal(response.status, 422);
    const body = await response.json();
    assert.match(body.invalid[0].reason, /Unknown kind/);
  });

  it("rejects an unknown note id", async () => {
    modelAnswer = {
      proposals: [
        {
          kind: "link",
          targets: ["a", "ghost"],
          cites: [{ noteId: "a", quote: "rooftop unit replaced" }],
          rationale: "Ghost target.",
          confidence: 0.6,
        },
      ],
    };
    const response = await propose({ notes });
    assert.equal(response.status, 422);
    const body = await response.json();
    assert.match(body.invalid[0].reason, /Unknown note id/);
  });

  it("accepts rename and retag only with a valid value", async () => {
    modelAnswer = {
      proposals: [
        {
          kind: "rename",
          targets: ["a"],
          value: "Apex rooftop, unit 4",
          cites: [{ noteId: "a", quote: "rooftop unit replaced" }],
          rationale: "Name the unit.",
          confidence: 0.7,
        },
        {
          kind: "retag",
          targets: ["b"],
          value: "invoice",
          cites: [{ noteId: "b", quote: "rooftop unit invoice" }],
          rationale: "Not a note type.",
          confidence: 0.6,
        },
      ],
    };
    const response = await propose({ notes });
    assert.equal(response.status, 422);
    const body = await response.json();
    assert.match(body.invalid[0].reason, /retag needs one of/);
  });
});

describe("P2-06 embedding proxy", () => {
  const embed = (body, headers = {}) =>
    fetch(`${base}/embed`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: ORIGIN, ...headers },
      body: typeof body === "string" ? body : JSON.stringify(body),
    });

  it("applies the same origin and content-type gates as /propose", async () => {
    const foreign = await fetch(`${base}/embed`, {
      method: "POST",
      headers: { "content-type": "application/json", origin: "https://evil.example" },
      body: JSON.stringify({ text: "hello" }),
    });
    assert.equal(foreign.status, 403);
    const plain = await embed({ text: "hello" }, { "content-type": "text/plain" });
    assert.equal(plain.status, 415);
  });

  it("rejects empty and oversized text without calling the model", async () => {
    assert.equal((await embed({ text: "   " })).status, 400);
    const oversized = await embed({ text: "x".repeat(4001) });
    assert.equal(oversized.status, 413);
  });

  it("returns a unit vector from the Ollama embedding endpoint", async () => {
    embedMode = "ok";
    const response = await embed({ text: "apartment rooftop unit" });
    assert.equal(response.status, 200);
    const body = await response.json();
    assert.equal(body.model, "nomic-embed-text");
    assert.equal(body.dim, 8);
    const norm = Math.hypot(...body.vector);
    assert.ok(Math.abs(norm - 1) < 1e-9, `expected a unit vector, got norm ${norm}`);
  });

  it("answers 503 with the pull hint when the embedding model is missing", async () => {
    embedMode = "missing";
    try {
      const response = await embed({ text: "apartment rooftop unit" });
      assert.equal(response.status, 503);
      const body = await response.json();
      assert.equal(body.provider, "none");
      assert.match(body.error, /ollama pull nomic-embed-text/);
    } finally {
      embedMode = "ok";
    }
  });
});

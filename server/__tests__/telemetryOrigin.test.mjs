import assert from "node:assert/strict";
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { createServer } from "node:net";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { after, before, describe, it } from "node:test";

const GATEWAY = new URL("../librarian.mjs", import.meta.url).pathname;
const ALLOWED = "http://allowed.example";

let gateway;
let base;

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

/* Opens the stream and reads the first chunk, then hangs up so the gateway's
 * tick timer is cleared by req.on("close"). */
async function firstChunk(headers) {
  const controller = new AbortController();
  const response = await fetch(`${base}/telemetry`, { headers, signal: controller.signal });
  if (!response.ok) {
    controller.abort();
    return { response, chunk: "" };
  }
  const reader = response.body.getReader();
  let chunk = "";
  const deadline = Date.now() + 5000;
  while (Date.now() < deadline) {
    const { value, done } = await reader.read();
    if (done) break;
    chunk += Buffer.from(value).toString("utf8");
    if (chunk.includes("data: ")) break;
  }
  controller.abort();
  return { response, chunk };
}

function countOccurrences(text, needle) {
  return text.split(needle).length - 1;
}

/* Opens a stream and leaves it open; `readUntil` pulls chunks until the buffer
 * satisfies the predicate or the deadline passes. */
async function openStream(headers = {}) {
  const controller = new AbortController();
  const response = await fetch(`${base}/telemetry`, { headers, signal: controller.signal });
  const reader = response.body.getReader();
  let text = "";
  return {
    response,
    async readUntil(predicate, deadlineMs = 8000) {
      const deadline = Date.now() + deadlineMs;
      while (!predicate(text) && Date.now() < deadline) {
        const { value, done } = await reader.read();
        if (done) break;
        text += Buffer.from(value).toString("utf8");
      }
      return text;
    },
    close() {
      controller.abort();
    },
  };
}

before(async () => {
  const port = await freePort();
  base = `http://127.0.0.1:${port}`;
  gateway = spawn(process.execPath, [GATEWAY], {
    cwd: mkdtempSync(join(tmpdir(), "librarian-telemetry-")),
    env: {
      ...process.env,
      LIBRARIAN_PORT: String(port),
      LIBRARIAN_HOST: "127.0.0.1",
      LIBRARIAN_ALLOWED_ORIGINS: ALLOWED,
      OLLAMA_URL: "http://127.0.0.1:9",
      E2B_API_KEY: "",
      OPENAI_API_KEY: "",
      /* Two streams must receive a few ticks inside a test's patience. */
      TELEMETRY_INTERVAL_MS: "500",
    },
    stdio: "ignore",
  });
  await waitFor(`${base}/health`);
});

after(() => {
  gateway?.kill();
});

describe("P1 telemetry stream origin", () => {
  it("refuses a foreign origin", async () => {
    const response = await fetch(`${base}/telemetry`, { headers: { origin: "https://evil.example" } });
    assert.equal(response.status, 403);
    const body = await response.json();
    assert.match(body.error, /Origin not allowed/);
  });

  it("serves the app's own stream, which arrives without an Origin header", async () => {
    const { response, chunk } = await firstChunk({});
    assert.equal(response.status, 200);
    assert.match(response.headers.get("content-type"), /text\/event-stream/);
    assert.ok(chunk.includes("retry: 3000"));
    assert.ok(chunk.includes("data: "));
  });

  it("serves an origin listed in LIBRARIAN_ALLOWED_ORIGINS", async () => {
    const { response } = await firstChunk({ origin: ALLOWED });
    assert.equal(response.status, 200);
  });

  it("serves a localhost origin so a Vite dev server keeps working", async () => {
    const { response } = await firstChunk({ origin: "http://localhost:3000" });
    assert.equal(response.status, 200);
  });
});

describe("dashboard streams share the telemetry feed", () => {
  const tick = (text) => countOccurrences(text, '"type":"SYSTEM_PERFORMANCE"');

  it("keeps both of two concurrent streams fed", async () => {
    const first = await openStream();
    const second = await openStream();
    try {
      const [firstText, secondText] = await Promise.all([
        first.readUntil((text) => tick(text) >= 2),
        second.readUntil((text) => tick(text) >= 2),
      ]);
      assert.ok(tick(firstText) >= 2, `first stream saw ${tick(firstText)} ticks`);
      assert.ok(tick(secondText) >= 2, `second stream saw ${tick(secondText)} ticks`);
    } finally {
      first.close();
      second.close();
    }
  });

  it("keeps the remaining stream alive when the other hangs up", async () => {
    const leaving = await openStream();
    const staying = await openStream();
    try {
      await staying.readUntil((text) => tick(text) >= 1);
      leaving.close();
      const after = await staying.readUntil((text) => tick(text) >= 2);
      assert.ok(tick(after) >= 2, `remaining stream saw ${tick(after)} ticks after the other left`);
    } finally {
      staying.close();
      leaving.close();
    }
  });
});

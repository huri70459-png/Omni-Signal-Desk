import assert from "node:assert/strict";
import test from "node:test";
import { MAX_CODE_CHARS, assertSafeUrl, createSandboxEngine, shellQuote } from "../sandbox.mjs";

function fakeSdk({ exitCode = 0, stdout = "ok", stderr = "", onCreate } = {}) {
  const events = { writes: [], runs: [], created: [], killed: 0 };
  const sandbox = {
    sandboxId: "sbx_fake",
    files: {
      write: async (path, content) => {
        events.writes.push({ path, content });
      },
    },
    commands: {
      run: async (cmd, options) => {
        events.runs.push({ cmd, options });
        if (exitCode !== 0) {
          const error = new Error(`command exited ${exitCode}`);
          error.exitCode = exitCode;
          error.stdout = stdout;
          error.stderr = stderr;
          throw error;
        }
        return { exitCode, stdout, stderr };
      },
    },
    kill: async () => {
      events.killed += 1;
      return true;
    },
  };
  return {
    events,
    module: {
      Sandbox: {
        create: async (template, options) => {
          events.created.push({ template, options });
          if (onCreate) onCreate(template, options);
          return sandbox;
        },
      },
    },
  };
}

function engineWith(sdk, overrides = {}) {
  const emitted = [];
  const engine = createSandboxEngine({
    apiKey: "test-key",
    templateId: "",
    loadSdk: async () => sdk.module,
    emit: (event) => emitted.push(event),
    now: () => 1_000,
    ...overrides,
  });
  return { engine, emitted };
}

test("start creates a base sandbox by default and emits SANDBOX_START", async () => {
  const sdk = fakeSdk();
  const { engine, emitted } = engineWith(sdk);
  const started = await engine.start({ plan: "1. build\n2. ship" });
  assert.equal(started.sandboxId, "sbx_fake");
  assert.equal(sdk.events.created[0].template, "base");
  assert.equal(sdk.events.created[0].options.apiKey, "test-key");
  assert.equal(emitted[0].type, "SANDBOX_START");
  assert.equal(emitted[0].payload.sandboxId, "sbx_fake");
});

test("a missing API key is one clear error, not an SDK import", async () => {
  const { engine } = engineWith(fakeSdk(), { apiKey: "" });
  await assert.rejects(() => engine.start({ plan: "x" }), /E2B_API_KEY is not set/);
});

test("an unavailable SDK says so instead of crashing the server", async () => {
  const { engine } = engineWith(fakeSdk(), {
    loadSdk: async () => {
      throw new Error("Cannot find package 'e2b'");
    },
  });
  await assert.rejects(() => engine.start({ plan: "x" }), /e2b SDK is unavailable/);
});

test("executeCodeInSandbox writes the file, runs it and reports the exit", async () => {
  const sdk = fakeSdk({ stdout: "built 3 pages" });
  const { engine, emitted } = engineWith(sdk);
  const { sandbox } = await engine.start({ plan: "1. build" });
  const result = await engine.executeCodeInSandbox({ sandbox, code: "print('built 3 pages')", language: "python" });
  assert.equal(result.exitCode, 0);
  assert.equal(result.path, "/tmp/agent_task.py");
  assert.equal(result.output, "built 3 pages");
  assert.equal(sdk.events.writes[0].path, "/tmp/agent_task.py");
  assert.equal(sdk.events.runs[0].cmd, "python3 '/tmp/agent_task.py'");
  assert.deepEqual(
    emitted.map((event) => event.type),
    ["SANDBOX_START", "SANDBOX_EXEC_START", "SANDBOX_EXEC_END"],
  );
});

test("a non-zero exit from the sandbox command is a result, not a throw", async () => {
  const sdk = fakeSdk({ exitCode: 2, stdout: "step 1 ok", stderr: "step 2 failed" });
  const { engine, emitted } = engineWith(sdk);
  const { sandbox } = await engine.start({ plan: "1. build" });
  const result = await engine.executeCodeInSandbox({ sandbox, code: "raise SystemExit(2)" });
  assert.equal(result.exitCode, 2);
  assert.match(result.output, /step 2 failed/);
  assert.equal(emitted.at(-1).type, "SANDBOX_EXEC_END");
  assert.equal(emitted.at(-1).payload.exitCode, 2);
});

test("empty, oversized and unsupported code is refused before anything runs", async () => {
  const sdk = fakeSdk();
  const { engine } = engineWith(sdk);
  const { sandbox } = await engine.start({ plan: "1. build" });
  await assert.rejects(() => engine.executeCodeInSandbox({ sandbox, code: "  " }), /no code to execute/);
  await assert.rejects(
    () => engine.executeCodeInSandbox({ sandbox, code: "x".repeat(MAX_CODE_CHARS + 1) }),
    /over the/,
  );
  await assert.rejects(
    () => engine.executeCodeInSandbox({ sandbox, code: "print(1)", language: "ruby" }),
    /unsupported language/,
  );
  assert.equal(sdk.events.runs.length, 0);
});

test("browsing quotes the URL and refuses private or non-http targets", async () => {
  const sdk = fakeSdk({ stdout: "200" });
  const { engine, emitted } = engineWith(sdk);
  const { sandbox } = await engine.start({ plan: "1. read the page" });
  const result = await engine.browseWebInSandbox({ sandbox, url: "https://example.com/a'b?x=1" });
  assert.equal(result.statusCode, 200);
  assert.match(sdk.events.runs[0].cmd, /'https:\/\/example\.com\/a'\\''b\?x=1'/);

  await assert.rejects(() => engine.browseWebInSandbox({ sandbox, url: "file:///etc/passwd" }), /refused file:/);
  await assert.rejects(() => engine.browseWebInSandbox({ sandbox, url: "http://127.0.0.1:4319" }), /private host/);
  await assert.rejects(() => engine.browseWebInSandbox({ sandbox, url: "http://169.254.169.254/latest" }), /private host/);
  await assert.rejects(() => engine.browseWebInSandbox({ sandbox, url: "http://10.1.2.3/" }), /private host/);
  await assert.rejects(() => engine.browseWebInSandbox({ sandbox, url: "http://192.168.1.5/" }), /private host/);
  await assert.rejects(() => engine.browseWebInSandbox({ sandbox, url: "http://0.1.2.3/" }), /private host/);
  assert.equal(assertSafeUrl("http://93.184.216.34/").hostname, "93.184.216.34");
  assert.match(emitted.at(-1).type, /SANDBOX_BROWSE/);
});

test("writeToSandbox records the plan and emits TASK_WRITTEN_TO_SANDBOX", async () => {
  const sdk = fakeSdk();
  const { engine, emitted } = engineWith(sdk);
  const { sandbox } = await engine.start({ plan: "1. a\n2. b" });
  const written = await engine.writeToSandbox({ sandbox, path: "/tmp/plan.md", content: "1. a\n2. b", plan: "1. a\n2. b" });
  assert.equal(written.bytes, 9);
  const event = emitted.at(-1);
  assert.equal(event.type, "TASK_WRITTEN_TO_SANDBOX");
  assert.equal(event.payload.planLines, 2);
});

test("kill releases the sandbox and emits SANDBOX_KILL once", async () => {
  const sdk = fakeSdk();
  const { engine, emitted } = engineWith(sdk);
  const { sandbox } = await engine.start({ plan: "1. build" });
  assert.equal(await engine.kill(sandbox), true);
  assert.equal(sdk.events.killed, 1);
  assert.equal(emitted.at(-1).type, "SANDBOX_KILL");
});

test("shellQuote and assertSafeUrl reject what they should", () => {
  assert.equal(shellQuote("it's"), `'it'\\''s'`);
  assert.equal(assertSafeUrl("https://example.com/x").hostname, "example.com");
  assert.throws(() => assertSafeUrl("javascript:alert(1)"), /refused javascript:/);
  assert.throws(() => assertSafeUrl("not a url"), /not an absolute URL/);
});

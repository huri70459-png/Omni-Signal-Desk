import assert from "node:assert/strict";
import test from "node:test";
import { MAX_CODE_CHARS, assertSafeUrl, createSandboxEngine, shellQuote } from "../../packages/core/src/sandbox.mjs";
import { classifyCommandRisk } from "../../packages/core/src/sandbox.mjs";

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

test("rm flag order does not bypass the approval gate", () => {
  for (const command of [
    "rm -v -rf /tmp/x",
    "rm -i -rf /tmp/x",
    "rm --recursive --force /tmp/x",
    "rm --force /tmp/x",
  ]) {
    const risk = classifyCommandRisk(command);
    assert.equal(risk.dangerous, true, `${command} must be gated`);
    assert.equal(risk.riskLevel, "critical");
    assert.equal(risk.reason, "recursive or forced delete (rm -r/-f)");
  }
});

test("the five original rm cases keep the reason string byte-for-byte", () => {
  for (const command of ["rm -rf /tmp/x", "rm -fr /tmp/x", "rm -r /tmp/x", "rm -f /tmp/x", "sudo rm -rf /"]) {
    const risk = classifyCommandRisk(command);
    assert.equal(risk.dangerous, true, `${command} must stay gated`);
    assert.equal(risk.riskLevel, "critical");
    assert.equal(risk.reason, "recursive or forced delete (rm -r/-f)");
  }
});

test("separators and quotes do not hide a recursive delete", () => {
  const cases = [
    ["true;rm", "true;rm -rf /tmp/x"],
    ["cd /tmp;rm", "cd /tmp;rm -rf /tmp/x"],
    ["echo hi|rm", "echo hi|rm -rf /tmp/x"],
    ["(rm", "(rm -rf /tmp/x)"],
    ["`rm", "`rm -rf /tmp/x`"],
    ["$(rm", "$(rm -rf /tmp/x)"],
    ["&rm", "&rm -rf /tmp/x"],
    ['bash -c "rm"', 'bash -c "rm -rf /tmp/x"'],
    ["sh -c 'rm'", "sh -c 'rm -rf /tmp/x'"],
    ["rm -R", "rm -R /tmp/x"],
    ["rm -Rv", "rm -Rv /tmp/x"],
  ];
  assert.equal(cases.length, 11);
  for (const [shape, command] of cases) {
    const risk = classifyCommandRisk(command);
    assert.equal(risk.dangerous, true, `${shape} (${command}) must be gated`);
    assert.equal(risk.riskLevel, "critical", shape);
    assert.equal(risk.reason, "recursive or forced delete (rm -r/-f)", shape);
  }
});

test("a -- before the operand still leaves rm open", () => {
  for (const command of ["rm -- -rf /tmp/x", "rm -- --force /tmp/x", "python3 '/tmp/agent_task.py'"]) {
    const risk = classifyCommandRisk(command);
    assert.equal(risk.dangerous, false, `${command} must stay open`);
    assert.equal(risk.reason, "");
  }
});

test("the at-cap rm flag train is still gated and classifies in under 10 ms", () => {
  const command = "rm -" + "r".repeat(7996);
  assert.equal(command.length, 8000);
  const started = performance.now();
  const risk = classifyCommandRisk(command);
  const elapsed = performance.now() - started;
  assert.ok(elapsed < 10, `classification took ${elapsed.toFixed(1)} ms`);
  assert.equal(risk.dangerous, true);
  assert.equal(risk.reason, "recursive or forced delete (rm -r/-f)");
});

test("commands over MAX_COMMAND_CHARS fail closed with the cap reason", () => {
  for (const command of ["rm -" + "r".repeat(7997), "rm -" + "r".repeat(20000)]) {
    assert.ok(command.length > 8000);
    const started = performance.now();
    const risk = classifyCommandRisk(command);
    const elapsed = performance.now() - started;
    assert.equal(risk.dangerous, true, `an over-cap command must never be dangerous:false`);
    assert.equal(risk.riskLevel, "critical");
    assert.equal(risk.reason, "command exceeds MAX_COMMAND_CHARS (8000)");
    assert.ok(elapsed < 10, `classification took ${elapsed.toFixed(1)} ms`);
  }
});

test("runCommand refuses an over-cap command before executing it, even when approved", async () => {
  const sdk = fakeSdk();
  const { engine } = engineWith(sdk, { requestApproval: async () => true });
  const { sandbox } = await engine.start({ plan: "1. clean" });
  await assert.rejects(
    () => engine.runCommand(sandbox, "rm -" + "r".repeat(20000)),
    /command exceeds MAX_COMMAND_CHARS \(8000\)/,
  );
  assert.equal(sdk.events.runs.length, 0, "an over-cap command must never reach the sandbox");
});

test("IPv4 private ranges are read through a general dotted-quad parse, not four octets only", async () => {
  const sdk = fakeSdk({ stdout: "200" });
  const { engine } = engineWith(sdk);
  const { sandbox } = await engine.start({ plan: "1. read" });
  // WHATWG IPv4 literals may use one to four parts (the last fills the bytes
  // the earlier ones leave) and may carry a trailing dot, so "127.1" and
  // "0x7f.0.0.1" are both 127.0.0.1 and must be refused.
  const privateHosts = [
    "http://127.1/",
    "http://127.0.1/",
    "http://0x7f.0.0.1/",
    "http://0177.0.0.1/",
    "http://2130706433/",
    "http://127.0.0.1./",
    "http://10.1/",
    "http://192.168.1/",
    "http://172.16.5.4/",
  ];
  for (const url of privateHosts) {
    assert.throws(() => assertSafeUrl(url), /private host/, `${url} must be refused`);
    await assert.rejects(() => engine.browseWebInSandbox({ sandbox, url }), /private host/, `${url} must not be browsed`);
  }
  assert.equal(sdk.events.runs.length, 0, "no private URL may reach the sandbox");
  assert.equal(assertSafeUrl("http://93.184.216.34./").hostname, "93.184.216.34");
});

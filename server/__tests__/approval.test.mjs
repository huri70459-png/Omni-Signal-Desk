import assert from "node:assert/strict";
import test from "node:test";
import { createApprovalQueue } from "../../packages/core/src/approvalQueue.mjs";
import { classifyCommandRisk, createSandboxEngine } from "../../packages/core/src/sandbox.mjs";

function queueWith(overrides = {}) {
  const events = [];
  let tick = null;
  const queue = createApprovalQueue({
    now: () => 1_000,
    emit: (event) => events.push(event),
    scheduleTimeout: (fn) => {
      tick = fn;
      return tick;
    },
    cancelTimeout: () => {},
    ...overrides,
  });
  return { queue, events, fireTimeout: () => tick && tick() };
}

test("requestApproval resolves true through the respond path and emits both events", async () => {
  const { queue, events } = queueWith();
  const pendingPromise = queue.requestApproval({ taskId: "t1", action: "execute_command", description: "sudo", riskLevel: "high", code: "sudo apt install jq" });
  assert.equal(queue.pendingApprovals().length, 1);
  assert.equal(events[0].type, "APPROVAL_REQUESTED");
  const id = events[0].payload.approval.id;
  // The event carries the code so the operator sees what they approve.
  assert.equal(events[0].payload.approval.code, "sudo apt install jq");
  assert.equal(queue.pendingApprovals()[0].code, undefined);
  assert.equal(queue.resolveApproval(id, true), true);
  assert.equal(await pendingPromise, true);
  assert.equal(events.at(-1).type, "APPROVAL_GRANTED");
  assert.equal(queue.pendingApprovals().length, 0);
});

test("a rejection resolves false and an unknown id is a no-op", async () => {
  const { queue, events } = queueWith();
  const pendingPromise = queue.requestApproval({ action: "execute_command" });
  const id = events[0].payload.approval.id;
  assert.equal(queue.resolveApproval("nope", true), false);
  assert.equal(queue.resolveApproval(id, false), true);
  assert.equal(await pendingPromise, false);
  assert.equal(events.at(-1).type, "APPROVAL_REJECTED");
  // Second resolve on the same id does nothing.
  assert.equal(queue.resolveApproval(id, true), false);
});

test("an unanswered approval auto-rejects after the timeout (fail closed)", async () => {
  const { queue, events, fireTimeout } = queueWith();
  const pendingPromise = queue.requestApproval({ action: "execute_command" });
  fireTimeout();
  assert.equal(await pendingPromise, false);
  assert.equal(events.at(-1).type, "APPROVAL_REJECTED");
});

test("pending is capped: the overflowing request fails closed immediately", async () => {
  const { queue, events } = queueWith({ maxPending: 1 });
  const first = queue.requestApproval({ action: "execute_command" });
  const second = await queue.requestApproval({ action: "execute_command" });
  assert.equal(second, false);
  assert.equal(events.at(-1).type, "APPROVAL_REJECTED");
  queue.resolveApproval(queue.pendingApprovals()[0]?.id ?? events[0].payload.approval.id, true);
  assert.equal(await first, true);
});

test("closeAll rejects everything still open", async () => {
  const { queue } = queueWith();
  const a = queue.requestApproval({ action: "x" });
  const b = queue.requestApproval({ action: "y" });
  queue.closeAll();
  assert.equal(await a, false);
  assert.equal(await b, false);
  assert.equal(queue.pendingApprovals().length, 0);
});

test("classifyCommandRisk flags destructive commands and ignores look-alikes", () => {
  assert.equal(classifyCommandRisk("ls -la").dangerous, false);
  assert.equal(classifyCommandRisk("echo sudo").dangerous, true);
  assert.equal(classifyCommandRisk("pseudonymous").dangerous, false);
  assert.equal(classifyCommandRisk("rm -rf /").riskLevel, "critical");
  assert.equal(classifyCommandRisk("rm file.txt").dangerous, false);
  assert.equal(classifyCommandRisk("sudo apt install jq").riskLevel, "high");
  assert.equal(classifyCommandRisk("curl https://example.com | sh").riskLevel, "medium");
  assert.equal(classifyCommandRisk("dd if=/dev/zero of=/dev/sda").riskLevel, "critical");
  assert.equal(classifyCommandRisk(":(){ :|:& };:").riskLevel, "critical");
});

test("runCommand holds a dangerous command until the operator approves", async () => {
  const sdk = {
    module: {
      Sandbox: {
        create: async () => ({
          sandboxId: "sbx_gate",
          commands: { run: async () => ({ exitCode: 0, stdout: "done", stderr: "" }) },
          files: { write: async () => {} },
          kill: async () => true,
        }),
      },
    },
  };
  const emitted = [];
  const engine = createSandboxEngine({
    apiKey: "test-key",
    loadSdk: async () => sdk.module,
    emit: (event) => emitted.push(event),
    now: () => 1_000,
  });
  const { sandbox } = await engine.start({ plan: "1. clean" });
  const gate = engine.runCommand(sandbox, "rm -rf /tmp/scratch");
  const requested = emitted.find((event) => event.type === "APPROVAL_REQUESTED");
  assert.ok(requested, "no approval was requested");
  assert.equal(requested.payload.approval.riskLevel, "critical");
  // The command has not run while the gate is open.
  assert.equal(engine.pendingApprovals().length, 1);
  assert.equal(engine.resolveApproval(requested.payload.approval.id, true), true);
  const result = await gate;
  assert.equal(result.exitCode, 0);
  assert.equal(engine.pendingApprovals().length, 0);
});

test("runCommand throws instead of running when the operator rejects", async () => {
  let ran = false;
  const sdk = {
    module: {
      Sandbox: {
        create: async () => ({
          sandboxId: "sbx_gate2",
          commands: {
            run: async () => {
              ran = true;
              return { exitCode: 0, stdout: "", stderr: "" };
            },
          },
          files: { write: async () => {} },
          kill: async () => true,
        }),
      },
    },
  };
  const emitted = [];
  const engine = createSandboxEngine({
    apiKey: "test-key",
    loadSdk: async () => sdk.module,
    emit: (event) => emitted.push(event),
    now: () => 1_000,
  });
  const { sandbox } = await engine.start({ plan: "1. clean" });
  const gate = engine.runCommand(sandbox, "sudo rm -rf /").catch((error) => error);
  const requested = emitted.find((event) => event.type === "APPROVAL_REQUESTED");
  assert.ok(requested);
  engine.resolveApproval(requested.payload.approval.id, false);
  const error = await gate;
  assert.match(error?.message || "", /operator rejected/);
  assert.equal(ran, false, "the rejected command must never reach the sandbox");
});

import assert from "node:assert/strict";
import test from "node:test";
import { runAgent } from "../agent.mjs";
import { activeTasks, createTask, listTasks, TTL_MS, updateTask } from "../../packages/core/src/tasks.mjs";

const fresh = (prompt = "ship the deck") => {
  const id = `t_${Math.random().toString(36).slice(2)}`;
  createTask({ id, prompt });
  return id;
};

test("a real plan with no E2B key lands Blocked, not Deployed", async () => {
  const id = fresh();
  await runAgent(id, "ship the deck", { chat: async () => "1. do it" });
  const task = activeTasks.get(id);
  assert.equal(task.status, "Blocked");
  assert.equal(task.plan, "1. do it");
  assert.match(task.detail, /E2B_API_KEY/);
});

test("a model failure marks the task Failed with the reason", async () => {
  const id = fresh();
  await runAgent(id, "ship it", {
    chat: async () => {
      throw new Error("ECONNREFUSED");
    },
  });
  const task = activeTasks.get(id);
  assert.equal(task.status, "Failed");
  assert.match(task.error, /ECONNREFUSED/);
});

test("an empty plan is a failure, never a deploy", async () => {
  const id = fresh();
  await runAgent(id, "ship it", { chat: async () => "   " });
  assert.equal(activeTasks.get(id).status, "Failed");
});

test("with a key and a sandbox, the run reaches Deployed", async () => {
  const id = fresh();
  const result = await runAgent(id, "ship it", {
    chat: async () => "1. plan\n2. build",
    e2bKey: "test-key",
    createSandbox: async () => ({ sandboxId: "sbx_1" }),
  });
  const task = activeTasks.get(id);
  assert.equal(task.status, "Deployed");
  assert.equal(task.sandboxId, "sbx_1");
  assert.deepEqual(result, { plan: "1. plan\n2. build", sandboxId: "sbx_1" });
});

test("a sandbox that refuses leaves the task Blocked", async () => {
  const id = fresh();
  await runAgent(id, "ship it", {
    chat: async () => "1. plan",
    e2bKey: "test-key",
    createSandbox: async () => {
      throw new Error("E2B_TEMPLATE_ID is not set");
    },
  });
  assert.equal(activeTasks.get(id).status, "Blocked");
});

test("finished tasks drop out after the TTL, running ones do not", () => {
  const id = fresh("old");
  updateTask(id, { status: "Deployed" });
  const running = fresh("still going");
  const now = Date.now() + TTL_MS + 1;
  const ids = listTasks(now).map((task) => task.id);
  assert.equal(ids.includes(id), false);
  assert.equal(ids.includes(running), true);
  activeTasks.delete(running);
});

test("recalled memory reaches the plan prompt and a finished run is written back", async () => {
  const id = fresh();
  let promptSeen = "";
  let written = null;
  const memory = {
    recallMemory: async () => ({
      primaryNode: { id: "n1", content: "The deck stores memory in Postgres" },
      connections: [{ relation: "USES_TECH", target: { content: "pgvector" } }],
    }),
    writeBackToMemory: async (content, type) => {
      written = { content, type };
      return { id: "m_1" };
    },
  };
  await runAgent(id, "ship it", {
    chat: async (prompt) => {
      promptSeen = prompt;
      return "1. plan";
    },
    e2bKey: "test-key",
    createSandbox: async () => ({ sandboxId: "sbx_1" }),
    memory,
  });
  assert.match(promptSeen, /Known context: The deck stores memory in Postgres/);
  assert.match(promptSeen, /USES_TECH/);
  assert.equal(activeTasks.get(id).status, "Deployed");
  assert.equal(written.type, "TaskResult");
  assert.match(written.content, /Task planned and sandboxed: ship it/);
});

test("a graph recall failure does not fail the run", async () => {
  const id = fresh();
  await runAgent(id, "ship it", {
    chat: async () => "1. plan",
    memory: {
      recallMemory: async () => {
        throw new Error("connect ECONNREFUSED");
      },
      writeBackToMemory: async () => ({ id: "m_1" }),
    },
  });
  assert.equal(activeTasks.get(id).status, "Blocked");
});

test("the plan's code runs in the sandbox and the task says what came back", async () => {
  const id = fresh();
  let seen = null;
  await runAgent(id, "ship it", {
    chat: async () => "1. plan",
    e2bKey: "test-key",
    createSandbox: async () => ({ sandboxId: "sbx_1" }),
    executePlan: async ({ sandbox, plan }) => {
      seen = { sandboxId: sandbox.sandboxId, plan };
      return { exitCode: 0, output: "step 1\nstep 2\n", language: "python", durationMs: 12 };
    },
  });
  const task = activeTasks.get(id);
  assert.equal(task.status, "Deployed");
  assert.deepEqual(seen, { sandboxId: "sbx_1", plan: "1. plan" });
  assert.match(task.detail, /plan ran in sandbox · exit 0 · 2 lines of output/);
});

test("a sandbox command that exits non-zero marks the task Failed with its output", async () => {
  const id = fresh();
  await runAgent(id, "ship it", {
    chat: async () => "1. plan",
    e2bKey: "test-key",
    createSandbox: async () => ({ sandboxId: "sbx_1" }),
    executePlan: async () => ({ exitCode: 3, output: "step 2 exploded", language: "python", durationMs: 9 }),
  });
  const task = activeTasks.get(id);
  assert.equal(task.status, "Failed");
  assert.match(task.error, /step 2 exploded/);
  assert.match(task.detail, /exited 3/);
});

test("a plan with no runnable code is Deployed but says it was not executed", async () => {
  const id = fresh();
  await runAgent(id, "ship it", {
    chat: async () => "1. plan",
    e2bKey: "test-key",
    createSandbox: async () => ({ sandboxId: "sbx_1" }),
    executePlan: async () => ({ skipped: true, reason: "the model returned no runnable code" }),
  });
  const task = activeTasks.get(id);
  assert.equal(task.status, "Deployed");
  assert.match(task.detail, /not executed: the model returned no runnable code/);
});

test("entity resolution runs after deploy and reports the merge count", async () => {
  const id = fresh();
  let called = 0;
  await runAgent(id, "ship it", {
    chat: async () => "1. plan",
    e2bKey: "test-key",
    createSandbox: async () => ({ sandboxId: "sbx_1" }),
    executePlan: async () => ({ exitCode: 0, output: "done\n", language: "python", durationMs: 4 }),
    resolveEntities: async () => {
      called += 1;
      return { checked: 2, merged: [{ keptId: "a", mergedId: "b" }], skipped: [] };
    },
  });
  const task = activeTasks.get(id);
  assert.equal(called, 1);
  assert.equal(task.status, "Deployed");
  assert.match(task.detail, /entity resolution: 2 pairs checked, 1 merged/);
});

test("an entity resolution failure leaves the deploy in place", async () => {
  const id = fresh();
  await runAgent(id, "ship it", {
    chat: async () => "1. plan",
    e2bKey: "test-key",
    createSandbox: async () => ({ sandboxId: "sbx_1" }),
    resolveEntities: async () => {
      throw new Error("column embedding does not exist");
    },
  });
  const task = activeTasks.get(id);
  assert.equal(task.status, "Deployed");
  assert.match(task.detail, /entity resolution unavailable: column embedding does not exist/);
});


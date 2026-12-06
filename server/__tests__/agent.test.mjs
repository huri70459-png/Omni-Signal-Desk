import assert from "node:assert/strict";
import test from "node:test";
import { runAgent } from "../agent.mjs";
import { activeTasks, createTask, listTasks, TTL_MS, updateTask } from "../tasks.mjs";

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

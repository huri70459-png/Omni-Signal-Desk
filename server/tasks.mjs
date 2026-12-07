/**
 * In-memory state for agent runs, read by the telemetry stream.
 *
 * A task records the stages the agent actually reached; nothing here advances
 * on a timer. Finished tasks linger for TTL_MS so the deck can show them, then
 * they drop out of listTasks.
 */
export const TTL_MS = 15000;

export const activeTasks = new Map();

export function createTask({ id, prompt, now = Date.now }) {
  const task = {
    id,
    prompt,
    status: "Planning",
    detail: "",
    plan: "",
    sandboxId: null,
    error: null,
    createdAt: now(),
    updatedAt: now(),
  };
  activeTasks.set(id, task);
  return task;
}

export function getTask(id, now = Date.now, ttl = TTL_MS) {
  pruneTasks(now, ttl);
  return activeTasks.get(id) ?? null;
}

export function updateTask(id, patch, now = Date.now) {
  const task = activeTasks.get(id);
  if (!task) return null;
  Object.assign(task, patch, { updatedAt: now() });
  return task;
}

export function pruneTasks(now = Date.now, ttl = TTL_MS) {
  const time = typeof now === "function" ? now() : now;
  for (const [id, task] of activeTasks) {
    const finished =
      task.status === "Deployed" || task.status === "Failed" || task.status === "Blocked";
    if (finished && time - task.updatedAt > ttl) activeTasks.delete(id);
  }
  return activeTasks;
}

export function listTasks(now = Date.now, ttl = TTL_MS) {
  pruneTasks(now, ttl);
  return [...activeTasks.values()].sort((a, b) => b.updatedAt - a.updatedAt);
}
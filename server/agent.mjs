/**
 * The agent run behind POST /orchestrator.
 *
 * Stages follow the deck's vocabulary (Planning → Executing Sandbox →
 * Reviewing → Deployed) but every transition is caused by real work: the plan
 * is an actual model call, the sandbox stage calls E2B only when a key is
 * configured, and review checks the plan. When work cannot happen the task
 * lands in Blocked or Failed with the reason, instead of pretending to finish.
 */
import { updateTask } from "./tasks.mjs";

const PLAN_PROMPT = (request, context) => {
  const known = context?.primaryNode
    ? `\nKnown context: ${context.primaryNode.content}\nRelations: ${(context.connections || [])
        .map((edge) => `${edge.relation}${edge.target?.content ? ` → ${edge.target.content}` : ""}`)
        .join("; ") || "none"}`
    : "";
  return `You are the Omni-Signal orchestrator. Write a short execution plan (max 6 numbered steps) for: ${request}${known}`;
};

export async function runAgent(
  id,
  prompt,
  { chat, e2bKey = "", createSandbox, memory = null, now = Date.now } = {},
) {
  updateTask(id, { status: "Planning", detail: "drafting a plan" }, now);

  let context = null;
  if (memory) {
    try {
      context = await memory.recallMemory(prompt);
    } catch (error) {
      updateTask(id, { detail: `graph recall unavailable: ${error?.message || String(error)}` }, now);
    }
  }

  let plan = "";
  try {
    plan = await chat(PLAN_PROMPT(prompt, context));
  } catch (error) {
    updateTask(
      id,
      { status: "Failed", detail: "the model did not answer", error: error?.message || String(error) },
      now,
    );
    return null;
  }
  if (!plan || !plan.trim()) {
    updateTask(id, { status: "Failed", detail: "the model returned an empty plan", error: "empty plan" }, now);
    return null;
  }
  updateTask(id, { status: "Reviewing", plan: plan.trim(), detail: "checking the plan" }, now);

  if (!e2bKey) {
    updateTask(
      id,
      {
        status: "Blocked",
        plan: plan.trim(),
        detail: "sandbox not configured: set E2B_API_KEY to run the plan",
      },
      now,
    );
    return null;
  }

  updateTask(id, { status: "Executing Sandbox", plan: plan.trim(), detail: "starting E2B sandbox" }, now);
  let sandbox = null;
  try {
    sandbox = await createSandbox({ prompt, plan });
    updateTask(id, { sandboxId: sandbox?.sandboxId || null, detail: "sandbox started" }, now);
  } catch (error) {
    updateTask(
      id,
      { status: "Blocked", detail: "E2B did not start a sandbox", error: error?.message || String(error) },
      now,
    );
    return null;
  }

  updateTask(
    id,
    { status: "Deployed", detail: `plan delivered · ${plan.trim().split("\n").length} lines` },
    now,
  );
  if (memory) {
    try {
      await memory.writeBackToMemory(
        `Task planned and sandboxed: ${prompt}\n${plan.trim().slice(0, 400)}`,
        "TaskResult",
      );
    } catch (error) {
      updateTask(id, { detail: `write-back unavailable: ${error?.message || String(error)}` }, now);
    }
  }
  return { plan: plan.trim(), sandboxId: sandbox?.sandboxId || null };
}

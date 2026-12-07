/**
 * Human-in-the-loop approval gate for dangerous sandbox actions.
 *
 * The sandbox path calls requestApproval and awaits the promise; the operator
 * answers through POST /approval/respond, and a request nobody answers within
 * 60 seconds auto-rejects (fail closed). APPROVAL_* events flow into the
 * unified telemetry queue so the dashboard's single SSE stream carries them.
 */
import { emitTelemetryEvent } from "./memoryQueue.mjs";

export const APPROVAL_TIMEOUT_MS = 60_000;
export const MAX_PENDING_APPROVALS = 5;
export const MAX_APPROVAL_CODE_CHARS = 4_000;

export function createApprovalQueue({
  now = Date.now,
  timeoutMs = APPROVAL_TIMEOUT_MS,
  maxPending = MAX_PENDING_APPROVALS,
  emit = emitTelemetryEvent,
  scheduleTimeout = (fn, ms) => setTimeout(fn, ms),
  cancelTimeout = (timer) => clearTimeout(timer),
} = {}) {
  const pending = new Map();
  let seq = 0;

  function requestApproval({ taskId, action, description, riskLevel = "high", code } = {}) {
    return new Promise((resolve) => {
      if (pending.size >= maxPending) {
        // Fail closed: refuse fresh dangerous work rather than queue it forever.
        emit({
          type: "APPROVAL_REJECTED",
          payload: { taskId: taskId ?? null, action: action ?? "unknown", reason: "too many pending approvals" },
        });
        resolve(false);
        return;
      }
      seq += 1;
      const id = `approval_${now().toString(36)}_${seq.toString(36)}_${Math.random().toString(36).slice(2, 8)}`;
      const text = code == null ? undefined : String(code).slice(0, MAX_APPROVAL_CODE_CHARS);
      const approval = {
        id,
        taskId: taskId ?? null,
        action: String(action ?? "unknown"),
        description: String(description ?? ""),
        riskLevel: riskLevel === "critical" || riskLevel === "medium" || riskLevel === "low" ? riskLevel : "high",
        code: text,
        timestamp: now(),
        status: "pending",
      };
      const entry = {
        approval,
        resolve,
        timer: scheduleTimeout(() => resolveApproval(id, false), timeoutMs),
      };
      pending.set(id, entry);
      // The command travels to the operator's dashboard so the decision is an
      // informed one; it is capped at MAX_APPROVAL_CODE_CHARS.
      emit({ type: "APPROVAL_REQUESTED", payload: { approval } });
    });
  }

  function resolveApproval(id, approved) {
    const entry = pending.get(id);
    if (!entry || entry.approval.status !== "pending") return false;
    entry.approval.status = approved ? "approved" : "rejected";
    cancelTimeout(entry.timer);
    pending.delete(id);
    emit({
      type: approved ? "APPROVAL_GRANTED" : "APPROVAL_REJECTED",
      payload: { approvalId: id, taskId: entry.approval.taskId, action: entry.approval.action },
    });
    entry.resolve(Boolean(approved));
    return true;
  }

  function pendingApprovals() {
    return [...pending.values()].map((entry) => ({ ...entry.approval, code: undefined }));
  }

  /** Reject everything still open (shutdown, or a run that ended mid-gate). */
  function closeAll() {
    for (const id of [...pending.keys()]) resolveApproval(id, false);
  }

  return { requestApproval, resolveApproval, pendingApprovals, closeAll };
}

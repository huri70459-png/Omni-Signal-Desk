import { useEffect, useState } from "react";
import { AlertTriangle, Check, ShieldCheck, X } from "lucide-react";
import { baseUrl } from "../lib/base";
import { subscribeTelemetry, type TelemetryEvent } from "../lib/telemetryBus";

export type PendingApproval = {
  id: string;
  taskId: string | null;
  action: string;
  description: string;
  riskLevel: "low" | "medium" | "high" | "critical";
  code?: string;
  timestamp: number;
};

const RISK_STYLES: Record<PendingApproval["riskLevel"], string> = {
  low: "text-emerald-300 border-emerald-500/40 bg-emerald-950/40",
  medium: "text-amber-300 border-amber-500/40 bg-amber-950/40",
  high: "text-orange-300 border-orange-500/40 bg-orange-950/40",
  critical: "text-red-300 border-red-500/40 bg-red-950/40",
};

function approvalFromEvent(event: TelemetryEvent): PendingApproval | null {
  if (event.type !== "APPROVAL_REQUESTED") return null;
  const payload = event.payload as { approval?: Partial<PendingApproval> } | null;
  const approval = payload?.approval;
  if (!approval || typeof approval.id !== "string") return null;
  return {
    id: approval.id,
    taskId: approval.taskId ?? null,
    action: approval.action ?? "unknown",
    description: approval.description ?? "",
    riskLevel: approval.riskLevel ?? "high",
    code: approval.code,
    timestamp: approval.timestamp ?? Date.now(),
  };
}

export function ApprovalDialog() {
  const [pending, setPending] = useState<PendingApproval | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    return subscribeTelemetry((event) => {
      if (event.type === "APPROVAL_REQUESTED") {
        const approval = approvalFromEvent(event);
        if (approval) {
          setPending(approval);
          setError(null);
        }
      } else if (event.type === "APPROVAL_REJECTED") {
        const payload = event.payload as { approvalId?: string } | null;
        // A timeout rejection arrives with the id and no operator answer.
        if (payload?.approvalId && payload.approvalId === pending?.id) setPending(null);
      }
    });
  }, [pending?.id]);

  async function respond(approved: boolean): Promise<void> {
    if (!pending || busy) return;
    setBusy(true);
    setError(null);
    try {
      const response = await fetch(baseUrl("/librarian/approval/respond"), {
        method: "POST",
        headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ id: pending.id, approved }),
      });
      if (!response.ok) {
        const body = (await response.json().catch(() => null)) as { error?: string } | null;
        throw new Error(body?.error || `the gateway answered ${response.status}`);
      }
      setPending(null);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setBusy(false);
    }
  }

  if (!pending) return null;

  return (
    <div
      className="fixed inset-0 z-[80] flex items-end justify-center bg-black/70 p-4 sm:items-center"
      role="presentation"
    >
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="approval-title"
        className="panel w-full max-w-md p-4 shadow-2xl"
      >
        <div className="flex items-start gap-3">
          <AlertTriangle className="mt-0.5 h-5 w-5 shrink-0 text-amber-400" aria-hidden="true" />
          <div className="min-w-0 flex-1">
            <h2 id="approval-title" className="text-sm font-semibold text-zinc-100">
              Approval needed
            </h2>
            <p className="mt-1 text-xs text-zinc-400">
              The sandbox asked to run something that can destroy data or escalate privileges.
              Nothing runs until you decide.
            </p>
          </div>
        </div>

        <dl className="mt-3 space-y-1 text-xs">
          <div className="flex gap-2">
            <dt className="shrink-0 text-zinc-500">Action</dt>
            <dd className="min-w-0 break-words text-zinc-200">{pending.action}</dd>
          </div>
          {pending.taskId ? (
            <div className="flex gap-2">
              <dt className="shrink-0 text-zinc-500">Run</dt>
              <dd className="min-w-0 break-words font-mono text-zinc-300">{pending.taskId}</dd>
            </div>
          ) : null}
          <div className="flex gap-2">
            <dt className="shrink-0 text-zinc-500">Why</dt>
            <dd className="min-w-0 break-words text-zinc-300">{pending.description || "flagged as dangerous"}</dd>
          </div>
        </dl>

        <span
          className={`mt-3 inline-flex items-center gap-1 rounded border px-2 py-0.5 text-[11px] font-medium uppercase tracking-wide ${RISK_STYLES[pending.riskLevel]}`}
        >
          <ShieldCheck className="h-3 w-3" aria-hidden="true" />
          {pending.riskLevel} risk
        </span>

        {pending.code ? (
          <pre className="mt-3 max-h-40 overflow-auto rounded bg-black/60 p-2 text-[11px] leading-relaxed text-zinc-200">
            {pending.code}
          </pre>
        ) : null}

        {error ? (
          <p role="alert" className="mt-3 rounded border border-red-500/40 bg-red-950/40 px-2 py-1 text-xs text-red-300">
            {error}
          </p>
        ) : null}

        <div className="mt-4 flex flex-col-reverse gap-2 sm:flex-row sm:justify-end">
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            onClick={() => void respond(false)}
            disabled={busy}
          >
            <X className="h-3.5 w-3.5" aria-hidden="true" />
            Reject
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => void respond(true)}
            disabled={busy}
          >
            <Check className="h-3.5 w-3.5" aria-hidden="true" />
            Approve &amp; run
          </button>
        </div>
      </div>
    </div>
  );
}

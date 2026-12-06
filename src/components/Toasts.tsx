import { useEffect } from "react";
import { Check, Info, X, AlertTriangle } from "lucide-react";

export type ToastTone = "success" | "info" | "error";

export type ToastData = {
  id: number;
  tone: ToastTone;
  title: string;
  description?: string;
};

export function Toasts({
  toasts,
  onDismiss,
}: {
  toasts: ToastData[];
  onDismiss: (id: number) => void;
}) {
  return (
    <div
      className="pointer-events-none fixed inset-x-0 bottom-0 z-[60] flex flex-col items-end gap-2 px-3 pb-3 sm:left-auto sm:right-4 sm:bottom-4 sm:w-[360px] sm:px-0 sm:pb-0"
      role="status"
      aria-live="polite"
    >
      {toasts.map((toast) => (
        <Toast key={toast.id} toast={toast} onDismiss={onDismiss} />
      ))}
    </div>
  );
}

function Toast({ toast, onDismiss }: { toast: ToastData; onDismiss: (id: number) => void }) {
  useEffect(() => {
    const timer = window.setTimeout(() => onDismiss(toast.id), 5200);
    return () => window.clearTimeout(timer);
  }, [toast.id, onDismiss]);

  const icon =
    toast.tone === "success" ? (
      <Check className="h-3.5 w-3.5" strokeWidth={3} aria-hidden="true" />
    ) : toast.tone === "error" ? (
      <AlertTriangle className="h-3.5 w-3.5" aria-hidden="true" />
    ) : (
      <Info className="h-3.5 w-3.5" aria-hidden="true" />
    );

  return (
    <div className="animate-in pointer-events-auto flex w-full items-start gap-2.5 rounded-[10px] border border-line-strong bg-[#142124]/95 p-3 shadow-[0_16px_40px_-12px_rgba(0,0,0,0.85)] backdrop-blur-md">
      <span
        className={`mt-0.5 flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
          toast.tone === "success"
            ? "border-accent/40 bg-accent/15 text-accent"
            : toast.tone === "error"
              ? "border-coral/40 bg-coral/15 text-coral"
              : "border-line bg-white/5 text-muted"
        }`}
      >
        {icon}
      </span>
      <div className="min-w-0 flex-1">
        <p className="text-[12.5px] font-medium leading-snug text-ink">{toast.title}</p>
        {toast.description ? (
          <p className="mono mt-0.5 truncate text-[10px] leading-relaxed text-faint">{toast.description}</p>
        ) : null}
      </div>
      <button
        type="button"
        onClick={() => onDismiss(toast.id)}
        className="rounded p-0.5 text-faint transition-colors hover:text-ink"
        aria-label="Dismiss notification"
      >
        <X className="h-3.5 w-3.5" aria-hidden="true" />
      </button>
    </div>
  );
}

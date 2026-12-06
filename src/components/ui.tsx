import type { ComponentProps, ReactNode } from "react";
import { AlertTriangle, Loader2, RotateCw } from "lucide-react";
import { NOTE_TYPES, TYPE_COLOR, type NoteType } from "../lib/types";

export function Logo({ size = 34 }: { size?: number }) {
  return (
    <div
      aria-hidden="true"
      className="relative flex items-center justify-center rounded-[9px] border border-accent/35 bg-[#0b1a17]"
      style={{ width: size, height: size }}
    >
      <svg viewBox="0 0 32 32" width={size * 0.62} height={size * 0.62} fill="none">
        <circle cx="16" cy="16" r="9.5" stroke="#7CE0C3" strokeOpacity="0.35" />
        <circle cx="16" cy="16" r="5.5" stroke="#7CE0C3" strokeOpacity="0.65" />
        <circle cx="16" cy="16" r="2" fill="#7CE0C3" />
        <path d="M16 3v6M16 23v6M3 16h6M23 16h6" stroke="#7CE0C3" strokeWidth="1.4" strokeLinecap="round" />
      </svg>
    </div>
  );
}

export function TypeDot({
  type,
  size = 7,
  className = "",
}: {
  type: NoteType;
  size?: number;
  className?: string;
}) {
  return (
    <span
      className={`dot ${className}`}
      style={{ width: size, height: size, background: TYPE_COLOR[type], boxShadow: `0 0 0 3px ${TYPE_COLOR[type]}18` }}
    />
  );
}

export function TypeChip({ type }: { type: NoteType }) {
  const found = NOTE_TYPES.find((t) => t.id === type);
  return (
    <span className="chip" style={{ color: TYPE_COLOR[type] }}>
      <TypeDot type={type} size={6} />
      {found?.label.replace(/s$/, "") ?? type}
    </span>
  );
}

export function SkeletonDesk() {
  return (
    <div className="min-h-screen lg:flex" aria-busy="true" aria-label="Loading the vault">
      <aside className="hidden w-[252px] shrink-0 border-r border-line p-4 lg:block">
        <div className="flex items-center gap-2.5">
          <div className="skeleton h-9 w-9 rounded-[9px]" />
          <div className="space-y-1.5">
            <div className="skeleton h-3 w-24" />
            <div className="skeleton h-2 w-16" />
          </div>
        </div>
        <div className="mt-6 space-y-2">
          <div className="skeleton h-9 w-full" />
          <div className="skeleton h-9 w-full" />
        </div>
        <div className="mt-6 space-y-2.5">
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-8 w-full" />
          ))}
        </div>
        <div className="mt-8 space-y-2">
          <div className="skeleton h-2 w-16" />
          {[0, 1, 2].map((i) => (
            <div key={i} className="skeleton h-10 w-full" />
          ))}
        </div>
      </aside>
      <div className="min-w-0 flex-1 page-pad pt-6 lg:pt-8">
        <div className="skeleton h-3 w-44" />
        <div className="mt-4 space-y-3">
          <div className="skeleton h-11 w-[min(560px,90%)]" />
          <div className="skeleton h-11 w-[min(420px,70%)] lg:hidden" />
          <div className="skeleton h-3 w-[min(460px,86%)]" />
        </div>
        <div className="mt-7 grid gap-4 xl:grid-cols-[minmax(0,380px)_minmax(0,1fr)_300px]">
          <div className="panel h-[420px] p-4">
            <div className="skeleton h-3 w-24" />
            <div className="mt-5 space-y-3">
              {[0, 1, 2, 3].map((i) => (
                <div key={i} className="skeleton h-12 w-full" />
              ))}
            </div>
          </div>
          <div className="panel graph-surface relative h-[420px] overflow-hidden">
            <div className="absolute inset-0 flex items-center justify-center">
              <div className="flex items-center gap-2 text-muted mono text-xs">
                <Loader2 className="h-4 w-4 animate-spin text-accent" aria-hidden="true" />
                Indexing links…
              </div>
            </div>
          </div>
          <div className="panel h-[420px] p-4">
            <div className="skeleton h-3 w-20" />
            <div className="mt-5 space-y-2.5">
              {[0, 1, 2, 3, 4].map((i) => (
                <div key={i} className="skeleton h-8 w-full" />
              ))}
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}

type ErrorStateProps = {
  message: string;
  detail?: string;
  onRetry: () => void;
  onReset?: () => void;
  inline?: boolean;
};

export function ErrorState({ message, detail, onRetry, onReset, inline = false }: ErrorStateProps) {
  const body = (
    <div className="animate-in panel mx-auto w-full max-w-[560px] p-6 text-center sm:p-8">
      <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full border border-coral/30 bg-coral/10">
        <AlertTriangle className="h-5 w-5 text-coral" aria-hidden="true" />
      </div>
      <h2 className="mt-4 text-[17px] font-semibold tracking-tight">The vault didn’t load</h2>
      <p className="mx-auto mt-2 max-w-[420px] text-[13px] leading-relaxed text-muted">{message}</p>
      {detail ? (
        <p className="mono mt-3 rounded-md border border-line bg-black/25 px-3 py-2 text-[11px] text-faint">
          {detail}
        </p>
      ) : null}
      <div className="mt-5 flex flex-wrap items-center justify-center gap-2">
        <button type="button" className="btn btn-primary" onClick={onRetry}>
          <RotateCw className="h-4 w-4" aria-hidden="true" />
          Retry indexing
        </button>
        {onReset ? (
          <button type="button" className="btn btn-secondary" onClick={onReset}>
            Reset local changes
          </button>
        ) : null}
      </div>
      <p className="mt-4 text-[11.5px] text-faint">
        Your markdown files are untouched. The desk only failed to read its index.
      </p>
    </div>
  );

  if (inline) return body;
  return <div className="flex min-h-screen items-center justify-center page-pad py-12">{body}</div>;
}

export function EmptyState({
  icon,
  title,
  body,
  action,
  className = "",
}: {
  icon: ReactNode;
  title: string;
  body: string;
  action?: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={`flex flex-col items-center justify-center px-5 py-8 text-center ${className}`}>
      <div className="flex h-11 w-11 items-center justify-center rounded-full border border-line bg-white/[0.03] text-accent">
        {icon}
      </div>
      <h3 className="mt-3.5 text-[14px] font-semibold tracking-tight text-ink">{title}</h3>
      <p className="mt-1.5 max-w-[280px] text-[12px] leading-relaxed text-muted">{body}</p>
      {action ? <div className="mt-4">{action}</div> : null}
    </div>
  );
}

export function Kbd({ children, ...rest }: ComponentProps<"kbd">) {
  return (
    <kbd className="kbd" {...rest}>
      {children}
    </kbd>
  );
}

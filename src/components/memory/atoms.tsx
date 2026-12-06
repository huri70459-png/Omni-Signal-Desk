import type { ReactNode } from "react";
import {
  Building2,
  Compass,
  FileText,
  Film,
  FolderKanban,
  Lightbulb,
  Repeat,
  Scale,
  Tv,
  Users,
} from "lucide-react";
import type { EntityKind, EntityRecord, MemoryKind } from "../../lib/memory";

export function KindDot({ color, size = 8 }: { color: string; size?: number }) {
  return (
    <span
      aria-hidden="true"
      className="dot"
      style={{
        width: size,
        height: size,
        background: color,
        boxShadow: `0 0 0 3px ${color}18`,
      }}
    />
  );
}

export function StrengthMeter({
  value,
  color,
  className = "",
  label,
}: {
  value: number;
  color: string;
  className?: string;
  label?: string;
}) {
  return (
    <span
      className={`mem-meter ${className}`}
      role={label ? "meter" : undefined}
      aria-valuemin={label ? 0 : undefined}
      aria-valuemax={label ? 100 : undefined}
      aria-valuenow={label ? value : undefined}
      aria-label={label}
      aria-hidden={label ? undefined : true}
    >
      <span style={{ width: `${Math.max(4, Math.min(100, value))}%`, background: color }} />
    </span>
  );
}

export function EntityPill({
  entity,
  onClick,
}: {
  entity: EntityRecord;
  onClick?: (id: string) => void;
}) {
  const content = (
    <>
      <KindDot color={entity.color} size={6} />
      <span className="truncate">{entity.name}</span>
    </>
  );
  if (!onClick) {
    return <span className="chip max-w-full">{content}</span>;
  }
  return (
    <button
      type="button"
      className="chip max-w-full transition-colors hover:border-line-strong hover:text-ink"
      onClick={() => onClick(entity.id)}
      title={`Open ${entity.name}`}
    >
      {content}
    </button>
  );
}

export function Stat({ label, value }: { label: string; value: string }) {
  return (
    <div className="rounded-lg border border-line bg-black/20 px-2.5 py-2">
      <div className="mono text-[13px] text-ink">{value}</div>
      <div className="mono mt-0.5 text-[9px] uppercase tracking-[0.12em] text-faint">{label}</div>
    </div>
  );
}

export function SectionLabel({ children, action }: { children: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-2 flex items-center justify-between gap-2">
      <span className="eyebrow">{children}</span>
      {action}
    </div>
  );
}

const MEMORY_ICONS: Record<MemoryKind, typeof Compass> = {
  decision: Scale,
  relationship: Users,
  project: FolderKanban,
  idea: Lightbulb,
  practice: Repeat,
  artifact: Film,
  reference: FileText,
  meta: Compass,
};

const ENTITY_ICONS: Record<EntityKind, typeof Compass> = {
  company: Building2,
  product: FolderKanban,
  concept: Lightbulb,
  channel: Tv,
  practice: Repeat,
  decision: Scale,
};

export function MemoryKindIcon({ kind, className }: { kind: MemoryKind; className?: string }) {
  const Icon = MEMORY_ICONS[kind];
  return <Icon className={className ?? "h-3.5 w-3.5"} aria-hidden="true" />;
}

export function EntityKindIcon({ kind, className }: { kind: EntityKind; className?: string }) {
  const Icon = ENTITY_ICONS[kind];
  return <Icon className={className ?? "h-3.5 w-3.5"} aria-hidden="true" />;
}

export { MemoryKindIcon as KindIcon };

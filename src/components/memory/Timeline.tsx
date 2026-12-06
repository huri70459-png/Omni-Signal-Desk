import { Pin } from "lucide-react";
import { clockLabel } from "../../lib/time";
import { countLabel, type TimelineGroup } from "../../lib/memory";
import { KindDot } from "./atoms";

type Props = {
  groups: TimelineGroup[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

export function Timeline({ groups, selectedId, onSelect }: Props) {
  return (
    <div tabIndex={0} aria-label="Memory timeline" className="mem-scroll h-full min-h-0 overflow-y-auto">
      <div className="mx-auto w-full max-w-[860px] px-4 py-4 sm:px-6">
        {groups.map((group) => (
          <section key={group.key} aria-label={group.label}>
            <div className="mem-timeline-head">
              <h2 className="font-medium text-ink">{group.label}</h2>
              <span className="mono text-[9.5px] text-faint">
                {group.items.length} {group.items.length === 1 ? "memory" : "memories"}
              </span>
              <span className="h-px flex-1 bg-line" aria-hidden="true" />
            </div>
            <ul>
              {group.items.map((memory) => (
                <li key={memory.id}>
                  <button
                    type="button"
                    className="mem-timeline-row"
                    aria-current={memory.id === selectedId ? "true" : undefined}
                    onClick={() => onSelect(memory.id)}
                  >
                    <span className="mono w-11 shrink-0 pt-0.5 text-right text-[10px] text-faint">
                      {clockLabel(memory.updatedAt)}
                    </span>
                    <span className="mem-timeline-rail" aria-hidden="true">
                      <KindDot color={memory.color} size={7} />
                    </span>
                    <span className="min-w-0 flex-1 pb-3">
                      <span className="flex items-center gap-1.5">
                        <span className="truncate text-[12.5px] font-medium text-ink">
                          {memory.note.title}
                        </span>
                        {memory.pinned ? (
                          <Pin className="h-3 w-3 shrink-0 text-accent" aria-label="Pinned" />
                        ) : null}
                      </span>
                      <span className="mt-0.5 line-clamp-1 block text-[11.5px] leading-snug text-muted">
                        {memory.note.summary}
                      </span>
                      <span className="mono mt-1 flex items-center gap-1.5 text-[9.5px] text-faint">
                        <span style={{ color: memory.color }}>{memory.kindLabel}</span>
                        <span aria-hidden="true">·</span>
                        <span>{countLabel(memory.connections, "link")}</span>
                        <span aria-hidden="true">·</span>
                        <span>{memory.note.updated}</span>
                      </span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          </section>
        ))}
      </div>
    </div>
  );
}

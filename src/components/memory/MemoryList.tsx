import { useMemo, useState } from "react";
import { ListFilter, Pin, RotateCcw } from "lucide-react";
import {
  MEMORY_KINDS,
  countLabel,
  strengthLabel,
  type MemoryKind,
  type MemoryRecord,
} from "../../lib/memory";
import { KindIcon, StrengthMeter } from "./atoms";

type Props = {
  memories: MemoryRecord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onCapture: () => void;
};

type SortKey = "strength" | "recent" | "title";

const SORT_LABEL: Record<SortKey, string> = {
  strength: "Strength",
  recent: "Recent",
  title: "A–Z",
};

export function MemoryList({ memories, selectedId, onSelect, onCapture }: Props) {
  const [kind, setKind] = useState<MemoryKind | "all">("all");
  const [sort, setSort] = useState<SortKey>("strength");
  const [showForgotten, setShowForgotten] = useState(false);

  const counts = useMemo(() => {
    const map = new Map<MemoryKind, number>();
    for (const memory of memories) map.set(memory.kind, (map.get(memory.kind) ?? 0) + 1);
    return map;
  }, [memories]);

  const forgottenCount = useMemo(() => memories.filter((memory) => memory.forgotten).length, [memories]);

  const visible = useMemo(() => {
    const rows = memories.filter((memory) => {
      if (memory.forgotten && !showForgotten) return false;
      if (kind !== "all" && memory.kind !== kind) return false;
      return true;
    });
    return rows.sort((a, b) => {
      if (sort === "recent") return b.updatedAt - a.updatedAt;
      if (sort === "title") return a.note.title.localeCompare(b.note.title);
      return b.strength - a.strength || b.connections - a.connections;
    });
  }, [memories, kind, sort, showForgotten]);

  const filtered = kind !== "all" || showForgotten;

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-line px-3.5 pb-3 pt-3">
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-1.5">
            <ListFilter className="h-3.5 w-3.5 text-faint" aria-hidden="true" />
            <span className="eyebrow">
              {visible.length} {visible.length === 1 ? "memory" : "memories"}
            </span>
          </div>
          <label className="flex items-center gap-1.5">
            <span className="sr-only">Sort memories</span>
            <select
              className="mem-select"
              value={sort}
              onChange={(event) => setSort(event.target.value as SortKey)}
            >
              {(Object.keys(SORT_LABEL) as SortKey[]).map((key) => (
                <option key={key} value={key}>
                  {SORT_LABEL[key]}
                </option>
              ))}
            </select>
          </label>
        </div>

        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <button
            type="button"
            className="mem-filter"
            aria-pressed={kind === "all"}
            onClick={() => setKind("all")}
          >
            All
            <span className="mem-filter-count">{memories.filter((m) => !m.forgotten).length}</span>
          </button>
          {MEMORY_KINDS.map((entry) => {
            const count = counts.get(entry.id) ?? 0;
            if (count === 0) return null;
            return (
              <button
                key={entry.id}
                type="button"
                className="mem-filter"
                aria-pressed={kind === entry.id}
                onClick={() => setKind(kind === entry.id ? "all" : entry.id)}
              >
                <span className="dot" style={{ width: 5, height: 5, background: entry.color }} />
                {entry.label}
                <span className="mem-filter-count">{count}</span>
              </button>
            );
          })}
        </div>

        {forgottenCount > 0 || showForgotten ? (
          <label className="mt-2 flex cursor-pointer items-center gap-2 text-[11px] text-faint">
            <input
              type="checkbox"
              className="mem-check"
              checked={showForgotten}
              onChange={(event) => setShowForgotten(event.target.checked)}
            />
            Show forgotten ({forgottenCount})
          </label>
        ) : null}
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 px-6 py-10 text-center">
          <p className="text-[13px] font-medium text-ink">Nothing under this filter.</p>
          <p className="max-w-[24ch] text-[12px] leading-relaxed text-faint">
            {filtered
              ? "Reset the kind filter or bring forgotten memories back into view."
              : "Capture a thought and it lands here as a fresh memory."}
          </p>
          <div className="flex gap-2">
            {filtered ? (
              <button
                type="button"
                className="btn btn-secondary btn-sm"
                onClick={() => {
                  setKind("all");
                  setShowForgotten(false);
                }}
              >
                <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
                Reset filters
              </button>
            ) : null}
            <button type="button" className="btn btn-primary btn-sm" onClick={onCapture}>
              Capture memory
            </button>
          </div>
        </div>
      ) : (
        <ul className="mem-scroll min-h-0 flex-1 overflow-y-auto p-2" aria-label="Memories">
          {visible.map((memory) => {
            const selected = memory.id === selectedId;
            return (
              <li key={memory.id}>
                <button
                  type="button"
                  className="mem-row"
                  aria-current={selected ? "true" : undefined}
                  onClick={() => onSelect(memory.id)}
                >
                  <span
                    className="mem-kind-tile"
                    style={{ color: memory.color, borderColor: `${memory.color}38`, background: `${memory.color}12` }}
                  >
                    <KindIcon kind={memory.kind} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-ink">{memory.note.title}</span>
                      {memory.pinned ? (
                        <Pin className="h-3 w-3 shrink-0 text-accent" aria-label="Pinned" />
                      ) : null}
                    </span>
                    <span className="mt-0.5 line-clamp-1 block text-[11.5px] leading-snug text-muted">
                      {memory.note.summary}
                    </span>
                    <span className="mono mt-1.5 flex items-center gap-1.5 text-[9.5px] text-faint">
                      <StrengthMeter value={memory.strength} color={memory.color} className="w-9" />
                      <span>{strengthLabel(memory.strength)}</span>
                      <span aria-hidden="true">·</span>
                      <span>{countLabel(memory.connections, "link")}</span>
                      <span aria-hidden="true">·</span>
                      <span className="truncate">{memory.note.updated}</span>
                      {memory.forgotten ? <span className="text-coral">· forgotten</span> : null}
                    </span>
                  </span>
                </button>
              </li>
            );
          })}
        </ul>
      )}
    </div>
  );
}

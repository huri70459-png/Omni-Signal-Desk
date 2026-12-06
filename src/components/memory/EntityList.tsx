import { useMemo, useState } from "react";
import { Users } from "lucide-react";
import { ENTITY_KINDS, countLabel, type EntityKind, type EntityRecord } from "../../lib/memory";
import { EntityKindIcon } from "./atoms";

type Props = {
  entities: EntityRecord[];
  selectedId: string | null;
  onSelect: (id: string) => void;
};

export function EntityList({ entities, selectedId, onSelect }: Props) {
  const [kind, setKind] = useState<EntityKind | "all">("all");
  const counts = useMemo(() => {
    const map = new Map<EntityKind, number>();
    for (const entity of entities) map.set(entity.kind, (map.get(entity.kind) ?? 0) + 1);
    return map;
  }, [entities]);

  const visible = useMemo(
    () => (kind === "all" ? entities : entities.filter((entity) => entity.kind === kind)),
    [entities, kind],
  );

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-line px-3.5 pb-3 pt-3">
        <div className="flex items-center gap-1.5">
          <Users className="h-3.5 w-3.5 text-faint" aria-hidden="true" />
          <span className="eyebrow">
            {visible.length} {visible.length === 1 ? "entity" : "entities"}
          </span>
          <span className="ml-auto mono text-[9.5px] text-faint">derived from anchors</span>
        </div>
        <div className="mt-2.5 flex flex-wrap gap-1.5">
          <button
            type="button"
            className="mem-filter"
            aria-pressed={kind === "all"}
            onClick={() => setKind("all")}
          >
            All
            <span className="mem-filter-count">{entities.length}</span>
          </button>
          {ENTITY_KINDS.map((entry) => {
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
      </div>

      {visible.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-6 py-10 text-center">
          <p className="text-[13px] font-medium text-ink">No entities in this view.</p>
          <p className="max-w-[30ch] text-[12px] leading-relaxed text-faint">
            Entities come from the notes that anchor a client, product, concept or practice.
          </p>
          <button type="button" className="btn btn-secondary btn-sm" onClick={() => setKind("all")}>
            Show all entities
          </button>
        </div>
      ) : (
        <ul className="mem-scroll min-h-0 flex-1 overflow-y-auto p-2" aria-label="Entities">
          {visible.map((entity) => {
            const selected = entity.id === selectedId;
            return (
              <li key={entity.id}>
                <button
                  type="button"
                  className="mem-row"
                  aria-current={selected ? "true" : undefined}
                  onClick={() => onSelect(entity.id)}
                >
                  <span
                    className="mem-kind-tile"
                    style={{
                      color: entity.color,
                      borderColor: `${entity.color}38`,
                      background: `${entity.color}12`,
                    }}
                  >
                    <EntityKindIcon kind={entity.kind} />
                  </span>
                  <span className="min-w-0 flex-1">
                    <span className="flex items-center gap-1.5">
                      <span className="truncate text-[12.5px] font-medium text-ink">{entity.name}</span>
                      <span className="mono shrink-0 text-[9px] uppercase tracking-[0.08em] text-faint">
                        {entity.kindLabel}
                      </span>
                    </span>
                    <span className="mt-0.5 line-clamp-1 block text-[11.5px] leading-snug text-muted">
                      {entity.summary}
                    </span>
                    <span className="mono mt-1.5 flex items-center gap-1.5 text-[9.5px] text-faint">
                      <span>{countLabel(entity.mentionCount, "mention")}</span>
                      <span aria-hidden="true">·</span>
                      <span>{countLabel(entity.linkCount, "link")}</span>
                      <span aria-hidden="true">·</span>
                      <span>{countLabel(entity.anchorIds.length, "anchor")}</span>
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

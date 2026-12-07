import {
  ArrowUpRight,
  Eye,
  EyeOff,
  Link2,
  Network,
  Pin,
  RotateCw,
} from "lucide-react";
import type { EntityRecord, MemoryRecord } from "../../lib/memory";
import { countLabel, strengthLabel } from "../../lib/memory";
import { EntityKindIcon, KindIcon, KindDot, SectionLabel, Stat, StrengthMeter } from "./atoms";

type MemoryProps = {
  memory: MemoryRecord;
  entities: EntityRecord[];
  related: MemoryRecord[];
  onOpenNote: (id: string) => void;
  onOpenGraph: (id: string) => void;
  onOpenEntity: (id: string) => void;
  onSelectMemory: (id: string) => void;
  onTogglePin: () => void;
  onRecall: () => void;
  onToggleForget: () => void;
};

export function MemoryDetail({
  memory,
  entities,
  related,
  onOpenNote,
  onOpenGraph,
  onOpenEntity,
  onSelectMemory,
  onTogglePin,
  onRecall,
  onToggleForget,
}: MemoryProps) {
  const paragraphs = memory.note.body.filter(Boolean);
  return (
    <article tabIndex={0} aria-label="Memory detail" className="mem-scroll h-full min-h-0 overflow-y-auto">
      <div className="px-5 py-5 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span
                className="inline-flex h-6 items-center gap-1.5 rounded-full border px-2 text-[10.5px] font-medium"
                style={{
                  color: memory.color,
                  borderColor: `${memory.color}33`,
                  background: `${memory.color}10`,
                }}
              >
                <KindIcon kind={memory.kind} className="h-3 w-3" />
                {memory.kindLabel}
              </span>
              <span className="mono truncate text-[10px] text-faint">{memory.note.path}</span>
            </div>
            <h1 className="display mt-3 max-w-[24ch] text-[26px] text-ink sm:text-[30px]">
              {memory.note.title}
            </h1>
            <p className="mt-2 max-w-[64ch] text-[13.5px] leading-relaxed text-muted">
              {memory.note.summary}
            </p>
          </div>

          <div className="w-[132px] shrink-0 rounded-lg border border-line bg-black/20 p-3">
            <div className="flex items-baseline justify-between gap-2">
              <span className="mono text-[22px] leading-none text-ink">{memory.strength}</span>
              <span className="mono text-[9px] text-faint">/100</span>
            </div>
            <StrengthMeter
              value={memory.strength}
              color={memory.color}
              className="mt-2 w-full"
              label="Memory strength"
            />
            <div className="mono mt-1.5 text-[9px] uppercase tracking-[0.12em] text-faint">
              {strengthLabel(memory.strength)}
            </div>
          </div>
        </div>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button type="button" className="btn btn-primary btn-sm" onClick={onRecall}>
            <RotateCw className="h-3.5 w-3.5" aria-hidden="true" />
            Recall
            {memory.recalls > 0 ? (
              <span className="mono rounded bg-black/15 px-1 text-[10px]">{memory.recalls}</span>
            ) : null}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={memory.pinned}
            onClick={onTogglePin}
          >
            <Pin className="h-3.5 w-3.5" aria-hidden="true" />
            {memory.pinned ? "Unpin" : "Pin"}
          </button>
          <button
            type="button"
            className="btn btn-secondary btn-sm"
            aria-pressed={memory.forgotten}
            onClick={onToggleForget}
          >
            {memory.forgotten ? (
              <Eye className="h-3.5 w-3.5" aria-hidden="true" />
            ) : (
              <EyeOff className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            {memory.forgotten ? "Restore" : "Forget"}
          </button>
          <button
            type="button"
            className="btn btn-quiet btn-sm ml-auto"
            onClick={() => onOpenNote(memory.id)}
          >
            Open note
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="icon-btn h-[30px] w-[30px]"
            aria-label="Open this memory in the graph"
            title="Open in graph"
            onClick={() => onOpenGraph(memory.id)}
          >
            <Network className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>

        {memory.forgotten ? (
          <div className="mt-4 rounded-lg border border-coral/30 bg-coral/5 px-3 py-2 text-[11.5px] text-coral">
            This memory is forgotten. It stays in the vault and in the graph, but drops out of
            default lists until you restore it.
          </div>
        ) : null}

        <div className="mt-5">
          <SectionLabel
            action={
              <span className="mono text-[9.5px] text-faint">
                {countLabel(memory.connections, "link")} · {memory.note.updated.toLowerCase()}
              </span>
            }
          >
            In the note
          </SectionLabel>
          <div className="panel-flat p-4">
            {paragraphs.length > 0 ? (
              <div className="space-y-3 text-[13px] leading-relaxed text-muted">
                {paragraphs.slice(0, 4).map((paragraph, index) => (
                  <p key={index}>{paragraph}</p>
                ))}
              </div>
            ) : (
              <p className="text-[12.5px] text-faint">
                This memory has no body yet — open the note and give it something to hold.
              </p>
            )}
            {paragraphs.length > 4 ? (
              <button
                type="button"
                className="mt-3 inline-flex items-center gap-1 text-[11.5px] font-medium text-accent hover:underline"
                onClick={() => onOpenNote(memory.id)}
              >
                Read the rest in the note
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </button>
            ) : null}
          </div>
        </div>

        <div className="mt-5">
          <SectionLabel>{entities.length === 1 ? "Entity" : "Entities"}</SectionLabel>
          {entities.length > 0 ? (
            <div className="flex flex-wrap gap-1.5">
              {entities.map((entity) => (
                <button
                  key={entity.id}
                  type="button"
                  className="chip transition-colors hover:border-line-strong hover:text-ink"
                  onClick={() => onOpenEntity(entity.id)}
                >
                  <KindDot color={entity.color} size={6} />
                  {entity.name}
                </button>
              ))}
            </div>
          ) : (
            <p className="text-[12px] text-faint">
              No entity anchor yet. Link this note to a client, product or idea to file it.
            </p>
          )}
        </div>

        <div className="mt-5">
          <SectionLabel>Connected memories</SectionLabel>
          {related.length > 0 ? (
            <ul className="grid gap-1.5">
              {related.slice(0, 6).map((entry) => (
                <li key={entry.id}>
                  <button
                    type="button"
                    className="mem-related"
                    onClick={() => onSelectMemory(entry.id)}
                  >
                    <span className="dot" style={{ background: entry.color }} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-[12px] text-ink">
                      {entry.note.title}
                    </span>
                    <span className="mono text-[9.5px] text-faint">{entry.note.updated}</span>
                    <ArrowUpRight className="h-3 w-3 shrink-0 text-faint" aria-hidden="true" />
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="text-[12px] text-faint">
              Nothing links here yet. Add a link in the note and this memory joins the web.
            </p>
          )}
        </div>

        <div className="mt-5 grid grid-cols-3 gap-2">
          <Stat label="Connections" value={String(memory.connections)} />
          <Stat label="Recalls" value={String(memory.recalls)} />
          <Stat label="Entities" value={String(entities.length)} />
        </div>

        <div className="mt-5 flex items-center gap-2 border-t border-line pt-3">
          <Link2 className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
          <span className="mono truncate text-[10.5px] text-faint">{memory.note.path}</span>
          <button
            type="button"
            className="btn btn-quiet btn-sm ml-auto h-7"
            onClick={() => onOpenNote(memory.id)}
          >
            Source
          </button>
        </div>
      </div>
    </article>
  );
}

type EntityProps = {
  entity: EntityRecord;
  memories: MemoryRecord[];
  anchors: MemoryRecord[];
  onOpenGraph: (id: string) => void;
  onSelectMemory: (id: string) => void;
};

export function EntityDetail({ entity, memories, anchors, onOpenGraph, onSelectMemory }: EntityProps) {
  return (
    <article tabIndex={0} aria-label="Entity detail" className="mem-scroll h-full min-h-0 overflow-y-auto">
      <div className="px-5 py-5 sm:px-6">
        <div className="flex items-start gap-3">
          <span
            className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border"
            style={{
              color: entity.color,
              borderColor: `${entity.color}38`,
              background: `${entity.color}12`,
            }}
          >
            <EntityKindIcon kind={entity.kind} className="h-5 w-5" />
          </span>
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-2">
              <span className="eyebrow">{entity.kindLabel}</span>
              <span className="mono text-[10px] text-faint">{entity.id}</span>
            </div>
            <h1 className="display mt-1 text-[27px] text-ink sm:text-[30px]">{entity.name}</h1>
          </div>
        </div>

        <p className="mt-3 max-w-[64ch] text-[13.5px] leading-relaxed text-muted">{entity.summary}</p>

        <div className="mt-4 flex flex-wrap items-center gap-2">
          <button
            type="button"
            className="btn btn-primary btn-sm"
            onClick={() => onOpenGraph(anchors[0]?.id ?? entity.noteIds[0])}
          >
            <Network className="h-3.5 w-3.5" aria-hidden="true" />
            Open in graph
          </button>
          <span className="mono ml-auto text-[10px] text-faint">
            {entity.anchorIds.length} {entity.anchorIds.length === 1 ? "anchor" : "anchors"}
          </span>
        </div>

        <div className="mt-5 grid grid-cols-3 gap-2">
          <Stat label="Mentions" value={String(entity.mentionCount)} />
          <Stat label="Links" value={String(entity.linkCount)} />
          <Stat label="Anchors" value={String(entity.anchorIds.length)} />
        </div>

        <div className="mt-5">
          <SectionLabel>Memories that mention it</SectionLabel>
          <ul className="grid gap-1.5">
            {memories.map((memory) => {
              const anchor = entity.anchorIds.includes(memory.id);
              return (
                <li key={memory.id}>
                  <button
                    type="button"
                    className="mem-related"
                    onClick={() => onSelectMemory(memory.id)}
                  >
                    <span className="dot" style={{ background: memory.color }} aria-hidden="true" />
                    <span className="min-w-0 flex-1 truncate text-[12px] text-ink">
                      {memory.note.title}
                    </span>
                    {anchor ? (
                      <span className="mono rounded bg-accent/10 px-1.5 py-0.5 text-[9px] text-accent">
                        anchor
                      </span>
                    ) : null}
                    <span className="mono text-[9.5px] text-faint">{memory.note.updated}</span>
                  </button>
                </li>
              );
            })}
          </ul>
          {memories.length === 0 ? (
            <p className="text-[12px] text-faint">
              No memories mention this entity yet. Connections appear as the vault grows.
            </p>
          ) : null}
        </div>

        <div className="mt-5">
          <SectionLabel>Anchor notes</SectionLabel>
          <div className="flex flex-wrap gap-1.5">
            {anchors.map((memory) => (
              <button
                key={memory.id}
                type="button"
                className="chip transition-colors hover:border-line-strong hover:text-ink"
                onClick={() => onSelectMemory(memory.id)}
              >
                <KindDot color={memory.color} size={6} />
                <span className="max-w-[26ch] truncate">{memory.note.title}</span>
              </button>
            ))}
          </div>
        </div>
      </div>
    </article>
  );
}

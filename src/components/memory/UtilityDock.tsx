import { useEffect, useMemo, useState, type ReactNode } from "react";
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  ChevronRight,
  Copy,
  FileDiff,
  FileText,
  Folder,
  GitCompare,
  Info,
  Network,
  PanelRightClose,
  Search,
  X,
} from "lucide-react";
import {
  buildFileTree,
  strengthLabel,
  type DockTab,
  type EntityRecord,
  type FileNode,
  type MemoryRecord,
} from "../../lib/memory";
import type { StoredVault } from "../../lib/vault";
import { serialiseNote } from "../../lib/markdown";
import type { Note } from "../../lib/types";
import type { ToastTone } from "../Toasts";
import { collapseDiff, diffCounts, diffLines, type DiffItem } from "../../lib/diff";
import { EntityPill, KindDot, Stat, StrengthMeter } from "./atoms";
import { EmptyState } from "../ui";

type Props = {
  dock: DockTab;
  onDock: (tab: DockTab) => void;
  notes: Note[];
  selectedMemory: MemoryRecord | null;
  selectedEntity: EntityRecord | null;
  entities: EntityRecord[];
  related: MemoryRecord[];
  vault: StoredVault | null;
  onOpenNote: (id: string) => void;
  onOpenGraph: (id: string) => void;
  onClose: () => void;
  onToast: (tone: ToastTone, title: string, description?: string) => void;
  onSelectMemory: (id: string) => void;
  onOpenEntity: (id: string) => void;
};

const DOCK_TABS: { id: DockTab; label: string; icon: typeof FileText }[] = [
  { id: "files", label: "Files", icon: Folder },
  { id: "diff", label: "Diff", icon: GitCompare },
  { id: "details", label: "Details", icon: Info },
];

export function UtilityDock({
  dock,
  onDock,
  notes,
  selectedMemory,
  selectedEntity,
  entities,
  related,
  vault,
  onOpenNote,
  onOpenGraph,
  onClose,
  onToast,
  onSelectMemory,
  onOpenEntity,
}: Props) {
  return (
    <div className="mem-dock-inner flex h-full min-h-0 flex-col">
      <div className="flex items-center gap-1 border-b border-line px-2 py-2">
        <div role="tablist" aria-label="Utility panel" className="flex flex-1 gap-0.5">
          {DOCK_TABS.map((tab) => {
            const Icon = tab.icon;
            return (
              <button
                key={tab.id}
                type="button"
                role="tab"
                aria-selected={dock === tab.id}
                className="mem-dock-tab"
                onClick={() => onDock(tab.id)}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                {tab.label}
              </button>
            );
          })}
        </div>
        <button
          type="button"
          className="icon-btn h-7 w-7 shrink-0"
          onClick={onClose}
          aria-label="Hide utility panel"
        >
          <PanelRightClose className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="min-h-0 flex-1">
        {dock === "files" ? (
          <FilesTab
            notes={notes}
            selectedMemory={selectedMemory}
            selectedEntity={selectedEntity}
            vault={vault}
            onOpenNote={onOpenNote}
            onToast={onToast}
          />
        ) : dock === "diff" ? (
          <DiffTab
            notes={notes}
            selectedMemory={selectedMemory}
            related={related}
            vault={vault}
            onOpenNote={onOpenNote}
          />
        ) : (
          <DetailsTab
            selectedMemory={selectedMemory}
            selectedEntity={selectedEntity}
            entities={entities}
            related={related}
            vault={vault}
            onOpenNote={onOpenNote}
            onOpenGraph={onOpenGraph}
            onSelectMemory={onSelectMemory}
            onOpenEntity={onOpenEntity}
          />
        )}
      </div>
    </div>
  );
}

/* ---------------- files ---------------- */

function FilesTab({
  notes,
  selectedMemory,
  selectedEntity,
  vault,
  onOpenNote,
  onToast,
}: {
  notes: Note[];
  selectedMemory: MemoryRecord | null;
  selectedEntity: EntityRecord | null;
  vault: StoredVault | null;
  onOpenNote: (id: string) => void;
  onToast: (tone: ToastTone, title: string, description?: string) => void;
}) {
  const [query, setQuery] = useState("");
  const [fileId, setFileId] = useState<string | null>(null);
  const [collapsed, setCollapsed] = useState<Set<string>>(new Set());

  const tree = useMemo(() => buildFileTree(notes), [notes]);
  const relatedIds = useMemo(() => {
    if (selectedEntity) return new Set(selectedEntity.noteIds);
    if (selectedMemory) return new Set([selectedMemory.id, ...selectedMemory.note.links]);
    return new Set<string>();
  }, [selectedMemory, selectedEntity]);

  useEffect(() => {
    if (selectedMemory) setFileId(selectedMemory.id);
  }, [selectedMemory]);

  const term = query.trim().toLowerCase();
  const matches = useMemo(
    () =>
      term
        ? notes.filter((note) => `${note.title} ${note.path}`.toLowerCase().includes(term))
        : [],
    [notes, term],
  );

  const file = notes.find((note) => note.id === fileId) ?? selectedMemory?.note ?? null;
  const fileText = useMemo(() => (file ? serialiseNote(file, notes) : ""), [file, notes]);

  const toggleFolder = (path: string) => {
    setCollapsed((current) => {
      const next = new Set(current);
      if (next.has(path)) next.delete(path);
      else next.add(path);
      return next;
    });
  };

  const renderTree = (node: FileNode, depth: number): ReactNode => {
    const closed = collapsed.has(node.path);
    return (
      <ul key={node.path || "root"}>
        {node.children.map((child) => (
          <li key={child.path}>
            <button
              type="button"
              className="mem-tree-row"
              style={{ paddingLeft: 6 + depth * 12 }}
              onClick={() => toggleFolder(child.path)}
              aria-expanded={!closed}
            >
              {closed ? (
                <ChevronRight className="h-3 w-3 shrink-0 text-faint" aria-hidden="true" />
              ) : (
                <ChevronDown className="h-3 w-3 shrink-0 text-faint" aria-hidden="true" />
              )}
              <Folder className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
              <span className="truncate text-[11.5px] text-muted">{child.name}</span>
              <span className="mono ml-auto text-[9px] text-faint">{countNotes(child)}</span>
            </button>
            {closed ? null : renderTree(child, depth + 1)}
          </li>
        ))}
        {node.notes.map((note) => (
          <li key={note.id}>
            <button
              type="button"
              className="mem-tree-row mem-tree-file"
              style={{ paddingLeft: 6 + depth * 12 + (node.path ? 18 : 0) }}
              aria-current={file?.id === note.id ? "true" : undefined}
              onClick={() => setFileId(note.id)}
            >
              <FileText className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
              <span className="truncate text-[11.5px] text-ink">{note.title}</span>
              {relatedIds.has(note.id) ? (
                <span className="ml-auto h-1.5 w-1.5 shrink-0 rounded-full bg-accent" aria-hidden="true" />
              ) : null}
            </button>
          </li>
        ))}
      </ul>
    );
  };

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-line px-2.5 py-2">
        <label className="mem-dock-search">
          <Search className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="Filter files"
            aria-label="Filter files"
          />
          {query ? (
            <button
              type="button"
              onClick={() => setQuery("")}
              aria-label="Clear file filter"
              className="text-faint hover:text-ink"
            >
              <X className="h-3 w-3" aria-hidden="true" />
            </button>
          ) : null}
        </label>
        <p className="mono mt-1.5 px-1 text-[9.5px] text-faint">
          {notes.length} files · {vault ? vault.name : "seed index"}
        </p>
      </div>

      <div className="mem-scroll min-h-0 flex-1 overflow-y-auto py-1.5">
        {term ? (
          matches.length > 0 ? (
            <ul>
              {matches.map((note) => (
                <li key={note.id}>
                  <button
                    type="button"
                    className="mem-tree-row mem-tree-file"
                    style={{ paddingLeft: 12 }}
                    aria-current={file?.id === note.id ? "true" : undefined}
                    onClick={() => setFileId(note.id)}
                  >
                    <FileText className="h-3.5 w-3.5 shrink-0 text-faint" aria-hidden="true" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-[11.5px] text-ink">{note.title}</span>
                      <span className="mono block truncate text-[9px] text-faint">{note.path}</span>
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <div className="px-4 py-6 text-center">
              <p className="text-[12px] text-muted">No files match “{query}”.</p>
              <button
                type="button"
                className="mt-2 text-[11.5px] text-accent hover:underline"
                onClick={() => setQuery("")}
              >
                Clear filter
              </button>
            </div>
          )
        ) : (
          <div className="px-1">{renderTree(tree, 0)}</div>
        )}
      </div>

      <div className="flex min-h-[150px] max-h-[46%] shrink-0 flex-col border-t border-line">
        {file ? (
          <>
            <div className="flex items-center gap-1.5 px-2.5 py-2">
              <span className="mono min-w-0 flex-1 truncate text-[9.5px] text-faint">{file.path}</span>
              <button
                type="button"
                className="icon-btn h-6 w-6"
                aria-label="Copy file text"
                title="Copy file"
                onClick={async () => {
                  try {
                    await navigator.clipboard.writeText(fileText);
                    onToast("success", "File copied", file.path);
                  } catch {
                    onToast("error", "Clipboard blocked", "The browser did not allow the copy.");
                  }
                }}
              >
                <Copy className="h-3 w-3" aria-hidden="true" />
              </button>
              <button
                type="button"
                className="icon-btn h-6 w-6"
                aria-label="Open this file as a note"
                title="Open note"
                onClick={() => onOpenNote(file.id)}
              >
                <ArrowUpRight className="h-3 w-3" aria-hidden="true" />
              </button>
            </div>
            <pre className="mem-file-preview scroll-thin min-h-0 flex-1 overflow-auto px-3 pb-3">
              {fileText}
            </pre>
          </>
        ) : (
          <div className="flex flex-1 items-center justify-center px-4 text-center text-[11.5px] text-faint">
            Select a file to preview its markdown.
          </div>
        )}
      </div>
    </div>
  );
}

function countNotes(node: FileNode): number {
  return node.notes.length + node.children.reduce((total, child) => total + countNotes(child), 0);
}

/* ---------------- diff ---------------- */

function DiffTab({
  notes,
  selectedMemory,
  related,
  vault,
  onOpenNote,
}: {
  notes: Note[];
  selectedMemory: MemoryRecord | null;
  related: MemoryRecord[];
  vault: StoredVault | null;
  onOpenNote: (id: string) => void;
}) {
  const [compareId, setCompareId] = useState<string | null>(null);

  useEffect(() => {
    setCompareId(null);
  }, [selectedMemory?.id]);

  const baseline = selectedMemory ? vault?.baseline[selectedMemory.note.path] : undefined;
  const fallbackId =
    related.find((memory) => memory.id !== selectedMemory?.id)?.id ??
    notes.find((note) => note.id !== selectedMemory?.id)?.id ??
    "";
  const target = compareId ?? (baseline ? "baseline" : fallbackId);

  const current = useMemo(
    () => (selectedMemory ? serialiseNote(selectedMemory.note, notes) : ""),
    [selectedMemory, notes],
  );
  const before = useMemo(() => {
    if (!selectedMemory) return "";
    if (target === "baseline") return baseline ?? "";
    const note = notes.find((entry) => entry.id === target);
    return note ? serialiseNote(note, notes) : "";
  }, [selectedMemory, target, baseline, notes]);

  const rows = useMemo(() => diffLines(before, current), [before, current]);
  const items = useMemo(() => collapseDiff(rows, 2), [rows]);
  const counts = useMemo(() => diffCounts(rows), [rows]);

  if (!selectedMemory) {
    return (
      <EmptyState
        className="h-full"
        icon={<GitCompare className="h-5 w-5" />}
        title="Nothing to compare"
        body="Select a memory and this panel shows what changed against its file baseline, or against another memory."
      />
    );
  }

  if (!target) {
    return (
      <EmptyState
        className="h-full"
        icon={<GitCompare className="h-5 w-5" />}
        title="Only one memory"
        body="Capture or import another note and it becomes available as a comparison target."
      />
    );
  }

  const comparable = notes.filter((note) => note.id !== selectedMemory.id && note.id !== target);

  return (
    <div className="flex h-full min-h-0 flex-col">
      <div className="shrink-0 border-b border-line px-2.5 py-2">
        <label className="block">
          <span className="sr-only">Compare with</span>
          <select
            className="mem-select w-full"
            value={target}
            onChange={(event) => setCompareId(event.target.value)}
          >
            {baseline ? <option value="baseline">Vault baseline</option> : null}
            {related.filter((memory) => memory.id !== selectedMemory.id).length > 0 ? (
              <optgroup label="Connected memory">
                {related
                  .filter((memory) => memory.id !== selectedMemory.id)
                  .map((memory) => (
                    <option key={memory.id} value={memory.id}>
                      {memory.note.title}
                    </option>
                  ))}
              </optgroup>
            ) : null}
            {comparable.length > 0 ? (
              <optgroup label="Any memory">
                {comparable.map((note) => (
                  <option key={note.id} value={note.id}>
                    {note.title}
                  </option>
                ))}
              </optgroup>
            ) : null}
          </select>
        </label>
        <div className="mt-2 flex items-center gap-2">
          <span className="mono text-[9.5px] text-faint">
            {target === "baseline" ? "baseline → now" : "memory → memory"}
          </span>
          <span className="ml-auto flex items-center gap-2">
            <span className="mono text-[10px] text-accent">+{counts.added}</span>
            <span className="mono text-[10px] text-coral">−{counts.removed}</span>
          </span>
        </div>
        {!baseline ? (
          <p className="mt-1.5 text-[10.5px] leading-relaxed text-faint">
            No imported baseline for this file, so the diff compares two memories.
          </p>
        ) : null}
      </div>

      {counts.added === 0 && counts.removed === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-2 px-5 text-center">
          <span className="flex h-10 w-10 items-center justify-center rounded-full border border-accent/30 bg-accent/10 text-accent">
            <Check className="h-4 w-4" strokeWidth={3} aria-hidden="true" />
          </span>
          <p className="text-[12.5px] font-medium text-ink">No changes</p>
          <p className="max-w-[30ch] text-[11.5px] leading-relaxed text-faint">
            {target === "baseline"
              ? "This note matches the file it was imported from."
              : "These two memories carry the same text."}
          </p>
          <button
            type="button"
            className="btn btn-secondary btn-sm mt-1"
            onClick={() => onOpenNote(selectedMemory.id)}
          >
            Open note
            <ArrowUpRight className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
      ) : (
        <div className="mem-scroll min-h-0 flex-1 overflow-auto">
          <div className="mem-diff">
            {items.map((item, index) => (
              <DiffLine key={index} item={item} />
            ))}
          </div>
        </div>
      )}
      <div className="shrink-0 border-t border-line px-2.5 py-1.5">
        <span className="mono text-[9px] text-faint">
          <FileDiff className="mr-1 inline h-3 w-3" aria-hidden="true" />
          {rows.length} lines · {selectedMemory.note.path}
        </span>
      </div>
    </div>
  );
}

function DiffLine({ item }: { item: DiffItem }) {
  if (item.kind === "gap") {
    return (
      <div className="mem-diff-gap">
        <span aria-hidden="true">···</span>
        {item.count} unchanged {item.count === 1 ? "line" : "lines"}
      </div>
    );
  }
  const sign = item.kind === "add" ? "+" : item.kind === "remove" ? "−" : " ";
  return (
    <div className={`mem-diff-row mem-diff-${item.kind}`}>
      <span className="mem-diff-num">{item.left ?? ""}</span>
      <span className="mem-diff-num">{item.right ?? ""}</span>
      <span className="mem-diff-sign" aria-hidden="true">
        {sign}
      </span>
      <span className="mem-diff-text">{item.text || " "}</span>
    </div>
  );
}

/* ---------------- details ---------------- */

function DetailsTab({
  selectedMemory,
  selectedEntity,
  entities,
  related,
  vault,
  onOpenNote,
  onOpenGraph,
  onSelectMemory,
  onOpenEntity,
}: {
  selectedMemory: MemoryRecord | null;
  selectedEntity: EntityRecord | null;
  entities: EntityRecord[];
  related: MemoryRecord[];
  vault: StoredVault | null;
  onOpenNote: (id: string) => void;
  onOpenGraph: (id: string) => void;
  onSelectMemory: (id: string) => void;
  onOpenEntity: (id: string) => void;
}) {
  if (selectedEntity) {
    return (
      <div className="mem-scroll h-full overflow-y-auto px-3 py-3">
        <div className="flex items-center gap-2">
          <KindDot color={selectedEntity.color} size={8} />
          <span className="eyebrow">{selectedEntity.kindLabel}</span>
        </div>
        <h2 className="display mt-2 text-[19px] text-ink">{selectedEntity.name}</h2>
        <p className="mt-2 text-[12px] leading-relaxed text-muted">{selectedEntity.summary}</p>
        <div className="mt-3 grid grid-cols-2 gap-2">
          <Stat label="Mentions" value={String(selectedEntity.mentionCount)} />
          <Stat label="Links" value={String(selectedEntity.linkCount)} />
        </div>
        <div className="mt-4">
          <span className="eyebrow">Related memories</span>
          <ul className="mt-2 grid gap-1">
            {related.slice(0, 5).map((memory) => (
              <li key={memory.id}>
                <button type="button" className="mem-related" onClick={() => onSelectMemory(memory.id)}>
                  <KindDot color={memory.color} size={6} />
                  <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink">
                    {memory.note.title}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm mt-3 w-full"
          onClick={() => onOpenGraph(selectedEntity.noteIds[0])}
        >
          <Network className="h-3.5 w-3.5" aria-hidden="true" />
          Open in graph
        </button>
      </div>
    );
  }

  if (!selectedMemory) {
    return (
      <EmptyState
        className="h-full"
        icon={<Info className="h-5 w-5" />}
        title="Nothing selected"
        body="Pick a memory or an entity and its state, sources and connections show up here."
      />
    );
  }

  const baseline = vault?.baseline[selectedMemory.note.path];
  return (
    <div className="mem-scroll h-full overflow-y-auto px-3 py-3">
      <div className="flex items-center gap-2">
        <KindDot color={selectedMemory.color} size={8} />
        <span className="eyebrow">{selectedMemory.kindLabel}</span>
        {vault ? (
          <span className="mono ml-auto text-[9px] text-faint">{vault.mode === "folder" ? "folder vault" : "download vault"}</span>
        ) : null}
      </div>
      <h2 className="display mt-2 text-[19px] text-ink">{selectedMemory.note.title}</h2>
      <p className="mt-2 text-[12px] leading-relaxed text-muted">{selectedMemory.note.summary}</p>

      <div className="mt-3 rounded-lg border border-line bg-black/20 p-2.5">
        <div className="flex items-baseline justify-between">
          <span className="eyebrow">Strength</span>
          <span className="mono text-[10px] text-faint">
            {selectedMemory.strength} · {strengthLabel(selectedMemory.strength)}
          </span>
        </div>
        <StrengthMeter
          value={selectedMemory.strength}
          color={selectedMemory.color}
          className="mt-2 w-full"
          label="Memory strength"
        />
      </div>

      <div className="mt-3 grid grid-cols-2 gap-2">
        <Stat label="Connections" value={String(selectedMemory.connections)} />
        <Stat label="Recalls" value={String(selectedMemory.recalls)} />
        <Stat label="Entities" value={String(entities.length)} />
        <Stat label="Baseline" value={baseline ? "synced" : "none"} />
      </div>

      <div className="mt-4">
        <span className="eyebrow">Entities</span>
        <div className="mt-2 flex flex-wrap gap-1.5">
          {entities.length > 0 ? (
            entities.map((entity) => (
              <EntityPill key={entity.id} entity={entity} onClick={onOpenEntity} />
            ))
          ) : (
            <span className="text-[11px] text-faint">No anchors yet.</span>
          )}
        </div>
      </div>

      <div className="mt-4">
        <span className="eyebrow">Connected</span>
        <ul className="mt-2 grid gap-1">
          {related.slice(0, 4).map((memory) => (
            <li key={memory.id}>
              <button type="button" className="mem-related" onClick={() => onSelectMemory(memory.id)}>
                <KindDot color={memory.color} size={6} />
                <span className="min-w-0 flex-1 truncate text-[11.5px] text-ink">
                  {memory.note.title}
                </span>
                <span className="mono text-[9px] text-faint">{memory.note.updated}</span>
              </button>
            </li>
          ))}
        </ul>
        {related.length === 0 ? <p className="text-[11px] text-faint">Nothing linked yet.</p> : null}
      </div>

      <div className="mt-4 flex gap-2">
        <button
          type="button"
          className="btn btn-secondary btn-sm flex-1"
          onClick={() => onOpenNote(selectedMemory.id)}
        >
          Open note
        </button>
        <button
          type="button"
          className="btn btn-quiet btn-sm flex-1"
          onClick={() => onOpenGraph(selectedMemory.id)}
        >
          <Network className="h-3.5 w-3.5" aria-hidden="true" />
          Graph
        </button>
      </div>
      <p className="mono mt-3 truncate border-t border-line pt-2 text-[9.5px] text-faint">
        {selectedMemory.note.path}
      </p>
    </div>
  );
}

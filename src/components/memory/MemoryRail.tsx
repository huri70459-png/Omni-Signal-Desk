import {
  BrainCircuit,
  CalendarClock,
  Database,
  Inbox,
  LayoutGrid,
  LibraryBig,
  Network,
  PanelLeftClose,
  Pin,
  RotateCcw,
  Search,
  Share2,
  Users,
} from "lucide-react";
import { Logo, Kbd } from "../ui";
import { KindDot } from "./atoms";
import type { Density, MemoryRecord, MemoryTab } from "../../lib/memory";

type Props = {
  tab: MemoryTab;
  memoryCount: number;
  entityCount: number;
  pinned: MemoryRecord[];
  onTab: (tab: MemoryTab) => void;
  onSelectMemory: (id: string) => void;
  onNavigate: (href: string) => void;
  onClose: () => void;
  onSearch: () => void;
  density: Density;
  onDensity: (density: Density) => void;
  onResetLayout: () => void;
  vaultName?: string;
  onOpenVault: () => void;
};

const APPS = [
  { label: "Desk", href: "#/desk", icon: LayoutGrid },
  { label: "Memory", href: "#/memory", icon: BrainCircuit },
  { label: "Graph", href: "#/graph", icon: Network },
  { label: "Library", href: "#/library", icon: LibraryBig },
  { label: "Inbox", href: "#/inbox", icon: Inbox },
  { label: "Recall", href: "#/recall", icon: CalendarClock },
];

const VIEWS: { id: MemoryTab; label: string; icon: typeof LayoutGrid }[] = [
  { id: "memories", label: "Memories", icon: BrainCircuit },
  { id: "entities", label: "Entities", icon: Users },
  { id: "timeline", label: "Timeline", icon: CalendarClock },
  { id: "graph", label: "Graph", icon: Share2 },
];

export function MemoryRail({
  tab,
  memoryCount,
  entityCount,
  pinned,
  onTab,
  onSelectMemory,
  onNavigate,
  onClose,
  onSearch,
  density,
  onDensity,
  onResetLayout,
  vaultName,
  onOpenVault,
}: Props) {
  return (
    <div className="mem-rail-inner flex h-full min-h-0 flex-col">
      <div className="flex items-start gap-2.5 border-b border-line px-4 py-4">
        <Logo size={30} />
        <div className="min-w-0 flex-1">
          <div className="eyebrow">Signal Desk</div>
          <div className="display truncate text-[17px] text-ink">Cortex Memory</div>
        </div>
        <button
          type="button"
          className="icon-btn h-8 w-8 shrink-0"
          aria-label="Hide app rail"
          onClick={onClose}
        >
          <PanelLeftClose className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>

      <div className="border-b border-line px-3 py-3">
        <button
          type="button"
          onClick={onSearch}
          className="flex w-full items-center gap-2 rounded-lg border border-line bg-black/25 px-2.5 py-2 text-left text-[12px] text-faint transition-colors hover:border-line-strong hover:text-muted"
        >
          <Search className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="flex-1 truncate">Search the whole vault</span>
          <Kbd>⌘K</Kbd>
        </button>
      </div>

      <nav className="mem-scroll min-h-0 flex-1 overflow-y-auto px-3 py-3" aria-label="Apps and memory views">
        <div className="mem-group-label">Apps</div>
        <ul className="space-y-0.5">
          {APPS.map((app) => {
            const Icon = app.icon;
            const active = app.href === "#/memory";
            return (
              <li key={app.href}>
                <button
                  type="button"
                  className="mem-nav"
                  aria-current={active ? "page" : undefined}
                  onClick={() => onNavigate(app.href)}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="flex-1 truncate">{app.label}</span>
                  {active ? <span className="mem-live-dot" aria-hidden="true" /> : null}
                </button>
              </li>
            );
          })}
        </ul>

        <div className="mem-group-label mt-5">Memory views</div>
        <ul className="space-y-0.5">
          {VIEWS.map((view) => {
            const Icon = view.icon;
            const active = tab === view.id;
            const count = view.id === "memories" ? memoryCount : view.id === "entities" ? entityCount : null;
            return (
              <li key={view.id}>
                <button
                  type="button"
                  className="mem-nav"
                  aria-current={active ? "true" : undefined}
                  onClick={() => onTab(view.id)}
                >
                  <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
                  <span className="flex-1 truncate">{view.label}</span>
                  {count !== null ? <span className="mem-count">{count}</span> : null}
                </button>
              </li>
            );
          })}
        </ul>

        {pinned.length > 0 ? (
          <>
            <div className="mem-group-label mt-5 flex items-center gap-1.5">
              <Pin className="h-3 w-3" aria-hidden="true" />
              Held close
            </div>
            <ul className="space-y-0.5">
              {pinned.slice(0, 4).map((memory) => (
                <li key={memory.id}>
                  <button
                    type="button"
                    className="mem-nav mem-nav-sub"
                    onClick={() => onSelectMemory(memory.id)}
                    title={memory.note.title}
                  >
                    <KindDot color={memory.color} size={6} />
                    <span className="flex-1 truncate">{memory.note.title}</span>
                  </button>
                </li>
              ))}
            </ul>
          </>
        ) : null}

        <div className="mt-6 rounded-lg border border-line bg-black/15 p-3">
          <div className="eyebrow">Shortcuts</div>
          <div className="mt-2 space-y-1.5 text-[11px] text-faint">
            <div className="flex items-center justify-between gap-2">
              <span>Toggle left</span>
              <Kbd>[</Kbd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Toggle right</span>
              <Kbd>]</Kbd>
            </div>
            <div className="flex items-center justify-between gap-2">
              <span>Focus search</span>
              <Kbd>/</Kbd>
            </div>
          </div>
        </div>
      </nav>

      <div className="border-t border-line p-3">
        <div className="flex items-center justify-between">
          <span className="eyebrow">Density</span>
          <button
            type="button"
            className="icon-btn h-7 w-7"
            onClick={onResetLayout}
            aria-label="Reset panel layout"
            title="Reset panel layout"
          >
            <RotateCcw className="h-3.5 w-3.5" aria-hidden="true" />
          </button>
        </div>
        <div
          className="mt-2 grid grid-cols-2 gap-1 rounded-lg border border-line bg-black/20 p-1"
          role="group"
          aria-label="Row density"
        >
          {(["cozy", "compact"] as const).map((option) => (
            <button
              key={option}
              type="button"
              className="mem-seg"
              aria-pressed={density === option}
              onClick={() => onDensity(option)}
            >
              {option === "cozy" ? "Cozy" : "Compact"}
            </button>
          ))}
        </div>

        <button
          type="button"
          onClick={onOpenVault}
          className="mt-3 w-full rounded-lg border border-line bg-black/20 p-2.5 text-left transition-colors hover:border-accent/30 hover:bg-black/30"
        >
          <div className="flex items-center gap-2">
            <Database className="h-3.5 w-3.5 text-accent" aria-hidden="true" />
            <span className="mono flex-1 truncate text-[10px] uppercase tracking-[0.1em] text-muted">
              {vaultName ? "Folder vault" : "Seed index"}
            </span>
          </div>
          <p className="mono mt-1 truncate text-[10.5px] text-faint">
            {vaultName ?? "~/brains/workshop"}
          </p>
        </button>
      </div>
    </div>
  );
}

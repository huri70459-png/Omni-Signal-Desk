import {
  ArrowUpRight,
  BookOpen,
  BrainCircuit,
  CalendarClock,
  FileText,
  Inbox,
  LayoutGrid,
  Link2,
  Network,
  PenLine,
  Search,
  Sparkles,
  Target,
} from "lucide-react";
import { Logo, Kbd } from "./ui";
import type { Route } from "../lib/router";
import type { Note } from "../lib/types";
import type { DriftReport } from "../lib/goals";

type SidebarProps = {
  route: Route;
  navigate: (href: string) => void;
  notes: Note[];
  inboxCount: number;
  linkCount: number;
  dueCount: number;
  drift?: DriftReport | null;
  vaultName?: string;
  onOpenVault: () => void;
  hubNote?: Note;
  hubLinks?: number;
  onSearch: () => void;
  onCapture: () => void;
  onOpenDesk: () => void;
  onDeck: () => void;
};

export function Sidebar({
  route,
  navigate,
  notes,
  inboxCount,
  linkCount,
  dueCount,
  drift,
  vaultName,
  onOpenVault,
  hubNote,
  hubLinks = 0,
  onSearch,
  onCapture,
  onOpenDesk,
  onDeck,
}: SidebarProps) {
  const orphanCount = notes.filter((n) => n.links.length === 0 && !n.inbox).length;

  const navItems = [
    { id: "desk", label: "Desk", href: "#/desk", icon: LayoutGrid },
    { id: "graph", label: "Graph", href: "#/graph", icon: Network },
    { id: "memory", label: "Memory", href: "#/memory", icon: BrainCircuit },
    { id: "inbox", label: "Inbox", href: "#/inbox", icon: Inbox, badge: inboxCount },
    { id: "library", label: "Library", href: "#/library", icon: BookOpen },
    { id: "recall", label: "Recall", href: "#/recall", icon: CalendarClock, badge: dueCount },
    { id: "librarian", label: "Librarian", href: "#/librarian", icon: Sparkles },
    { id: "wiki", label: "Wiki", href: "#/wiki", icon: FileText },
  ];

  return (
    <aside aria-label="Workspace" className="hidden w-[252px] shrink-0 border-r border-line lg:flex lg:flex-col lg:sticky lg:top-0 lg:h-screen">
      <div className="flex items-center justify-between px-4 pt-5 pb-4">
        <a
          href="#/desk"
          className="flex items-center gap-2.5 rounded-md"
          onClick={(e) => {
            e.preventDefault();
            navigate("#/desk");
          }}
          aria-label="Signal Desk — go to the desk"
        >
          <Logo />
          <span>
            <span className="block text-[14.5px] font-semibold tracking-[-0.015em]">Signal Desk</span>
            <span className="mono block text-[9.5px] uppercase tracking-[0.13em] text-faint">Workshop vault</span>
          </span>
        </a>
      </div>

      <div className="px-4">
        <div className="panel-flat grid grid-cols-3 divide-x divide-line px-1 py-2.5">
          {[
            { label: "Notes", value: notes.length },
            { label: "Links", value: linkCount },
            { label: "Inbox", value: inboxCount },
          ].map((stat) => (
            <div key={stat.label} className="px-2.5 text-center">
              <div className="mono text-[15px] font-medium leading-tight text-ink">{stat.value}</div>
              <div className="mono mt-0.5 text-[9px] uppercase tracking-[0.12em] text-faint">{stat.label}</div>
            </div>
          ))}
        </div>
      </div>

      <div className="mt-3 space-y-2 px-4">
        <button type="button" className="btn btn-primary w-full justify-between" onClick={onCapture}>
          <span className="flex items-center gap-2">
            <PenLine className="h-4 w-4" aria-hidden="true" />
            New capture
          </span>
          <span className="mono rounded border border-black/20 bg-black/10 px-1.5 py-0.5 text-[10px] leading-none text-[#07231c]">
            C
          </span>
        </button>
        <button type="button" className="btn btn-secondary w-full justify-between" onClick={onSearch}>
          <span className="flex items-center gap-2">
            <Search className="h-4 w-4" aria-hidden="true" />
            Search vault
          </span>
          <span className="flex items-center gap-1">
            <Kbd>⌘</Kbd>
            <Kbd>K</Kbd>
          </span>
        </button>
      </div>

      <nav aria-label="Primary" className="mt-6 px-2.5">
        <ul className="space-y-0.5">
          {navItems.map((item) => {
            const active =
              item.id === "desk" ? route.name === "desk" || route.name === "note" : route.name === item.id;
            const Icon = item.icon;
            return (
              <li key={item.id}>
                <a
                  href={item.href}
                  aria-current={active ? "page" : undefined}
                  onClick={(e) => {
                    e.preventDefault();
                    if (item.id === "inbox") {
                      onOpenDesk();
                      navigate("#/inbox");
                    } else {
                      navigate(item.href);
                    }
                  }}
                  className={`group flex items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] transition-colors ${
                    active
                      ? "bg-accent-soft text-ink"
                      : "text-muted hover:bg-white/[0.04] hover:text-ink"
                  }`}
                >
                  <Icon
                    className={`h-4 w-4 transition-colors ${active ? "text-accent" : "text-faint group-hover:text-muted"}`}
                    aria-hidden="true"
                  />
                  <span className={`flex-1 ${active ? "font-medium" : ""}`}>{item.label}</span>
                  {"badge" in item && item.badge ? (
                    <span
                      className={`mono rounded-full px-1.5 py-0.5 text-[10px] leading-none ${
                        active ? "bg-accent/20 text-accent" : "bg-white/[0.06] text-muted"
                      }`}
                    >
                      {item.badge}
                    </span>
                  ) : null}
                </a>
              </li>
            );
          })}
          <li>
            <button
              type="button"
              data-deck-trigger
              aria-label="Open CORTEX mission control"
              onClick={onDeck}
              className="group flex w-full items-center gap-2.5 rounded-[7px] px-2.5 py-2 text-[13px] text-muted transition-colors hover:bg-white/[0.04] hover:text-ink"
            >
              <Sparkles className="h-4 w-4 text-faint transition-colors group-hover:text-muted" aria-hidden="true" />
              <span className="flex-1 text-left">
                Mission control<span className="sr-only"> deck</span>
              </span>
            </button>
          </li>
        </ul>
      </nav>

      <div className="mt-6 px-4">
        <div className="eyebrow mb-2.5">Signals</div>
        <ul className="space-y-1.5 text-[12px]">
          <li>
            <button
              type="button"
              onClick={() => {
                navigate("#/inbox");
              }}
              className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left text-muted transition-colors hover:bg-white/[0.04] hover:text-ink"
            >
              <Sparkles className="mt-0.5 h-3.5 w-3.5 shrink-0 text-accent" aria-hidden="true" />
              <span>
                <span className="text-ink">{inboxCount} captures</span> waiting for a home
              </span>
            </button>
          </li>
          <li>
            <button
              type="button"
              onClick={() => navigate("#/library")}
              className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left text-muted transition-colors hover:bg-white/[0.04] hover:text-ink"
            >
              <Link2 className="mt-0.5 h-3.5 w-3.5 shrink-0 text-amber" aria-hidden="true" />
              <span>
                <span className="text-ink">{orphanCount} notes</span> with no links
              </span>
            </button>
          </li>
          <li>
            <button
              type="button"
              onClick={() => navigate("#/recall/review")}
              className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left text-muted transition-colors hover:bg-white/[0.04] hover:text-ink"
            >
              <CalendarClock className="mt-0.5 h-3.5 w-3.5 shrink-0 text-muted" aria-hidden="true" />
              <span>
                <span className="text-ink">{dueCount} notes</span> due for review
              </span>
            </button>
          </li>
          {drift ? (
            <li>
              <button
                type="button"
                onClick={() => navigate("#/librarian")}
                className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left text-muted transition-colors hover:bg-white/[0.04] hover:text-ink"
              >
                <Target
                  className={`mt-0.5 h-3.5 w-3.5 shrink-0 ${
                    drift.band === "on-goal" ? "text-accent" : drift.band === "drifting" ? "text-amber" : "text-rose"
                  }`}
                  aria-hidden="true"
                />
                <span>
                  {drift.state === "no-data" ? (
                    <>
                      <span className="text-ink">Drift</span> · no review data
                    </>
                  ) : (
                    <>
                      <span className="text-ink">Drift {drift.score}/100</span> · {drift.band.replace("-", " ")}
                    </>
                  )}
                </span>
              </button>
            </li>
          ) : null}
          {hubNote ? (
            <li>
              <button
                type="button"
                onClick={() => navigate(`#/note/${hubNote.id}`)}
                className="flex w-full items-start gap-2 rounded-md px-1.5 py-1 text-left text-muted transition-colors hover:bg-white/[0.04] hover:text-ink"
              >
                <ArrowUpRight className="mt-0.5 h-3.5 w-3.5 shrink-0 text-violet" aria-hidden="true" />
                <span className="min-w-0">
                  Hub: <span className="text-ink">{hubNote.title}</span> · {hubLinks} links
                </span>
              </button>
            </li>
          ) : null}
        </ul>
      </div>

      <div className="mt-auto px-4 pb-4">
        <button
          type="button"
          onClick={onOpenVault}
          className="w-full rounded-lg border border-line bg-black/20 p-3 text-left transition-colors hover:border-accent/30 hover:bg-black/30"
        >
          <div className="flex items-center gap-2">
            <span className="h-1.5 w-1.5 rounded-full bg-accent shadow-[0_0_8px_rgba(124,224,195,0.7)]" aria-hidden="true" />
            <span className="mono text-[10px] uppercase tracking-[0.1em] text-muted">
              {vaultName ? "Vault imported" : "Indexed locally"}
            </span>
          </div>
          <p className="mono mt-1.5 truncate text-[10.5px] text-faint">{vaultName ?? "~/brains/workshop"}</p>
          <div className="mt-2.5 flex items-center justify-between border-t border-line pt-2 text-[10px] text-faint">
            <span className="flex items-center gap-1">
              <Kbd>⌘</Kbd>
              <Kbd>K</Kbd>
              <span className="ml-0.5">to search</span>
            </span>
            <span className="mono text-[9.5px] uppercase tracking-[0.08em]">{vaultName ? "files" : "v1 · local-first"}</span>
          </div>
        </button>
      </div>
    </aside>
  );
}

type MobileBarProps = {
  route: Route;
  navigate: (href: string) => void;
  inboxCount: number;
  dueCount: number;
  onSearch: () => void;
  onCapture: () => void;
  onDeck: () => void;
};

export function MobileBar({ route, navigate, inboxCount, dueCount, onSearch, onCapture, onDeck }: MobileBarProps) {
  const items = [
    { id: "desk", label: "Desk", href: "#/desk" },
    { id: "graph", label: "Graph", href: "#/graph" },
    { id: "memory", label: "Memory", href: "#/memory" },
    { id: "inbox", label: `Inbox ${inboxCount}`, href: "#/inbox" },
    { id: "library", label: "Library", href: "#/library" },
    { id: "recall", label: dueCount > 0 ? `Recall ${dueCount}` : "Recall", href: "#/recall" },
  ];
  const activeId =
    route.name === "library"
      ? "library"
      : route.name === "graph"
        ? "graph"
        : route.name === "memory"
          ? "memory"
          : route.name === "inbox"
            ? "inbox"
            : route.name === "recall"
              ? "recall"
              : "desk";

  return (
    <header className="mobile-bar sticky top-0 z-30 border-b border-line bg-canvas/92 backdrop-blur-md lg:hidden">
      <div className="flex items-center justify-between gap-2 px-4 pt-3 pb-2.5">
        <a
          href="#/desk"
          className="flex items-center gap-2 rounded-md"
          onClick={(e) => {
            e.preventDefault();
            navigate("#/desk");
          }}
          aria-label="Signal Desk — go to the desk"
        >
          <Logo size={30} />
          <span className="text-[13.5px] font-semibold tracking-[-0.01em]">Signal Desk</span>
        </a>
        <div className="flex items-center gap-1.5">
          <button type="button" className="icon-btn h-9 w-9" onClick={onSearch} aria-label="Search vault">
            <Search className="h-4 w-4" aria-hidden="true" />
          </button>
          <button
            type="button"
            className="btn btn-primary btn-sm h-9"
            onClick={onCapture}
            aria-label="New capture"
          >
            <PenLine className="h-3.5 w-3.5" aria-hidden="true" />
            Capture
          </button>
        </div>
      </div>
      <nav aria-label="Primary" className="flex gap-1 px-3 pb-2">
        {items.map((item) => {
          const active = item.id === activeId;
          return (
            <a
              key={item.id}
              href={item.href}
              aria-current={active ? "page" : undefined}
              onClick={(e) => {
                e.preventDefault();
                navigate(item.href);
              }}
              className={`flex-1 rounded-md py-1.5 text-center text-[12px] transition-colors ${
                active ? "bg-accent-soft font-medium text-accent" : "text-muted hover:text-ink"
              }`}
            >
              {item.label}
            </a>
          );
        })}
        <button
          type="button"
          data-deck-trigger
          onClick={onDeck}
          aria-label="Open CORTEX mission control"
          className="flex-1 rounded-md py-1.5 text-center text-[12px] text-muted transition-colors hover:text-ink"
        >
          Deck<span className="sr-only">Mission control deck</span>
        </button>
      </nav>
    </header>
  );
}

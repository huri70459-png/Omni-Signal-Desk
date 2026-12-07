import { lazy, Suspense, useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from "react";
import { FileQuestion } from "lucide-react";
import { Sidebar, MobileBar } from "./components/Sidebar";
import { Hero } from "./components/Hero";
import { TriagePanel } from "./components/TriagePanel";
import { GraphCanvas } from "./components/GraphCanvas";
import { FilterRail } from "./components/Inspector";
import { Inspector } from "./components/Inspector";
import { LibraryView } from "./components/LibraryView";
import { NoteView } from "./components/NoteView";
import { CommandPalette } from "./components/CommandPalette";
import { CaptureDialog } from "./components/CaptureDialog";
import { VaultDialog } from "./components/VaultDialog";
import { CommandDeck } from "./components/CommandDeck";
import { ApprovalDialog } from "./components/ApprovalDialog";
import { ErrorBoundary } from "./components/ErrorBoundary";
import { Toasts, type ToastData, type ToastTone } from "./components/Toasts";
import { EmptyState, ErrorState, SkeletonDesk } from "./components/ui";
import { useRoute } from "./lib/router";
import { parseAgainstVault } from "./lib/markdown";
import { appendLink, patchFrontmatter } from "./lib/patch";
import { remapIds, remapList, remapRecord } from "./lib/migrate";
import { onStorageError } from "./lib/store";
import { computeDrift, loadGoals, type GoalSet } from "./lib/goals";
import { clearStoredVault, readStoredVault, writeStoredVault, type StoredVault } from "./lib/vault";
import {
  advanceReview,
  createThread,
  dueReviews,
  readReview,
  readThreads,
  seedReview,
  writeReview,
  writeThreads,
} from "./lib/synthesis";
import {
  buildIndex,
  clearStoredNotes,
  createCapturedNote,
  loadBrain,
  mergeNotes,
  readStoredNotes,
  suggestLinks,
  typeCounts,
  writeStoredNotes,
} from "./lib/brain";
import { NOTE_TYPES, type Note, type NoteType, type RecallTab, type ReviewState, type ReviewVerdict, type Thread } from "./lib/types";

/** Route views load on first visit; the desk, library and note frames stay in the initial chunk. */
const GraphWorkspace = lazy(() =>
  import("./components/graph/GraphWorkspace").then((module) => ({ default: module.GraphWorkspace })),
);
const MemoryWorkspace = lazy(() =>
  import("./components/memory/MemoryWorkspace").then((module) => ({ default: module.MemoryWorkspace })),
);
const RecallView = lazy(() =>
  import("./components/RecallView").then((module) => ({ default: module.RecallView })),
);
const LibrarianView = lazy(() =>
  import("./components/librarian/LibrarianView").then((module) => ({ default: module.LibrarianView })),
);
const WikiView = lazy(() =>
  import("./components/librarian/WikiView").then((module) => ({ default: module.WikiView })),
);

function RouteFallback() {
  return (
    <div className="panel mx-auto mt-8 w-full max-w-[560px] p-5" aria-busy="true" aria-label="Loading the view">
      <div className="skeleton h-4 w-32 rounded" />
      <div className="mt-3 space-y-2">
        <div className="skeleton h-3 w-full rounded" />
        <div className="skeleton h-3 w-4/5 rounded" />
        <div className="skeleton h-3 w-2/3 rounded" />
      </div>
    </div>
  );
}

/** One broken route never takes the sidebar, palette or toasts down with it. */
function RouteBoundary({ k, children }: { k: string; children: ReactNode }) {
  return (
    <ErrorBoundary resetKey={k} label="This view">
      <Suspense fallback={<RouteFallback />}>{children}</Suspense>
    </ErrorBoundary>
  );
}

function revealDesk() {
  const reduce = window.matchMedia("(prefers-reduced-motion: reduce)").matches;
  document
    .getElementById("desk-workspace")
    ?.scrollIntoView({ behavior: reduce ? "auto" : "smooth", block: "start" });
}

export default function App() {
  const [route, navigate] = useRoute();
  const [phase, setPhase] = useState<"loading" | "ready" | "error">("loading");
  const [error, setError] = useState<string | null>(null);
  const [retryKey, setRetryKey] = useState(0);

  const [notes, setNotes] = useState<Note[]>([]);
  const [goals, setGoals] = useState<GoalSet | null>(null);
  const [triageId, setTriageId] = useState<string | null>(null);
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [filters, setFilters] = useState<Set<NoteType>>(() => new Set(NOTE_TYPES.map((t) => t.id)));
  const [focusActive, setFocusActive] = useState(false);

  const [paletteOpen, setPaletteOpen] = useState(false);
  const [captureOpen, setCaptureOpen] = useState(false);
  const [toasts, setToasts] = useState<ToastData[]>([]);
  const toastSeq = useRef(0);

  const [threads, setThreads] = useState<Thread[]>(() => readThreads());
  const [review, setReviewState] = useState<ReviewState>(() => readReview());
  const [renameMap, setRenameMap] = useState<Map<string, string>>(() => new Map());
  const [vault, setVault] = useState<StoredVault | null>(() => readStoredVault());
  const [vaultOpen, setVaultOpen] = useState(false);
  const [deckOpen, setDeckOpen] = useState(false);
  const [storageError, setStorageError] = useState<string | null>(null);

  useEffect(() => onStorageError(setStorageError), []);

  useEffect(() => {
    writeThreads(threads);
  }, [threads]);

  useEffect(() => {
    writeReview(review);
  }, [review]);

  useEffect(() => {
    if (vault) writeStoredVault(vault);
  }, [vault]);

  useEffect(() => {
    let cancelled = false;
    setPhase("loading");
    setError(null);
    const imported = readStoredVault();
    if (imported) {
      setVault(imported);
      setNotes(imported.notes);
      setReviewState((prev) => seedReview(imported.notes, prev));
      const firstInbox = imported.notes.find((note) => note.inbox);
      setTriageId(firstInbox ? firstInbox.id : null);
      setPhase("ready");
      return () => {
        cancelled = true;
      };
    }
    setVault(null);
    loadBrain()
      .then((data) => {
        if (cancelled) return;
        const merged = mergeNotes(data.notes, readStoredNotes());
        setNotes(merged);
        setReviewState((prev) => seedReview(merged, prev));
        const firstInbox = merged.find((note) => note.inbox);
        setTriageId(firstInbox ? firstInbox.id : null);
        setPhase("ready");
      })
      .catch((cause: Error) => {
        if (cancelled || cause.name === "AbortError") return;
        setError(cause.message);
        setPhase("error");
      });
    return () => {
      cancelled = true;
    };
  }, [retryKey]);

  const dismissToast = useCallback((id: number) => {
    setToasts((prev) => prev.filter((toast) => toast.id !== id));
  }, []);

  const pushToast = useCallback((tone: ToastTone, title: string, description?: string) => {
    toastSeq.current += 1;
    const toast: ToastData = { id: toastSeq.current, tone, title, description };
    setToasts((prev) => [...prev.slice(-2), toast]);
  }, []);

  useEffect(() => {
    const controller = new AbortController();
    loadGoals(controller.signal)
      .then(setGoals)
      .catch(() => {});
    return () => controller.abort();
  }, []);

  const persistNotes = useCallback(
    (updated: Note[]) => {
      if (vault) {
        const next = { ...vault, notes: updated };
        setVault(next);
        if (writeStoredVault(next).ok) setStorageError(null);
      } else if (writeStoredNotes(updated).ok) {
        setStorageError(null);
      }
    },
    [vault],
  );

  const retryStorage = useCallback(() => {
    const result = vault ? writeStoredVault({ ...vault, notes }) : writeStoredNotes(notes);
    if (result.ok) setStorageError(null);
  }, [vault, notes]);

  const index = useMemo(() => buildIndex(notes), [notes]);
  const applyLibrarianNotes = useCallback(
    (updated: Note[]) => {
      setNotes(updated);
      persistNotes(updated);
    },
    [persistNotes],
  );  const inbox = useMemo(() => notes.filter((note) => note.inbox), [notes]);
  const counts = useMemo(() => typeCounts(notes), [notes]);

  const activeInbox = useMemo(() => {
    if (inbox.length === 0) return null;
    return inbox.find((note) => note.id === triageId) ?? inbox[0];
  }, [inbox, triageId]);

  const suggestions = useMemo(
    () => (activeInbox ? suggestLinks(activeInbox, notes, 3) : []),
    [activeInbox, notes],
  );

  const candidates = useMemo(() => {
    if (!activeInbox) return [];
    const suggested = new Set(suggestions.map((s) => s.note.id));
    return notes.filter(
      (note) => !note.inbox && note.id !== activeInbox.id && !suggested.has(note.id),
    );
  }, [notes, activeInbox, suggestions]);

  const topHubs = useMemo(
    () =>
      [...notes]
        .map((note) => ({ note, degree: index.degree.get(note.id) ?? 0 }))
        .sort((a, b) => b.degree - a.degree || a.note.title.localeCompare(b.note.title))
        .slice(0, 5),
    [notes, index.degree],
  );

  const filteredNotes = useMemo(() => notes.filter((note) => filters.has(note.type)), [notes, filters]);
  const dueCount = useMemo(() => dueReviews(review, notes).length, [review, notes]);
  const reviewActive = useMemo(() => Object.keys(review).length, [review]);
  const drift = useMemo(
    () => (goals ? computeDrift(notes, goals, { dueCount, reviewActive }) : null),
    [goals, notes, dueCount, reviewActive],
  );

  const selectedNote = selectedId ? index.byId.get(selectedId) ?? null : null;
  const selectedDegree = selectedId ? index.degree.get(selectedId) ?? 0 : 0;
  const selectedBacklinks = useMemo(() => {
    if (!selectedId) return [];
    return (index.backlinks.get(selectedId) ?? [])
      .map((id) => index.byId.get(id))
      .filter((note): note is Note => Boolean(note));
  }, [selectedId, index]);
  const selectedNeighbours = useMemo(() => {
    if (!selectedId) return [];
    const ids = index.neighbours.get(selectedId) ?? new Set<string>();
    return [...ids].map((id) => index.byId.get(id)).filter((note): note is Note => Boolean(note));
  }, [selectedId, index]);

  const openDesk = useCallback(() => {
    navigate("#/desk");
    if (!triageId && inbox[0]) setTriageId(inbox[0].id);
    window.setTimeout(() => {
      revealDesk();
    }, 80);
  }, [navigate, triageId, inbox]);

  const openNote = useCallback(
    (id: string) => {
      const note = notes.find((n) => n.id === id);
      if (note?.inbox) setTriageId(id);
      setSelectedId(id);
      navigate(`#/note/${id}`);
    },
    [navigate, notes, setTriageId],
  );

  const openInGraph = useCallback(
    (id: string) => {
      const note = notes.find((n) => n.id === id);
      if (note?.inbox) setTriageId(id);
      setSelectedId(id);
      setFocusActive(true);
      navigate("#/graph");
      window.setTimeout(() => {
        revealDesk();
      }, 80);
    },
    [navigate, notes],
  );

  const fileNote = useCallback(
    (noteId: string, linkIds: string[], type: NoteType) => {
      const target = notes.find((note) => note.id === noteId);
      const next = notes.find((note) => note.inbox && note.id !== noteId) ?? null;
      const updated = notes.map((note) => {
        if (note.id === noteId) {
          let raw = note.raw;
          if (typeof raw === "string" && raw !== "") {
            for (const id of linkIds) {
              const linked = notes.find((entry) => entry.id === id);
              if (linked) raw = appendLink(raw, linked.title).text;
            }
            raw = patchFrontmatter(raw, "type", type).text;
          }
          return {
            ...note,
            inbox: false,
            type,
            updated: "Just now",
            links: Array.from(new Set([...note.links, ...linkIds])),
            path: typeof note.raw === "string" && note.raw !== "" ? note.path : note.path.replace(/^inbox\//, ""),
            ...(typeof raw === "string" ? { raw } : {}),
          };
        }
        if (linkIds.includes(note.id) && !note.links.includes(noteId)) {
          const linkedRaw =
            typeof note.raw === "string" && note.raw !== "" && target
              ? appendLink(note.raw, target.title).text
              : note.raw;
          return {
            ...note,
            links: [...note.links, noteId],
            ...(typeof linkedRaw === "string" ? { raw: linkedRaw } : {}),
          };
        }
        return note;
      });
      setNotes(updated);
      persistNotes(updated);
      setTriageId(next ? next.id : null);
      setSelectedId((current) => (current === noteId ? (next ? next.id : null) : current));
      setFocusActive(false);
      const linkLabel = `${linkIds.length} ${linkIds.length === 1 ? "link" : "links"} added`;
      pushToast(
        "success",
        `Filed “${target?.title ?? "note"}”`,
        `${linkLabel} · ${(target?.path ?? "vault").replace(/^inbox\//, "")}`,
      );
    },
    [notes, persistNotes, pushToast],
  );

  const keepNote = useCallback(
    (noteId: string) => {
      const target = notes.find((note) => note.id === noteId);
      const rest = inbox.filter((note) => note.id !== noteId);
      const next = rest[0] ?? inbox[0] ?? null;
      setTriageId(next ? next.id : null);
      pushToast("info", "Kept in the inbox", `“${target?.title ?? "Capture"}” is still waiting for a home.`);
    },
    [notes, inbox, pushToast],
  );

  const captureNote = useCallback(
    ({ title, body, type }: { title: string; body: string; type: NoteType }) => {
      const note = createCapturedNote({ title, body, type });
      const updated = [note, ...notes];
      setNotes(updated);
      persistNotes(updated);
      setTriageId(note.id);
      setSelectedId(null);
      pushToast("success", `Captured “${note.title}”`, "Landed in inbox · links get suggested at triage");
    },
    [notes, persistNotes, pushToast],
  );

  const openVault = useCallback(() => {
    setPaletteOpen(false);
    setVaultOpen(true);
  }, []);

  const importVault = useCallback((next: StoredVault) => {
    const renamed = remapIds(notes, next.notes);
    setVault(next);
    setNotes(next.notes);
    setRenameMap(renamed);
    setReviewState((prev) => seedReview(next.notes, remapRecord(prev, renamed)));
    if (renamed.size > 0) {
      setThreads((prev) => prev.map((thread) => ({ ...thread, items: remapList(thread.items, renamed) })));
    }
    setSelectedId(null);
    setFilters(new Set(NOTE_TYPES.map((type) => type.id)));
    setTriageId(next.notes.find((note) => note.inbox)?.id ?? null);
    setPhase("ready");
  }, [notes]);

  const markWritten = useCallback((written: { path: string; text: string; mtime: number }[]) => {
    setVault((prev) => {
      if (!prev) return prev;
      const baseline = { ...prev.baseline };
      const mtimes = { ...prev.mtimes };
      for (const entry of written) {
        baseline[entry.path] = entry.text;
        mtimes[entry.path] = entry.mtime;
      }
      const texts = new Map(written.map((entry) => [entry.path, entry.text]));
      const vaultNotes = prev.notes.map((note) =>
        texts.has(note.path) ? { ...note, raw: texts.get(note.path) as string } : note,
      );
      return { ...prev, baseline, mtimes, notes: vaultNotes };
    });
  }, []);

  const adoptDisk = useCallback(
    (path: string, text: string, mtime: number) => {
      const adopted = parseAgainstVault(path, text, mtime, notes);
      const existing = notes.find((note) => note.path === path);
      const updated = notes.map((note) =>
        note.path === path ? { ...adopted, id: existing?.id ?? adopted.id } : note,
      );
      setNotes(updated);
      if (vault) {
        setVault({
          ...vault,
          notes: updated,
          baseline: { ...vault.baseline, [path]: text },
          mtimes: { ...vault.mtimes, [path]: mtime },
        });
      } else {
        writeStoredNotes(updated);
      }
    },
    [notes, vault],
  );

  const resetVault = useCallback(() => {
    clearStoredVault();
    clearStoredNotes();
    setVault(null);
    setRetryKey((key) => key + 1);
  }, []);

  const openRecall = useCallback(
    (tab: RecallTab) => {
      navigate(tab === "ask" ? "#/recall" : `#/recall/${tab}`);
    },
    [navigate],
  );

  const startThread = useCallback(
    (title: string, question: string) => {
      const thread = createThread(title, question);
      setThreads((prev) => [thread, ...prev]);
      pushToast("success", "Thread started", `“${thread.title}” · add notes to build the outline`);
    },
    [pushToast],
  );

  const threadFromAsk = useCallback(
    (title: string, question: string, items: string[]) => {
      const thread = createThread(title, question, items);
      setThreads((prev) => [thread, ...prev]);
      navigate("#/recall/threads");
      pushToast("success", "Thread saved", `${items.length} ${items.length === 1 ? "note" : "notes"} · “${thread.title}”`);
    },
    [navigate, pushToast],
  );

  const updateThread = useCallback((thread: Thread) => {
    setThreads((prev) => prev.map((current) => (current.id === thread.id ? { ...thread, updatedAt: Date.now() } : current)));
  }, []);

  const deleteThread = useCallback(
    (id: string) => {
      const target = threads.find((thread) => thread.id === id);
      setThreads((prev) => prev.filter((thread) => thread.id !== id));
      pushToast("info", "Thread deleted", target ? `“${target.title}” is gone; its notes stay in the vault.` : undefined);
    },
    [threads, pushToast],
  );

  const reviewNote = useCallback(
    (id: string, verdict: ReviewVerdict) => {
      const note = notes.find((candidate) => candidate.id === id);
      setReviewState((prev) => advanceReview(prev, id, verdict));
      const title = `“${note?.title ?? "Note"}”`;
      if (verdict === "true") pushToast("success", `${title} held`, "Pushed to its next interval");
      else if (verdict === "revise") pushToast("info", `${title} needs work`, "Back to step 1 · resurfaces tomorrow");
      else pushToast("info", `${title} snoozed`, "Quiet for a week");
    },
    [notes, pushToast],
  );

  const toggleType = useCallback((type: NoteType) => {    setFilters((prev) => {
      const next = new Set(prev);
      if (next.has(type)) next.delete(type);
      else next.add(type);
      return next;
    });
  }, []);

  const resetFilters = useCallback(() => {
    setFilters(new Set(NOTE_TYPES.map((type) => type.id)));
  }, []);

  useEffect(() => {
    if (route.name === "inbox") {
      const timer = window.setTimeout(() => {
        revealDesk();
      }, 90);
      return () => window.clearTimeout(timer);
    }
  }, [route.name]);

  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      const target = event.target as HTMLElement | null;
      const typing =
        Boolean(target) &&
        (["INPUT", "TEXTAREA", "SELECT"].includes(target!.tagName) || target!.isContentEditable);

      if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === "k") {
        event.preventDefault();
        setCaptureOpen(false);
        setPaletteOpen((open) => !open);
        return;
      }
      if (event.key === "Escape") {
        setPaletteOpen(false);
        setCaptureOpen(false);
        return;
      }
      if (typing || paletteOpen || captureOpen) return;
      if (event.metaKey || event.ctrlKey || event.altKey) return;

      if (event.key.toLowerCase() === "c") {
        event.preventDefault();
        setCaptureOpen(true);
      }
      if (event.key.toLowerCase() === "f" && selectedId) {
        event.preventDefault();
        setFocusActive((value) => !value);
      }
      if (event.key.toLowerCase() === "r") {
        event.preventDefault();
        openRecall("review");
      }
      if (event.key === "/" && route.name !== "memory") {
        event.preventDefault();
        setPaletteOpen(true);
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [paletteOpen, captureOpen, selectedId, openRecall, route.name]);

  if (phase === "loading") return <SkeletonDesk />;

  if (phase === "error") {
    return (
      <ErrorState
        message={error ?? "The vault index could not be read."}
        detail="signal-desk · local index · brain.json"
        onRetry={() => setRetryKey((value) => value + 1)}
        onReset={() => {
          clearStoredNotes();
          setRetryKey((value) => value + 1);
        }}
      />
    );
  }

  const routeNote = route.name === "note" ? index.byId.get(route.id) ?? null : null;
  const routeKey = route.name === "note" ? `note:${route.id}` : route.name;

  return (
    <div
      className={
        route.name === "graph" || route.name === "memory" ? "min-h-screen" : "min-h-screen lg:flex"
      }
    >
      {route.name !== "graph" && route.name !== "memory" ? (
        <Sidebar
          route={route}
          navigate={navigate}
          notes={notes}
          inboxCount={inbox.length}
          linkCount={index.linkCount}
          dueCount={dueCount}
          drift={drift}
          vaultName={vault?.name}
          onOpenVault={openVault}
          hubNote={topHubs[0]?.note}
          hubLinks={topHubs[0]?.degree}
          onSearch={() => setPaletteOpen(true)}
          onCapture={() => setCaptureOpen(true)}
          onOpenDesk={openDesk}
          onDeck={() => setDeckOpen(true)}
        />
      ) : null}

      <div className="min-w-0 flex-1">
        {storageError ? (
          <div
            role="alert"
            className="sticky top-0 z-40 flex flex-wrap items-center gap-x-3 gap-y-1 border-b border-amber-400/40 bg-amber-500/15 px-4 py-2 text-sm text-amber-100"
          >
            <span className="font-medium">Changes are not being saved.</span>
            <span className="min-w-0 flex-1 opacity-90">{storageError}</span>
            <button
              type="button"
              onClick={retryStorage}
              className="rounded-md border border-amber-300/50 px-2 py-0.5 text-xs font-medium hover:bg-amber-400/20"
            >
              Retry
            </button>
          </div>
        ) : null}
        {route.name !== "graph" && route.name !== "memory" ? (
          <MobileBar
            route={route}
            navigate={navigate}
            inboxCount={inbox.length}
            dueCount={dueCount}
            onSearch={() => setPaletteOpen(true)}
            onCapture={() => setCaptureOpen(true)}
            onDeck={() => setDeckOpen(true)}
          />
        ) : null}

        <main
          className={
            route.name === "graph" || route.name === "memory"
              ? "w-full"
              : "mx-auto w-full max-w-[1560px] page-pad"
          }
          id="main"
        >
          {route.name === "graph" ? (
            <RouteBoundary k={routeKey}>
              <GraphWorkspace
                notes={notes}
                filters={filters}
                selectedId={selectedId}
                onSelect={setSelectedId}
                onOpenNote={openNote}
                onToggleType={toggleType}
                onResetFilters={resetFilters}
                onToast={pushToast}
                onDesk={() => navigate("#/desk")}
              />
            </RouteBoundary>
          ) : route.name === "memory" ? (
            <RouteBoundary k={routeKey}>
              <MemoryWorkspace
                notes={notes}
                vault={vault}
                remap={renameMap}
                tab={route.tab}
                onTab={(tab) => navigate(`#/memory/${tab}`)}
                onOpenNote={openNote}
                onOpenGraph={(id) => {
                  if (id) openInGraph(id);
                }}
                onCapture={() => setCaptureOpen(true)}
                onOpenVault={openVault}
                onOpenPalette={() => setPaletteOpen(true)}
                onNavigate={navigate}
                onToast={pushToast}
              />
            </RouteBoundary>
          ) : route.name === "librarian" ? (
            <RouteBoundary k={routeKey}>
              <LibrarianView
                notes={notes}
                dueCount={dueCount}
                reviewActive={reviewActive}
                onApplyNotes={applyLibrarianNotes}
                onOpenNote={openNote}
                onToast={pushToast}
              />
            </RouteBoundary>
          ) : route.name === "wiki" ? (
            <RouteBoundary k={routeKey}>
              <WikiView notes={notes} onOpenNote={openNote} onToast={pushToast} />
            </RouteBoundary>
          ) : route.name === "recall" ? (
            <RouteBoundary k={routeKey}>
              <RecallView
                tab={route.tab}
                notes={notes}
                threads={threads}
                review={review}
                dueCount={dueCount}
                onTab={openRecall}
                onOpenNote={openNote}
                onCreateThread={startThread}
                onCreateThreadFromAsk={threadFromAsk}
                onUpdateThread={updateThread}
                onDeleteThread={deleteThread}
                onVerdict={reviewNote}
                onToast={pushToast}
              />
            </RouteBoundary>
          ) : route.name === "library" ? (
            <LibraryView
              notes={notes}
              filters={filters}
              degree={index.degree}
              onToggleType={toggleType}
              onResetFilters={resetFilters}
              onOpenNote={openNote}
              onCapture={() => setCaptureOpen(true)}
            />
          ) : route.name === "note" ? (
            routeNote ? (
              <NoteView
                note={routeNote}
                outgoing={(routeNote.links
                  .map((id) => index.byId.get(id))
                  .filter((note): note is Note => Boolean(note)))}
                backlinks={(index.backlinks.get(routeNote.id) ?? [])
                  .map((id) => index.byId.get(id))
                  .filter((note): note is Note => Boolean(note))}
                neighbours={[...(index.neighbours.get(routeNote.id) ?? new Set<string>())]
                  .map((id) => index.byId.get(id))
                  .filter((note): note is Note => Boolean(note))}
                degree={index.degree.get(routeNote.id) ?? 0}
                onOpenNote={openNote}
                onOpenInGraph={openInGraph}
                onBack={() => navigate("#/library")}
              />
            ) : (
              <div className="panel mx-auto mt-10 max-w-[520px]">
                <EmptyState
                  icon={<FileQuestion className="h-4 w-4" aria-hidden="true" />}
                  title="That note isn’t in this vault"
                  body="The link may point at a capture that was never filed, or a file renamed outside the desk."
                  action={
                    <button type="button" className="btn btn-secondary btn-sm" onClick={() => navigate("#/library")}>
                      Back to the library
                    </button>
                  }
                />
              </div>
            )
          ) : (
            <>
              <Hero
                notes={notes}
                linkCount={index.linkCount}
                inboxCount={inbox.length}
                hub={topHubs[0]}
                onOpenDesk={openDesk}
                onSearch={() => setPaletteOpen(true)}
              />

              <div
                id="desk-workspace"
                className="grid scroll-mt-4 items-start gap-4 pb-12 lg:grid-cols-[minmax(0,1.05fr)_minmax(0,1fr)] xl:grid-cols-[380px_minmax(0,1fr)_300px]"
              >
                <div className="min-w-0">
                  <TriagePanel
                    inbox={inbox}
                    active={activeInbox}
                    suggestions={suggestions}
                    candidates={candidates}
                    onSelect={(id) => {
                      setTriageId(id);
                      setSelectedId(id);
                    }}
                    onFile={fileNote}
                    onKeep={keepNote}
                    onCapture={() => setCaptureOpen(true)}
                  />
                </div>

                <div className="flex min-w-0 flex-col gap-4">
                  <GraphCanvas
                    notes={notes}
                    filters={filters}
                    selectedId={selectedId}
                    focusActive={focusActive}
                    onSelect={(id) => {
                      setSelectedId(id);
                      setFocusActive(false);
                    }}
                    onToggleFocus={() => setFocusActive((value) => !value)}
                    onResetFilters={resetFilters}
                    onOpenGraph={() => navigate("#/graph")}
                  />
                </div>

                <div className="flex min-w-0 flex-col gap-4 lg:col-span-2 lg:grid lg:grid-cols-2 lg:items-start xl:col-span-1 xl:block xl:space-y-4">
                  <FilterRail
                    counts={counts}
                    filters={filters}
                    onToggle={toggleType}
                    onReset={resetFilters}
                    visibleCount={filteredNotes.length}
                    total={notes.length}
                  />
                  <Inspector
                    note={selectedNote}
                    degree={selectedDegree}
                    backlinks={selectedBacklinks}
                    neighbours={selectedNeighbours}
                    topHubs={topHubs}
                    focusActive={focusActive}
                    onOpenNote={openNote}
                    onToggleFocus={() => setFocusActive((value) => !value)}
                    onClear={() => {
                      setSelectedId(null);
                      setFocusActive(false);
                    }}
                  />
                </div>
              </div>
            </>
          )}
        </main>
      </div>

      <VaultDialog
        open={vaultOpen}
        onClose={() => setVaultOpen(false)}
        vault={vault}
        notes={notes}
        onImport={(next) => importVault(next)}
        onWritten={markWritten}
        onAdoptDisk={adoptDisk}
        onReset={resetVault}
        onToast={pushToast}
      />

      <CommandPalette
        open={paletteOpen}
        notes={notes}
        degree={index.degree}
        onClose={() => setPaletteOpen(false)}
        onOpenNote={openNote}
        onDesk={() => {
          setPaletteOpen(false);
          openDesk();
        }}
        onGraph={() => {
          setPaletteOpen(false);
          navigate("#/graph");
        }}
        onMemory={() => {
          setPaletteOpen(false);
          navigate("#/memory");
        }}
        onLibrarian={() => {
          setPaletteOpen(false);
          navigate("#/librarian");
        }}
        onWiki={() => {
          setPaletteOpen(false);
          navigate("#/wiki");
        }}
        onLibrary={() => {
          setPaletteOpen(false);
          navigate("#/library");
        }}
        onCapture={() => {
          setPaletteOpen(false);
          setCaptureOpen(true);
        }}
        onRecall={(tab) => {
          setPaletteOpen(false);
          openRecall(tab);
        }}
        onVault={openVault}
      />

      <CaptureDialog open={captureOpen} onClose={() => setCaptureOpen(false)} onSave={captureNote} />

      <CommandDeck open={deckOpen} onClose={() => setDeckOpen(false)} />
      <ApprovalDialog />

      <Toasts toasts={toasts} onDismiss={dismissToast} />
    </div>
  );
}

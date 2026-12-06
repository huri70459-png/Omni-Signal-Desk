# Signal Desk

## Goal and users
A command center for a personal knowledge base, built for researchers and builders who live in their notes. It answers three questions in one screen: what is unread, what is unlinked, and what is ready to become an argument. "Working" means a user can open the desk, triage an inbox note into a permanent note with suggested links, see the graph and backlinks update, and find any note from the keyboard.

## Scope
In scope: a seeded but editable knowledge base (notes, types, links, bodies), inbox triage with suggested links, force-directed note graph with filters and focus, backlink panel, full-text keyboard search, quick capture, note reading, recall (ask with citations, threads, spaced review), importing a folder of markdown files and writing changed notes back, local persistence, responsive layouts, and loading/empty/error/success states.
Out of scope: a real filesystem sync engine, AI embeddings, multi-user accounts, and server persistence. The graph is a local visual model of links, not an embeddable graph database.

## Architecture
- Vite + React + TypeScript: fast static build, no server needed for local-first data.
- Tailwind CSS v4 with a small token layer: design tokens live as CSS variables so colour, radius and spacing stay consistent.
- d3-force for graph layout: deterministic-ish force simulation, no heavy rendering engine.
- Data: `public/brain.json` fetched at runtime (gives a real loading and error path). User changes (triage, links, captures) persist to `localStorage` under `signal-desk.v1`.
- Real files: `src/lib/markdown.ts` parses a folder of markdown (frontmatter, H1 titles, folder types, `[[wiki-links]]`, unknown keys kept in `meta`); `src/lib/vault.ts` adds a File System Access folder adapter with mtime conflict checks and a download fallback, persisting the imported vault under `signal-desk.vault.v1`.
- Routing: lightweight hash routes (`#/desk`, `#/library`, `#/note/<id>`, `#/recall`, `#/recall/threads`, `#/recall/review`) so every navigation target exists and survives refresh.
- Recall layer: `src/lib/synthesis.ts` ranks notes for a question, builds thread outlines, and owns the review schedule; threads and review state persist under `signal-desk.threads.v1` and `signal-desk.review.v1`, separate from the notes key.
- Components: AppShell, Sidebar, Hero, TriagePanel, GraphCanvas, FilterRail, Inspector, CommandPalette, NoteView, RecallView (AskPanel, ThreadsView, ReviewQueue), VaultDialog, Toasts, state surfaces (skeleton, empty, error).
- Auth/hosting: none needed; static hosting. Preview runs on the managed dev server.

## Risks and assumptions
- The reference video shows a desktop-first 3D graph; on phones a 3D canvas is unusable, so mobile gets a compact 2D graph plus list-based triage.
- The dataset is illustrative product content, not a real export; no provenance is claimed.
- Local storage can be corrupt or unavailable; the loader treats both as recoverable errors.
- Assumed product name "Signal Desk", a local-first markdown knowledge base, because the brief only supplies a direction name and the reference is a general second-brain demo.

## Phase 1: Desk that closes the loop
Goal: a working, openable command center where a note is triaged, linked, and found again.
- [x] App shell with Signal Desk tokens, sidebar, hero, filter rail
- [x] Seeded knowledge base with types, links and note bodies
- [x] Inbox triage: select note, review suggested links, file it with links applied
- [x] Graph canvas: type filters, selection, focus mode, keyboard hints
- [x] Inspector with backlinks and note preview
- [x] Command palette search (Ctrl/Cmd+K) with keyboard navigation
- [x] Quick capture, library view, note detail with backlinks
- [x] Loading, empty, error and success states
- [x] Desktop and mobile browser verification

Acceptance: open the preview, triage the first inbox note with its suggested links, watch the graph and backlink counts update, reload and keep the change, then find any note from Cmd/Ctrl+K.

Shipped: triage applies links in both directions and persists to localStorage; verified at 1440, 1024 and 390 widths with no horizontal overflow, console errors or failed requests. The loading skeleton, inbox-zero, graph-empty, library-no-match, note-missing and vault-error surfaces are implemented; the error path was exercised by making the index unavailable.

## Phase 2: Recall and synthesis
Goal: turn stored links into arguments.
- [x] Ask-the-brain panel over local notes
- [x] Saved "threads" that collect notes into an outline
- [x] Daily review queue with spaced resurfacing

Acceptance: open `#/recall`, ask a question and get ranked passages with citations, save the answer as a thread and reorder it, then clear a review pass and keep both after a reload.

Shipped: `src/lib/synthesis.ts` holds the extractive ask (title/summary/body weights, link-adjacency boost, gap reporting, best-sentence excerpts), thread storage under `signal-desk.threads.v1` with markdown export, and the review schedule under `signal-desk.review.v1` (1→3→7→14→30→60 days; "still true" advances, "needs work" resets, snooze adds a week). Review seeds every non-inbox, non-archived note from its `updated` age, so the queue is populated on first open. Verified with `npx tsc -b`, `npm run build`, and browser runs at 1440, 1280, 390: ask → evidence → save as thread → reorder → reload, review verdict → toast → reload keeps "1 reviewed today", Ctrl+K "ask the vault" action, and `r` opening the queue. No overflow, page or console errors; the phone pass reports only the app-wide small-caps label size as advisory.

## Phase 3: Real files
Goal: replace the seed with a real vault.
- [x] Import a folder of markdown files with wiki-links
- [x] Write-back to files, conflict handling
- [x] Optional sync adapter

Shipped: `src/lib/markdown.ts` parses frontmatter, H1 titles, folder-inferred types, `[[wiki-links]]` (resolved by title or filename, aliases ignored) and keeps unknown frontmatter keys in `meta` so write-back never drops them; `serialiseNote` writes a canonical file. `src/lib/vault.ts` holds the two adapters — a File System Access folder (read/write, recursive walk, skips dot folders) and a download fallback that saves changed `.md` files for browsers without folder access — plus `signal-desk.vault.v1` persistence of the imported notes, baseline text and mtimes. Write-back only touches notes whose canonical text differs from the imported baseline, compares each file's `lastModified` before writing, and reports conflicts for a keep-disk/overwrite choice. `VaultDialog` opens from the sidebar footer, the palette and the seed-state card; importing swaps the desk onto the imported notes, reseeds review from them, and survives reload.

Verified: `npx tsc -b`, `npm run build` (383.92 kB), a node fixture run over real files on disk (5 notes, 1 empty-file issue, 1 dangling link, 4 resolved links, full serialise → re-import round trip with links, bodies, inbox flag and unknown frontmatter intact), an adapter check (baseline/mtime capture, zero pending writes after import, exactly one after an edit, conflict on changed mtime, storage round-trip and corrupt-storage fallback), and browser checks at 1440/390 for the dialog from sidebar and palette, Escape to close, no overflow. Not drivable headlessly: the OS folder picker and the file chooser, so the import → write-back loop itself still needs one manual pass in Chrome.

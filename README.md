# Cortex Signal Desk

A local-first second brain: triage an inbox, browse a note graph in 2D or 3D, recall what you know, work over real markdown files, and organise everything in a Cortex Memory workspace — with a local librarian model and a compiled LLM wiki on top.

Built with Vite, React 19, TypeScript and Tailwind CSS v4. No backend account, no cloud store: notes live in your browser and, when you import one, in your own folder of markdown files.

## Features

- **Desk** — today's queue, inbox triage, file a note (links both ways), capture a new one.
- **Graph** — 2D canvas and 3D scene, force layout, communities, depth focus, shortest path, heat colours, inferred edges, minimap, search.
- **Library** — every note, filters by type and folder, backlinks and outgoing links.
- **Recall** — extractive ask with evidence, thread outlines, and a 1 → 3 → 7 → 14 → 30 → 60 day review schedule.
- **Markdown vault** — import a folder of `.md` files, edit them here, write back with conflict detection; a download fallback when the folder API is unavailable.
- **Cortex Memory** — memories, entities, timeline, a resizable app rail and utility dock (file tree, diff, details).
- **Librarian** — hybrid retrieval (BM25 + hashed vectors, RRF), goal parsing and drift scoring, proposals with a ledger.
- **Wiki** — compiled digest, project, entity and decision pages with staleness tracking.

## Run it

```bash
npm install
npm run dev      # http://localhost:3000
```

```bash
npm run build    # production bundle in dist/
npx vitest run   # unit tests
npx tsc -b       # type check
```

Optional: the librarian gateway (local model via Ollama, traces to `.librarian/traces.jsonl`).

```bash
node server/librarian.mjs   # http://127.0.0.1:4319
```

## Layout

```
src/lib/         brain loading, markdown + vault adapters, graph model, search,
                 goals, wiki, librarian, memory derivation, diff, synthesis
src/components/  desk, library, recall, graph (2D/3D/workspace), memory, librarian
server/          local librarian gateway
public/          seeded brain.json, vault seed and judged retrieval queries
```

Seed data ships in `public/brain.json`; nothing is sent anywhere.

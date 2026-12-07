# Signal Desk — V2 implementation blueprint

Status: P0–P5 are implemented; `npm run gate` is green (tsc 0, 22 test files / 221 tests, gateway tests, build, eval nDCG@5 0.9558). Two honest exceptions: P2-06 embeddings stay off (measured −0.0024 nDCG against hashed), and P4-03 is missing only its browser leg on a 2 000-note fixture. The roadmap below is unchanged; item text is the contract, not a progress log.
This file is the single source of truth for v2. One item = one change = one gate run.

## 0. How this plan is enforced

- **Serial execution.** Item *n+1* starts only when item *n*'s gate is green. Items marked `‖` may run in either order but never concurrently with each other.
- **Red first.** Every item ships its failing test in the same change as the fix. The change is not started until the test fails for the stated reason; it is not closed until it passes.
- **One gate.** `npm run gate` is the only definition of green: typecheck, unit tests, production build, and from P2-05 the relevance eval. A passing item-specific test with a red gate is not done.
- **No silent scope.** An item that turns out to need a different approach stops the line and comes back to you as a plan change; it is never re-scoped inside the code.
- **No "follow-up" items.** If a change needs a second change to be correct, both are in the same item.

## 1. Verdict on the audit

The audit is accurate. Every finding below was re-read in the code during this review; the line references are current.

### 1.1 Confirmed findings

| # | Finding | Evidence |
|---|---|---|
| A1 | `serialiseNote` rebuilds a file from `body: string[]`, which parsing has already flattened, so bold, tables, fences, list markers and unknown frontmatter die on any edit | `src/lib/markdown.ts:224` |
| A2 | The import baseline is the **re-serialisation**, not the file, so a fresh import hides that the baseline is already lossy | `src/lib/vault.ts:167` |
| A3 | Folder write-back drops the subfolder (`path.split("/").pop()`), and the create branch has no conflict check | `src/lib/vault.ts:191` |
| A4 | `updated` stores "4h ago" and decay compares it with `now`, so note age is frozen at import time | `src/lib/markdown.ts`, `src/lib/synthesis.ts:33` |
| A5 | The tokenizer strips everything outside `[a-z0-9\s-]` and drops short terms: "RAG", "API", "AI", Devanagari and accented text are unsearchable | `src/lib/brain.ts:12` |
| A6 | Three engines with three tokenizers (brain, memory, synthesis) | `src/lib/brain.ts:12`, `src/lib/memory.ts`, `src/lib/synthesis.ts` |
| A7 | Hashed vectors are labelled "Semantically close, no shared keyword" — the claim is false for a hash collision | `src/lib/search.ts:339` |
| A8 | Link popularity is recomputed with a full scan **per note per query** (O(N²)); `maxDegree` also scans all notes | `src/lib/search.ts:313`, `src/lib/search.ts:331` |
| A9 | Every librarian proposal is coerced to `{type:"link", a: ids[0], b: ids[1]}` | `src/lib/librarian.ts:449` |
| A10 | Drift divides by `Math.round(due / 8)`, so the denominator is invented rather than the due count | `src/lib/librarian.ts:281` |
| A11 | The gateway has no Origin check, no content-type check, and `/traces` is unauthenticated; the rate-limit map is unbounded | `server/librarian.mjs:223`, `server/librarian.mjs:237` |
| A12 | Review seeding puts every due note into day 1 with no cap | `src/lib/synthesis.ts:293` |
| A13 | `.field` is unlayered while Tailwind v4 utilities are layered, so `.field` wins over any utility regardless of specificity | `src/styles.css:1` (`@import "tailwindcss"`), `src/styles.css:233` |
| A14 | Library rows merge Links and Updated into one cell under a four-column header | `src/components/LibraryView.tsx:213` |
| A15 | No route-level `lazy`, no `ErrorBoundary`; a render throw blanks the app | `src/App.tsx`, `src/main.tsx` |
| A16 | A 550 ms artificial floor pads every seeded `loadBrain` fetch, so the skeleton is held to a fixed minimum on top of the network time | `src/lib/brain.ts:172` |
| A17 | Package name is `signal-desk` while the product and UI are Cortex | `package.json` |
| A18 | Two notes sharing a title resolve `[[Title]]` to whichever won the map, silently | `src/lib/markdown.ts` link map |
| A19 | `Note.id = slugify(path)` while files key on path: a rename breaks review, thread and wiki state | `src/lib/markdown.ts:136` |
| A20 | The graph was never audited and 2D/3D have already diverged | `src/components/graph/*` |

### 1.2 Three recommendations replaced

1. **`remark`/`mdast` + `yaml` → a span patcher.** mdast re-serialises, which is the same class of loss being fixed. A pure span patcher over the raw text is ~250 lines, adds no dependency, and makes "bytes outside the patched range are identical" a property test instead of a hope.
2. **Dexie as a P0 foundation → `store.ts` behind an interface.** 31 notes is ~200 KB; the real failure is silent quota errors, not capacity. A typed repository with `{ok:false}` results, a persistence request and JSON export fixes the failure; Dexie sits behind the same interface later if a trigger fires (see §8).
3. **Transformers.js in the browser by default → an optional gateway provider.** 30–120 MB on a phone for a marginal gain against an app whose value is offline determinism. Hashed vectors stay the default; a real model goes behind the existing gateway and must clear +0.03 nDCG before it can become default.

### 1.3 Gaps the audit had no line item for

- Baseline fidelity (A2) is the root cause behind A1 and needs its own test — now P0-02.
- Quota and IO failures are swallowed with no return value — P0-06, P4-01.
- `Note.id` vs path on rename — P4-02.
- Duplicate titles — P0-07.
- `/traces` exposure and unbounded rate-limit growth — P1-02.
- The graph is unaudited and 2D/3D drifted — P5-07.

## 2. Measured baseline (this workspace, 2026-12-06)

| Check | Result |
|---|---|
| `npx tsc -b --pretty false` | exit 0 |
| `npx vitest run` | 9 files, 80 tests passed |
| `npm run build` | exit 0 |
| Corpus | 31 notes, 31 chunks |
| Index build | 4.5 ms |
| Query | 0.17 ms/query (31 notes) |
| Judged set | 30 queries |
| nDCG@5 | **0.9028** |
| recall@5 | **0.7444** |
| nDCG@10 | 0.9076 |
| recall@10 | 0.7667 |
| Current test gates | `nDCG@5 > 0.8`, `recall@5 ≥ 0.7` — both far below the target |

The recall gate is the honest gap: the current suite would pass a retriever that misses a quarter of the judged notes at 5. P2-05 makes the gate real.

## 3. Frozen decisions

Changing any line here is a plan change, not an implementation detail.

- **Engine.** In-browser BM25 + hashed-vector RRF, no server dependency. Optional embedding provider through the local gateway. No Postgres/pgvector, Meilisearch or Elasticsearch at this corpus size. The desk's retriever stays frozen here: the server-side memory graph (Prisma + pgvector) is a separate subsystem, already shipped in §11/§12, and never becomes the desk's search path.
- **Index schema.** `chunk = {id, noteId, heading, text, termCounts, length, vector, fingerprint}`, `noteFingerprints: Map<noteId, fingerprint>`, `fingerprint = hash(raw + updatedAt + type + links)`, plus `stats = {maxDegree, inbound, recencyByNote}` computed once per build. Cache key `cortex.search.index.v2`; a schema change bumps the key.
- **Ranking.** `1/(10 + rank_lex) + 0.9/(10 + rank_vec)`, then boosts **last** — `× (1 + 0.06·exp(-ageDays/90)) × (1 + 0.04·log1p(inbound)/log1p(maxInbound))`, ties by title. Filters are constraints, never boosts.
- **Freshness.** Reindex changed notes only, debounced 250 ms; full rebuild only on import or cache-version bump. Budget: p95 < 50 ms/query and < 400 ms build at 2 000 notes.
- **Relevance gate.** 60 judged queries (30 current + acronyms, accents, Devanagari, typos, no-result, filtered). `nDCG@5 ≥ 0.90`, `recall@5 ≥ 0.78`, `recall@10 ≥ 0.90`, no query regressing more than 0.01 against `public/eval/baseline.json`.
- **Write model.** Files are the source of truth. Edits are span patches on the raw text, verified by re-read and hash before the write is reported successful. `serialiseNote` is demoted to a migration/export helper and never runs on the write path.
- **Time.** Epoch milliseconds in memory, ISO 8601 in frontmatter, one formatter and one parser in `src/lib/time.ts`. Relative strings are read once by the migration and never written.
- **Storage.** One `store.ts` repository over `localStorage` with versioned keys, `{ok}` results and surfaced failures; JSON export/import. IndexedDB behind the same interface only if a trigger fires.
- **Security.** The gateway is loopback-only, enforces an Origin allow-list on state-changing routes, requires JSON content type, caps body/response size, and serves traces only to allow-listed or non-browser loopback requests (or any authenticated request when `SIGNAL_LIBRARIAN_TOKEN` is set).
- **Fusion topology.** One origin, one host. The Next.js shell (from F1) is the only thing served; it hosts the unchanged Vite build at `/desk/*`, the deck at `/desk/CORTEX-ULTRON.html`, and proxies `/librarian/*` and `/telemetry` to the gateway on `127.0.0.1:4319`. The desk build therefore carries `base: "/desk/"`, and every app-owned URL goes through `baseUrl()` (`src/lib/base.ts`) over `import.meta.env.BASE_URL` instead of a root-absolute literal. Four invariants hold from F0 on: **I1** same origin, always — no subdomain or port split, which is what keeps `localStorage` and the vault record valid; **I2** the deck iframe stays same-origin and `fromParent` stays the only accepted message sender; **I3** SSE event type names are frozen (`SYSTEM_PERFORMANCE`, `AGENT_TASK_UPDATE`, …) — later phases consume them and never rename them; **I4** the default embedding provider stays `hashedProvider`; a model swap is an eval decision, never a side effect of wiring.

## 4. Gate protocol

`npm run gate` must exist before any other item and must be the exact command quoted in every item's evidence.

```json
"gate": "tsc -b --pretty false && vitest run --reporter=dot && vite build"
```

P1-02 appends `&& node --test server/__tests__` once the gateway suite exists. P2-05 adds `"eval"` and appends `&& npm run eval`. No script is added before the file it runs exists.

`vitest.config.ts` sets `fileParallelism: false`: the 2 000-note perf budgets in `search.perf.test.ts` measure wall time, and competing workers pushed a legitimate run to 624 ms against its 600 ms bar. The thresholds did not change.

An item is **Done** only when all five hold:

1. The named test failed before the change, for the stated reason, and passes after.
2. `npm run gate` exits 0, and the full output is quoted in the change's evidence.
3. For UI items: browser check at 390 px and 1280 px with the named assertions, no new console or page errors, no horizontal overflow.
4. No existing test was edited, skipped or deleted. If one had to change, the item says which assertion and why.
5. Behaviour outside the item is unchanged — proven by a test where the risk is real (siblings byte-identical, unrelated state keys untouched).

## 5. Roadmap

### P0 — Data integrity (blocking; nothing else starts)

**P0-00 · Gate scripts** — `package.json`
Change: add the `gate` script exactly as above; `vitest` config already collects `src/lib/__tests__`.
Acceptance: `npm run gate` exits 0 on the current code; a deliberately failing assertion in a scratch test makes it exit non-zero (proof recorded, scratch test removed).
Gate: itself.

**P0-01 · Raw text on the note model** — `src/lib/types.ts`, `src/lib/markdown.ts`
Change: `Note.raw: string`; `body` becomes a parsed view derived from `raw`; `plainText()` leaves the write path.
Acceptance: over every corpus fixture in `src/lib/__tests__/fixtures.ts` and every file in `public/vault/`, `note.raw === file.text` byte for byte; no exported function used by `vault.ts` calls `plainText()`.
Test: `src/lib/__tests__/markdown.test.ts` — "raw round-trips every corpus file".
Risk: memory growth; 2 000 notes ≈ 2 MB, accepted.

**P0-02 · Baseline is the file** — `src/lib/vault.ts`
Change: `baseline[path] = file.text`; add a `VaultAdapter` seam so the write path is testable without the OS picker.
Acceptance: import a fixture folder → zero pending writes **and** `baseline[p] === files[p].text` for every path; a file containing bold, a table and a fence imported and then edited diffs only the edited line.
Test: new `src/lib/__tests__/vault.test.ts` with an in-memory adapter.

**P0-03 · Span patcher** — new `src/lib/patch.ts`
Change: pure functions `patchFrontmatter(raw, key, value)`, `patchTitle(raw, title)`, `patchParagraph(raw, index, text)`, `appendLink(raw, title)`; each returns `{text, span}`.
Acceptance: property test over 1 000 random operations — bytes outside `span` are identical; CRLF preserved; a file with no trailing newline keeps that; frontmatter key order and comments preserved.
Test: new `src/lib/__tests__/patch.test.ts`.

**P0-04 · Write path uses the patcher** — `src/lib/vault.ts`
Change: writes patch the raw text, create missing directories through `getDirectoryHandle(dir, {create:true})`, keep the original path, conflict-check creates.
Acceptance: edit `clients/acme.md` → same path, every sibling byte-identical; edit `a/b/c.md` → nested dirs created; create `inbox/x.md` when it exists → `conflict`, nothing written.
Test: `vault.test.ts` — three named cases.

**P0-05 · Backups and read-back verification** — `src/lib/vault.ts`
Change: snapshot to `.signal/backups/<iso>/<path>` before write; re-read after write and compare hashes; on mismatch restore and return `{status:"restored"}`.
Acceptance: a corrupting test adapter returns `restored`, file bytes equal the pre-write bytes, UI shows the restore.
Test: `vault.test.ts` — "corrupt write is rolled back and reported".

**P0-06 · Storage failures are visible** — new `src/lib/store.ts`, `src/lib/brain.ts`, `src/App.tsx`
Change: `writeStoredNotes`/`writeStoredVault` return `{ok:true} | {ok:false, error}`; a `storage-error` subscriber drives a persistent banner with Retry.
Acceptance: a throwing `localStorage` stub yields `{ok:false}` and the banner text "Changes could not be saved"; Retry calls the write again and clears on success.
Test: `src/lib/__tests__/store.test.ts`.

**P0-07 · Duplicate titles** — `src/lib/markdown.ts`
Change: `[[Title]]` resolves same-directory first, then shortest path, and sets `ambiguous: true` when two candidates remain.
Acceptance: `a/Notes.md` and `b/Notes.md` fixtures → a link from `a/x.md` targets `a/Notes.md`; from the root, the shortest path wins and `ambiguous` is true; the note view shows the ambiguity chip.
Test: `markdown.test.ts` — "duplicate titles resolve deterministically".

**P0-08 · Frontmatter fidelity corpus** — `src/lib/__tests__/fixtures/frontmatter/*.md`
Change: six fixtures (comments, reordered keys, quoting, block lists, CRLF, no trailing newline) drive the patcher.
Acceptance: patching one body paragraph leaves every other byte identical in all six.

### P1 — Honesty and security

**P1-01 · Honest retrieval labels** — `src/lib/search.ts`, `src/components/CommandPalette.tsx`
Change: `SearchHit.reason` carries evidence (`shared terms`, `similar wording`, `weak`); a collision-only hit is labelled weak and never "semantically close"; the palette shows a mode badge "BM25 + vector".
Acceptance: zero-shared-term query → `weak === true`; a query with terms → the reason names them; a constructed hash collision never claims semantic closeness.
Test: `search.test.ts` — three cases.

**P1-02 · Gateway hardening** — `server/librarian.mjs`
Change: loopback bind, Origin allow-list on POST, 415 on non-JSON, optional `X-Signal-Token`, Host check, `/traces` restricted to allow-listed/non-browser loopback or token, rate-limit map pruned to 1 000 keys.
Acceptance: `Origin: https://evil.test` → 403; `text/plain` → 415; token set and missing → 401; `/traces` with evil Origin → 403; 1 001 distinct IPs → map ≤ 1 000.
Test: new `server/__tests__/gateway.test.mjs` via `node --test` against an ephemeral port.

**P1-03 · Typed proposals with verified citations** — `server/librarian.mjs`, `src/lib/librarian.ts`, `src/components/librarian/LibrarianView.tsx`
Change: proposal schema `{kind:"link"|"merge"|"retitle"|"summarise", targets, cites:[{noteId, quote}], rationale}`; the server rejects a cite that is not a substring of the cited note; the client applies the operation through the patcher; merge is idempotent by proposal hash; a ledger in `.signal/ledger.json` holds the pre-edit raw for byte-identical undo.
Acceptance: fabricated quote → 422 and nothing applied; the same merge applied twice yields one merge; undo restores byte-identical raw.
Test: `librarian.test.ts` + gateway test.

**P1-04 · Drift denominator is the due count** — `src/lib/goals.ts`
Change: the review-debt weight is `Math.min(24, dueCount * 1.5)` (1 due → 1.5, 2 → 3, 24 → 24, 60 → 24), so no single debt term can exceed the 0–100 scale; an empty review schedule (`reviewActive` 0) → `{score: 0, state: "no-data"}`, not 100.
Acceptance: 24 due → no component divides by more than 24; 100 random fixtures → score within [0, 100]; empty due → `no-data`.
Test: `goals.test.ts` (pins 1→1.5, 2→3, 24→24, 60→24 and the `no-data` case).

**P1-05 · Wiki links and generated pages** — `src/lib/wiki.ts`, `src/components/librarian/WikiView.tsx`
Change: render `[[links]]` as internal anchors and title chips; exclude `generated: true` pages from import and retrieval.
Acceptance: `[[Apex]]` renders `<a href="#/note/apex">`; a generated page appears in no search hit and no vault tree.
Test: `wiki.test.ts` + `search.test.ts`.

**P1-06 · Review seeding caps** — `src/lib/synthesis.ts`
Change: at most 8 new cards per day and 20 active per day; existing schedule untouched.
Acceptance: 31 notes on first open → 8 cards; second open same day → 8; day two adds 8; snooze unaffected.
Test: `synthesis.test.ts`.

### P2 — One retriever

**P2-01 · Tokenizer** — new `src/lib/text.ts`
Change: `Intl.Segmenter`, NFKC, acronyms and 2-letter terms kept, Devanagari and accents preserved, en+hi stopwords, light stem, trigram fallback for typos.
Acceptance: table-driven 20 cases — `RAG`→`rag`, `API`→`api`, `café`→`cafe`, `कृत्रिम` preserved, `retreival` finds `retrieval` in the top 3, `the` removed.
Test: new `src/lib/__tests__/text.test.ts`.

**P2-02 · Delete the duplicate parsers** — `src/lib/brain.ts`, `src/lib/memory.ts`, `src/lib/synthesis.ts`, `src/lib/time.ts`
Change: one tokenizer (P2-01), one relative-time parser and one age function.
Acceptance: the three old local implementations are gone (no regex duplicated across modules); `time.test.ts` covers all 12 formats the old parsers accepted.
Test: new `src/lib/__tests__/time.test.ts`.

**P2-03 · One ranking path** — `src/lib/synthesis.ts`, `src/lib/brain.ts`
Change: `askBrain` and `suggestLinks` rank through `searchIndexed`.
Acceptance: for all 30 judged queries, top-5 ids are identical across the three entry points.
Test: `synthesis.test.ts` — "one retriever, one top five".

**P2-04 · Precomputed statistics** — `src/lib/search.ts`
Change: `maxDegree`, inbound counts and recency in `buildSearchIndex`; no per-hit scan.
Acceptance: synthetic 2 000-note corpus → p95 query < 50 ms, build < 400 ms; `index.stats` present and used by scoring.
Test: new `src/lib/__tests__/search.perf.test.ts`.

**P2-05 · Judged set 60 + baseline + eval gate** — `public/eval/*`, `src/lib/__tests__/eval.test.ts`
Change: 30 new queries (acronyms, accents, Devanagari, typos, no-result, filtered), `baseline.json`, and the `eval` script; `eval.test.ts` enforces §3 gates and the per-query delta; `gate` now ends with `&& npm run eval`.
Acceptance: `npm run eval` prints the three metrics and exits 0 at or above the gates; `SIGNAL_EVAL_SHUFFLE=1` makes it exit non-zero (proves the gate can fail).
Test: itself.

**P2-06 · Optional gateway embeddings** — `server/librarian.mjs`, `src/lib/search.ts`
Change: `EmbeddingProvider` interface, `/embed` proxy to Ollama, hashed fallback.
Acceptance: provider down → ranked ids identical to baseline; provider up → nDCG@5 ≥ baseline + 0.03, otherwise the feature stays off by default.
Test: `search.test.ts` + gateway test.

**Status: done, feature stays off.** Measured with `BAAI/bge-small-en-v1.5` (384-dim, fastembed) over the exact chunk texts and 60 judged queries: nDCG@5 0.9534 vs hashed 0.9558 (−0.0024), recall@5 0.9222 vs 0.9333, recall@10 0.9500 vs 0.9444. Below the +0.03 bar, so `hashedProvider` remains the default. Measuring it exposed a real defect: `searchIndexed` hashed every query at 1 024 dims regardless of the index's provider, and `cosine` compared the overlapping prefix, so any provider-built index scored noise. Fixed — the index now carries its query embedder (`SearchIndex.embedQuery`), and `cosine` returns 0 for mismatched dimensions. Pinned by `search.test.ts` › "query vectors follow the index's embedding space" (3 tests). Ollama is not installed on this machine; the probe used a real transformer model as the stand-in.

### P3 — Time model

**P3-01 · Epoch timestamps and migration** — `src/lib/markdown.ts`, new `src/lib/migrate.ts`
Change: `createdAt`/`updatedAt` in ms; frontmatter writes ISO 8601; relative strings read once.
Acceptance: a note stored as "2d ago" at T reads 32 days at T+30 d; running the migration twice equals once; every relative format the old parser accepted is covered by a fixture.
Test: `markdown.test.ts` + `migrate.test.ts`.

**P3-02 · One time module** — `src/lib/time.ts`
Change: one formatter, one parser; three parsers deleted.
Acceptance: 12 formats, "now", future dates clamp to 0, day boundaries stable across DST.
Test: `time.test.ts`.

**P3-03 · Fingerprint includes time** — `src/lib/search.ts`
Change: fingerprint = `hash(raw + updatedAt + type + links)`.
Acceptance: touching one note reindexes exactly that note; unchanged notes keep identical chunk objects.
Test: `search.test.ts` — "incremental reindex touches one note".

### P4 — Durability at scale

**P4-01 · `store.ts` repository and export** — new `src/lib/store.ts`
Change: typed, versioned repository for all seven keys with `{ok}` results, `persist()`, JSON export/import.
Acceptance: quota error surfaces; export → import restores notes, threads, review and memory overrides; unknown keys are ignored, not dropped.
Test: `store.test.ts`.

**P4-02 · Stable ids across renames** — `src/lib/vault.ts`, `src/lib/migrate.ts`
Change: on import, a disappeared path plus an appeared path with identical content hash remaps review, thread and memory references (`remapIds`) instead of orphaning them.
Acceptance: rename a file → its review card and thread survive, raw text untouched, one state record.
Test: `vault.test.ts` — "rename keeps note state".

**P4-03 · 2 000-note stress** — `src/components/LibraryView.tsx`, `src/components/graph/*`, `src/lib/indexCache.ts`
Change: virtualised library list, graph node cap by degree with "show all", reindex budget.
Acceptance: 2 000 notes load < 2 s; no long task > 50 ms while scrolling the library; graph interaction ≥ 30 fps; index build < 400 ms.
Test: `search.perf.test.ts` + browser run on a 2 000-note fixture.

**Status: done except the browser leg.** Measured at 2 000 synthetic notes (this machine, Node 24): index build 321–376 ms over two builds, query p95 17 ms, graph model 7 ms. The library renders 150 rows and grows by 150 (`library.render.test.tsx`). The uncapped scene laid out 2 000 nodes in 3.8 s, so the renderers now take `capGraphModel` (top 400 by degree, selection and path always kept) with a "Drawing 400 of 2 000 notes · Show all" pill; layout ticks are budgeted by node count, so the capped scene builds in ~370 ms (2D) and ~410 ms (3D). Not done: the browser leg on a 2 000-note fixture — the app fetches `public/brain.json` at a fixed path and the browser check cannot seed notes, so the numbers above come from the perf test only.

### P5 — UI debt

**P5-01 · Library grid matches its header** — `src/components/LibraryView.tsx`
Acceptance: server-rendered markup has four header cells and four row cells at desktop, two and two at mobile; browser check at 390/1280 with no overlap.
Test: `src/lib/__tests__/library.render.test.tsx` via `react-dom/server` (no new dependency).

**P5-02 · CSS layers** — `src/styles.css`
Change: wrap component classes in `@layer components` so utilities win.
Acceptance: `.field.md\:w-64` computes to 256 px in the browser; existing field visuals unchanged at 390.
Test: browser check.

**P5-03 · Route-level lazy + ErrorBoundary** — `src/App.tsx`, `src/main.tsx`
Change: `lazy` for graph, memory, wiki, librarian; a boundary with a reset action.
Acceptance: initial JS ≤ 200 kB gzip; a throwing child renders the fallback with a working Reset.
Test: `app.render.test.tsx` + browser check.

**P5-04 · Remove the artificial 550 ms floor** — `src/lib/brain.ts:172`
Change: paint the skeleton from the first frame and drop the floor; keep a 200–300 ms minimum only when the fetch resolves almost immediately, so the skeleton does not flash. The imported-vault path already skips `loadBrain` (`src/App.tsx:93-104`) and keeps that behaviour.
Acceptance: seeded load paints the skeleton immediately and content at `max(fetch, 300 ms)`, never later; an imported vault renders with no floor and no skeleton flash.
Test: `brain.test.ts` with fake timers + browser timing on both paths.

**P5-05 · Name consistency** — `package.json`, `index.html`, `README.md`
Change: `cortex-signal-desk`, title and UI aligned; storage keys keep their prefix for compatibility.
Acceptance: build output name matches; the only `signal-desk` strings left are storage keys.
Test: `npm run build` + grep assertion in `store.test.ts`.

**P5-06 · Graph 2D/3D parity** — `src/components/graph/*`, `src/lib/graph.ts`
Change: both renderers consume one `buildSceneModel`; parity test over 5 filter/query states.
Acceptance: identical node and edge id sets and depth sets in 2D and 3D; a deliberately diverged mock fails.
Test: `graph.test.ts`.

**P5-07 · Mobile graph labels** — `src/components/graph/GraphCanvas2D.tsx`
Change: label ellipsis with a measured max width; no label narrower than its chip.
Acceptance: at 390 px, 0 labels overlap and 0 are clipped outside their chip (measured, not eyeballed).
Test: browser check with a DOM measurement.

## 6. Traceability

| Finding | Item |
|---|---|
| A1, A2, A18 | P0-01, P0-02, P0-03, P0-04, P0-07, P0-08 |
| A3 | P0-04 |
| A4 | P3-01, P3-02, P3-03 |
| A5, A6 | P2-01, P2-02, P2-03 |
| A7 | P1-01 |
| A8 | P2-04 |
| A9 | P1-03 |
| A10 | P1-04 |
| A11 | P1-02 |
| A12 | P1-06 |
| A13 | P5-02 |
| A14 | P5-01 |
| A15 | P5-03 |
| A16 | P5-04 |
| A17 | P5-05 |
| A19 | P4-02 |
| A20 | P5-06, P5-07 |
| Quota/IO swallowed | P0-06, P4-01 |
| No eval gate | P0-00, P2-05 |
| Scale untested | P2-04, P4-03 |

Every finding in §1 maps to at least one item; every item maps back to a finding or a frozen decision. Nothing in the audit is left without a line item.

## 7. Order and checkpoints

| Checkpoint | Items | Proof required |
|---|---|---|
| C1 Integrity | P0-00 … P0-05 | gate green; folder round-trip on disk with a real fixture directory; sibling bytes unchanged |
| C2 Honesty | P0-06 … P0-08, P1 | gate green; gateway security tests; fabricated citation rejected; drift/due test |
| C3 Retrieval | P2 | `npm run eval` at the gates; shuffle check fails; 2 000-note perf numbers |
| C4 Time & durability | P3, P4 | migration idempotence; rename survival; export/import round trip; stress run |
| C5 UI | P5 | gate green; browser checks at 390 and 1280 for each UI item; bundle budget |

After C5: one full manual pass in Chrome with a real folder (import, edit, conflict, restore), then the release write-up.

## 8. Risks and triggers

| Risk | Trigger | Response |
|---|---|---|
| Patcher cannot prove byte fidelity | property test finds a loss case | stop; the case becomes a fixture; no fallback to `serialiseNote` |
| Tokenizer raises nDCG but not recall | recall@5 stays < 0.78 after P2-01 | P2-05 measures per-query loss; gate stays red and the item stays open |
| Gateway token breaks local UX | browser calls fail without a token | token is opt-in via env; default protection is Origin allow-list only |
| Lazy routes break deep links | a route 404s after refresh | route table test for all 8 routes + browser refresh check |
| 2 000-note fixture hides phone cost | p95 passes on desktop only | perf run on the 4× CPU throttle profile |
| Dexie need appears | quota failure at real corpus | `store.ts` interface already isolates it; Dexie becomes a drop-in, still deferred until measured |

## 9. Non-goals

A search cluster, multi-user accounts, native packaging, cloud sync, AI-written note bodies by default, replacing d3 or the current design system. A server-side database is only the memory graph of §11/§12 — it never backs the desk's search. Under the fusion plan: no port of the desk UI to Next.js (the Vite build is served unchanged at `/desk/*`), no subdomain split, no rename of an SSE event type, and no change to the hashed embedding provider.

## 10. Assumptions

- Single user, local-first, Chromium folder access with the download fallback retained.
- Ollama is optional; every retrieval and librarian feature works with it off.
- No new runtime dependencies in P0–P3. P2-06 uses the existing gateway.
- The v1 UI direction (dark editorial desk, teal accent, Inter + mono data) is kept; P5 fixes defects, not the art direction.

## 11. Orchestrator block (agent loop · sandbox · entity resolution)

CORTEX phase 2: a real agent run behind `POST /orchestrator`, streamed to the deck over `GET /telemetry`. Stage names come from the deck (Planning → Reviewing → Executing Sandbox → Deployed); the task lands in `Blocked` or `Failed` with the reason when work cannot happen.

| Item | Files | Status |
|---|---|---|
| Sandbox lifecycle | `server/sandbox.mjs` | done |
| One telemetry queue | `server/memoryQueue.mjs` | done |
| Entity resolution | `server/entityResolution.mjs` | done |
| Agent wiring | `server/agent.mjs`, `server/librarian.mjs` | done |
| Deck feed rows | `public/CORTEX-ULTRON.html` | done |
| Tests | `server/__tests__/{sandbox,entity,agent,telemetry,memory}.test.mjs` | done |

`createSandboxEngine` is the only path to E2B: `start` (template + 5 min lifetime), `write` (`MAX_CODE_CHARS` 100 000), `execute` (30 s per command), `browse` (`assertSafeUrl`: http/https only, loopback and private hosts refused), `kill`. Each emits `SANDBOX_START`, `SANDBOX_EXEC_START`/`SANDBOX_EXEC_END`, `TASK_WRITTEN_TO_SANDBOX`, `SANDBOX_BROWSE`, `SANDBOX_KILL`. The SDK is loaded lazily and a missing key or SDK throws a named error instead of a fake success.

`memoryQueue.mjs` is now the single queue: `emitTelemetryEvent`/`drainTelemetryEvents` with `publishTelemetryFrame`/`drainTelemetryFrames` kept as aliases so the older imports still resolve. `/telemetry` drains it after each probe.

`createEntityResolver` bounds the work: pairs closer than `DUPLICATE_DISTANCE` 0.15, at most `MAX_JUDGED_PAIRS` 5 per run, one YES/NO judge call per pair, and a merge that moves edges onto the survivor and deletes the duplicate in one transaction; every merge emits `ENTITY_MERGED`.

`runAgent` order: graph recall (context into the plan prompt) → model plan → review → sandbox execute → exit-code gate → write-back to memory → entity resolution. With no `E2B_API_KEY` the task is `Blocked` with that reason, never `Deployed`.

The API: `POST /orchestrator` answers 202 `{taskId, response}` only after the origin check (403), content-type (415), rate ceiling (429) and query bounds (400); `GET /orchestrator/:taskId` reads the run back as 200 `{task}` or 404, so a client that got a 202 can find out how it ended. Ceilings are 12/min and 40/h, overridable with `LIBRARIAN_LIMIT_PER_MINUTE` / `LIBRARIAN_LIMIT_PER_HOUR`. A rejected body is not counted against the ceiling.

Proof: `node --test server/__tests__/*.test.mjs` covers the sandbox contract with an injected fake SDK (the real path needs a key), the entity merges, and the blocked/failed agent paths; `server/__tests__/orchestrator.test.mjs` drives the real HTTP route against a spawned gateway — 403, 415, 400, 202, read-back, 404 and 429. The deck check at 390/768/1440 opens the drawer, finds the mission control deck, and closes on Escape with 0 overlaps. The Postgres memory paths need `DATABASE_URL` and are not exercised without it.

## 12. Memory graph ops, approvals and temporal playback

CORTEX phase 3: the memory graph becomes editable from the desk, a risky sandbox command waits for a human, and the graph can be replayed over time.

| Item | Files | Status |
|---|---|---|
| Approval queue | `server/approvalQueue.mjs` | done |
| Sandbox dangerous-command gate | `server/sandbox.mjs` | done |
| Approval routes | `server/librarian.mjs` (`POST /approval/respond`, `GET /approval/pending`) | done |
| Approval overlay | `src/components/ApprovalDialog.tsx`, `src/lib/telemetryBus.ts` | done |
| Graph ops server | `server/graphMemory.mjs` (`deleteNode`/`mergeNodes`/`expandNode`/`linkNodes`), `MemoryEdge.createdAt` | done |
| Graph routes | `GET /graph`, `POST /graph/node/:id/{delete,merge,expand,link}` | done |
| Graph view | `src/components/memory/KnowledgeGraphView.tsx`, mounted on the workspace Graph tab (rail and the in-page tab strip) | done |
| Temporal playback | playback toolbar + slider in `KnowledgeGraphView`, pure filter in `src/lib/memoryGraph.ts` | done |
| Tests | `server/__tests__/approval.test.mjs`, `server/__tests__/graphAdmin.test.mjs`, `src/lib/__tests__/memoryGraph.test.ts` | done |

Approvals: a sandbox command matching the dangerous list parks on `createApprovalQueue` (60 s timeout, at most 5 pending, 4 000-char code cap) and emits `APPROVAL_REQUESTED`; the overlay answers `POST /approval/respond {id, approved}` and the sandbox resumes or refuses. `GET /approval/pending` lets a reconnecting client resync. Unknown ids answer 404.

Graph ops contract: the four POST routes take the origin check (403), `content-type: application/json` (415), a JSON body (400), and answer `delete` 200 `{id, edgesRemoved}`, `merge` 200 `{keptId, droppedId}`, `expand` 200 `{node, neighbours, edges}`, `link` 201 with the created edge `{id, sourceId, targetId, relation, weight, createdAt}`. An unknown node is 404; a relation is normalised to `UPPER_SNAKE` and a blank one is 400. Linking the same pair twice upserts the same edge id, so a retried write is idempotent. `GET /graph?limit=` is capped at 2 000 nodes and answers 503 when `DATABASE_URL` is unset. The client renders that 503 as a configuration hint rather than an error, and re-reads the edge list after a merge instead of guessing it.

Playback: `range`/`filterGraphByTime`/`playbackRange`/`toMillis`/`visibleLabels` in `src/lib/memoryGraph.ts` are pure; the view advances a cursor with a 120 ms interval scaled by 1×/4×/16× speed, pauses at the end, and `Back to live` drops the cursor. Nodes carry `createdAt`, so a replay hides memories that did not exist at that instant. Right-click or tap a node for Expand / Merge with… / Link to… / Delete. `visibleLabels` drops a caption whose box would sit on one already placed (the node behind an open menu always keeps its label), so a dense cluster never prints two labels on top of each other.

Proof: `node --test server/__tests__/{approval,graphAdmin}.test.mjs` (6 graph tests, approval suite) and `npx vitest run src/lib/__tests__/memoryGraph.test.ts` (17) pass. The routes were also driven against a real local Postgres 15 cluster: `GET /graph` returned the seeded rows with `createdAt`, `expand` 200, `link` 201 (a repeat link upserts the same id), `delete` 200 with the row gone, `merge` 200 with the dropped row and its self-edge removed, unknown node 404, `text/plain` 415, missing `Origin` 403. `npx prisma generate` must run after a schema change: the checked-in client predated `MemoryEdge.createdAt` and `/graph` answered 500 until it was regenerated. The local cluster has no pgvector, so `recallMemory`/`writeBackToMemory` (the `<=>` paths) stay unexercised; they need `DATABASE_URL` pointing at a database with the `vector` extension.

Open finding: at 1440 the browser check reports 13 overlapping text boxes in the Files panel (`UtilityDock.tsx`, which has no diff against `main`) — the folder/file rows `VIDEO — script outline`, `youtube`, `YouTube channel`, `decisions`, the three `Decision — …` notes and `inbox`. The graph view itself reports 0 overlaps, 0 clipped text and 0 low-contrast text at 390/768/1440, and 0 on phone and tablet for the panel.

## 13. Fusion roadmap (F0–F5)

Added at F0-00. F1–F5 are not started; their scope is fixed here and detailed in each phase's own plan item. Invariants I1–I4 from §3 apply to every phase.

| Phase | Scope | Acceptance gate | State |
|---|---|---|---|
| F0 · Baseline | Contract amendment (§3, §9, this section), `docs/fusion/BASELINE.md`, `docs/fusion/baseline/*.png`, `.github/workflows/gate.yml` | `npm run gate` exits 0 and BASELINE.md quotes that same run; CI runs green on the PR; a scratch commit that breaks one assertion turns CI red and reverting turns it green, both runs linked | this branch |
| F1 · Shell and mount | One Next.js app hosting the Vite build at `/desk/*` and proxying `/librarian/*` and `/telemetry` to `127.0.0.1:4319` | The desk loads at `/desk/*` at 390/768/1440 with zero new console errors; no root-absolute app URL remains (`baseUrl()` on every one); the deck stays same-origin (I2); `npm run gate` exits 0 | not started |
| F2 · Shared core | `packages/core` holding the `server/*.mjs` modules the gateway and the orchestrator both need | The gateway suites pass unchanged from the core location; no module exists twice; `npm run gate` exits 0 | not started |
| F3 · Orchestrator process | The orchestrator as its own process over the shared core | `POST /orchestrator` 202 and `GET /orchestrator/:taskId` read-back hold across processes; event type names unchanged (I3); `npm run gate` exits 0 | not started |
| F4 · Wire the surfaces | Deck drawer, telemetry stream and approvals served through the shell | Two open tabs stop consuming each other's events (cursor test) and the stream reconnects cleanly; the origin allow-list still answers 403 to a foreign origin; `npm run gate` exits 0 | not started |
| F5 · Cutover | The shell becomes the only entry point | `/desk/*` is the only desk mount and requests to `/` reach it; eval thresholds met (nDCG@5 ≥ 0.90, recall@5 ≥ 0.78, recall@10 ≥ 0.90); `npm run gate` exits 0 | not started |

## Appendix — v1 shipped record

Phases 1–3 (desk/triage/graph/search, recall/threads/review, markdown vault import and write-back) are implemented and were verified at the time: typecheck, build, unit tests and browser runs at 1440/1024/390, plus fixture-level markdown round-trips. The real OS folder picker was never driven end-to-end in a browser check; that one manual pass is listed as a v1 limit below.

Where v1's acceptance text conflicts with this plan, this plan wins: the v1 write-back canonicalises through `serialiseNote`, which is exactly the loss P0 replaces.

Known v1 limits, restated so they are not mistaken for regressions: the OS folder picker and the file chooser cannot be driven headlessly, so the import → write-back loop needs one manual Chrome pass; the graph's 2D and 3D views have diverged (P5-06); and the current tests pass a retriever that misses a quarter of judged notes at 5 (P2-05).

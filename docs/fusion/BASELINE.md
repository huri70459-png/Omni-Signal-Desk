# Fusion F0 — baseline record

Captured 2026-12-07 on `feat/fusion-f0-baseline`, branched from `main` at `f7d98e9`.
Everything below was measured on that tree; the gate block in §2 is a verbatim excerpt of
one run of `npm run gate`.

Why this file exists: F1–F5 change how the app is hosted. Without a recorded baseline, a
regression in the event contract, the storage keys or the gateway surface looks like a
feature of the new shell. This record is the comparison point, and it is refreshed only by
deliberate plan change.

## 1. Environment

| Thing | Value |
|---|---|
| Node | `v24.23.0` |
| npm | `11.21.3` |
| Postgres | `PostgreSQL 15.20 (Debian 15.20-0+deb12u1) on x86_64-pc-linux-gnu` at `127.0.0.1:5432`, database `app`, no password on local connections |
| `DATABASE_URL` | set for shell commands; the gateway process in this run was started **without** it, so `/graph` takes its disabled path (§3.3) |
| `app` schema | empty — `psql -d app -tAc "\dt"` answers `Did not find any relations.` |
| `E2B_API_KEY` | unset, so the sandbox refuses and agent tasks land `Blocked` (asserted by `server/__tests__/agent.test.mjs`) |

Reproduce this record:

```bash
npm ci
npm run gate                  # tsc, vitest, node --test, vite build, eval
node server/librarian.mjs     # gateway on 127.0.0.1:4319
npm run dev                   # desk on http://127.0.0.1:3000/desk/
```

`vite.config.ts` carries `base: "/desk/"` from F0 on, so the desk is served at `/desk/`
and `/` answers `302` to it. Every app-owned URL goes through `baseUrl()`
(`src/lib/base.ts`).

## 2. Gate run

Command: `npm run gate`
= `tsc -b --pretty false && vitest run --reporter=dot && node --test server/__tests__/*.test.mjs && vite build && npm run eval`

```
 Test Files  26 passed (26)
      Tests  248 passed (248)

ℹ tests 95
ℹ pass 95
ℹ fail 0

✓ built in 3.51s

judged queries: 60
nDCG@5     0.9558  (gate 0.90)
recall@5   0.9333  (gate 0.78)
recall@10  0.9444  (gate 0.90)
```

Exit status `0`.

Those counts are as recorded on the F0 branch (base `f7d98e9`). Once PR #3 (F0-R1) and
PR #5 (F1) landed on `main`, the same command reports **255 vitest tests / 103 server
tests**, `vite build` green and the same three eval values; that superset is the floor
in §7.

### 2.1 CI (`gate.yml`, F0-03)

`.github/workflows/gate.yml` runs on push to `main`, on every pull request and on
`workflow_dispatch`. Node 24 with the npm cache, `npm ci`, `prisma generate` against the
schema found by `find` (the job stops if there is none), then `npm run gate` under
`pipefail`; the gate log and build stats are uploaded as `gate-output` for 14 days and a
newer run cancels the one it supersedes. No secrets are injected, so the DB, Ollama and
sandbox tests take the skip paths they already take here.

**The workflow does not execute on this account yet.** Both triggers create a run, and
both runs end before the first step:

```
run 47834161777  pull_request      completed failure   0 steps, runner_id 0
run 47834265443  workflow_dispatch completed failure   0 steps, runner_id 0
check-run annotation: "The job was not started because your account is locked due to a
billing issue."
```

That is an account-level lock; it is lifted in GitHub billing settings, not in this
repository. Until then CI proves nothing either way.

**What was proved instead, locally.** A copy of `HEAD` in a scratch directory (outside the
repository, `node_modules` symlinked, nothing committed) with one failing assertion
appended to `src/lib/__tests__/graph.test.ts`:

```
FAIL  src/lib/__tests__/graph.test.ts > deliberately failing assertion
AssertionError: expected 1 to be 2 // Object.is equality
      Tests  1 failed | 248 passed (249)
exit status 1        (server tests, build and eval never ran — the chain stops)
```

The same copy with that line removed:

```
      Tests  248 passed (248)
✓ built in 3.68s
nDCG@5     0.9558  (gate 0.90)
exit status 0
```

So the gate does fail on a broken assertion and pass when it is restored; what remains
unproven is that GitHub runs it, which is the billing lock above.

## 3. Inventories

### 3.1 Telemetry event contract

One SSE stream, `GET /telemetry`, framed by `sseFrame` in `server/librarian.mjs` and fed by
the queue in `server/memoryQueue.mjs`. Eighteen `type` names are emitted today:

| Event type | Emitted by |
|---|---|
| `SYSTEM_PERFORMANCE` | `server/telemetry.mjs` |
| `AGENT_TASK_UPDATE` | `server/librarian.mjs` (task list on each tick) |
| `TELEMETRY_ERROR` | `server/librarian.mjs` (probe failure) |
| `TELEMETRY_EVENT` | `server/memoryQueue.mjs` (fallback wrapper for a non-object event) |
| `APPROVAL_REQUESTED`, `APPROVAL_REJECTED` | `server/approvalQueue.mjs` |
| `ENTITY_MERGED` | `server/entityResolution.mjs` |
| `GRAPH_MEMORY_RECALL`, `GRAPH_MEMORY_WRITEBACK`, `GRAPH_NODE_DELETED`, `GRAPH_NODES_MERGED`, `GRAPH_EDGE_CREATED` | `server/graphMemory.mjs` |
| `SANDBOX_START`, `TASK_WRITTEN_TO_SANDBOX`, `SANDBOX_EXEC_START`, `SANDBOX_EXEC_END`, `SANDBOX_BROWSE`, `SANDBOX_KILL` | `server/sandbox.mjs` |

The deck (`public/CORTEX-ULTRON.html`) acts on exactly two of them: `SYSTEM_PERFORMANCE`
(:2433) and `AGENT_TASK_UPDATE` (:2453), both only when the message passes `fromParent`.
These names are frozen by PLAN §3 invariant I3.

Each queued event carries a monotonic `seq` that survives the 50-event cap, so a cursor
(`createTelemetryCursor`, `eventsSince`) can read from where it left off instead of
consuming the head.

### 3.2 Storage key inventory

All keys live in one place, `STORE_KEYS` (`src/lib/store.ts:7`), and must never change —
existing installs read them.

| Key constant | String |
|---|---|
| `notes` | `signal-desk.v1` |
| `vault` | `signal-desk.vault.v1` |
| `threads` | `signal-desk.threads.v1` |
| `review` | `signal-desk.review.v1` |
| `memory` | `signal-desk.memory.v1` |
| `ledger` | `signal-desk.ledger.v1` |
| `searchLog` | `signal-desk.search.log.v1` |

The vault record (`StoredVault`, `src/lib/vault.ts:8`) is
`{ mode, name, notes, baseline, mtimes, importedAt }`. `mode` is `"fs"` (folder handle,
session-only) or `"download"` (per-file save). These keys are why invariant I1 forbids a
different origin: `localStorage` is per origin.

### 3.3 Gateway route surface

`server/librarian.mjs`, bound to `127.0.0.1:4319`. Status codes below were probed with curl
during this capture unless marked as test-asserted.

| Method | Path | Guard | Statuses |
|---|---|---|---|
| GET | `/health` | none | `200` |
| GET | `/traces` | `x-librarian-token` or `?token=` and `LIBRARIAN_TRACE_TOKEN` | `401` without the token (probed), `200` |
| GET | `/telemetry` | `Origin`, when the header is present, against the allow-list | `403` foreign origin, `200` SSE |
| POST | `/approval/respond` | origin allow-list, JSON content type, body fields `id` + `approved` | `403`, `415`, `400`, `404`, `200` |
| GET | `/approval/pending` | none | `200` |
| GET | `/graph` | none | `503` when no Prisma client, `200`, `500` |
| POST | `/graph/node/:id/:op` | origin allow-list, JSON content type | `403`, `415`, `400`, `404`, `200`, `503` |
| GET | `/orchestrator/:taskId` | none | `200`, `404` |
| POST | `/orchestrator` | origin allow-list, JSON content type, rate limit | `403`, `415`, `400`, `429`, `202` |
| POST | `/propose` | origin allow-list, JSON content type, rate limit | `403`, `415`, `400`, `429`, `503`, `200` |
| POST | `/embed` | origin allow-list, JSON content type | `403`, `415`, `400`, `503`, `200` |

Live probes on this baseline:

```
GET /health            {"ok":true,"gateway":true,"provider":"none","model":null,"detail":"No Ollama and no OPENAI_API_KEY.","limits":{"perMinute":12,"perHour":40,"maxInputChars":24000},"traceFile":"/vercel/sandbox/repo/.librarian/traces.jsonl"}
GET /graph?limit=3     {"error":"Graph memory is disabled: no DATABASE_URL."}
GET /approval/pending  {"approvals":[]}
GET /traces            {"error":"Traces require LIBRARIAN_TRACE_TOKEN."}
```

Note the `/traces` answer: `401` with a JSON body, not `403`. `401` is the status the code
returns (`server/librarian.mjs:504`).

The desk proxies these through Vite (`server.proxy`) for both the root keys `/librarian`,
`/telemetry` and the `/desk/librarian`, `/desk/telemetry` keys the prefixed app URLs use.

## 4. Data baseline

| Thing | Value |
|---|---|
| Seed file | `public/brain.json` |
| sha256 | `6bb9c5f9cf0c744890a06a09eb1871dd9f41524c4a2bf2134d1d5397f9c30318` |
| Notes | 31 |
| Types | client 7, concept 7, content 5, decision 4, file 2, product 2, router 1, skill 3 |
| Retrieval | nDCG@5 0.9558, recall@5 0.9333, recall@10 0.9444 over 60 judged queries |

An edited copy of `public/brain.json` moves every screenshot and every eval number; treat
the hash above as part of the baseline.

The seed is exported verbatim to `docs/fusion/baseline/vault.json` (top-level `vault` and
`notes`, byte-identical to `public/brain.json`, sha256
`6bb9c5f9cf0c744890a06a09eb1871dd9f41524c4a2bf2134d1d5397f9c30318`), so F1 can diff the
data it serves against this baseline without re-reading the seed from the running app.

## 5. Visual baseline

Nine surfaces, three widths: `desk`, `graph`, `memory`, `inbox`, `library`, `recall`,
`librarian`, `wiki`, `deck`. Files land in `docs/fusion/baseline/<surface>-<width>.png`.

Capture is a manual step, deliberately: no Playwright or Puppeteer is installed, and F0
does not add one. The procedure is the built-in browser tool at each width, one screenshot
per view, saved into `docs/fusion/baseline/`:

1. Start the app: `npm run dev`, then open `http://127.0.0.1:3000/desk/`.
2. For each width — 390, 768, 1440 — open each view by hash route (`#/desk`, `#/graph`,
   `#/memory`, `#/inbox`, `#/library`, `#/recall`, `#/librarian`, `#/wiki`) plus
   `/desk/CORTEX-ULTRON.html` for the deck.
3. Save each screenshot as `docs/fusion/baseline/<surface>-<width>.png`.
4. Re-run after any change that touches layout, and diff against these files.

### 5.1 Capture results

Nine surfaces (`#/desk` and `#/inbox` render the same desk, `App.tsx:505`), three widths,
27 files. All 27 open as images at the width in their name, with 27 distinct sha256 and a
full tonal range (none blank). No page errors and no console errors on any surface. The
only failed request is the aborted goals fetch described in §6.

| Surface | 390 | 768 | 1440 | Recorded findings |
|---|---|---|---|---|
| `desk` | `desk-390.png` | `desk-768.png` | `desk-1440.png` | 36 text items under 12 px at 390 |
| `inbox` | `inbox-390.png` | `inbox-768.png` | `inbox-1440.png` | same desk with triage revealed; 36 text items under 12 px at 390 |
| `library` | `library-390.png` | `library-768.png` | `library-1440.png` | 71 text items under 12 px at 390 |
| `recall` | `recall-390.png` | `recall-768.png` | `recall-1440.png` | 7 text items under 12 px at 390 |
| `memory` | `memory-390.png` | `memory-768.png` | `memory-1440.png` | 134 text items under 12 px at 390; at 1440 an axe moderate: a scrollable region is not keyboard-focusable |
| `graph` | `graph-390.png` | `graph-768.png` | `graph-1440.png` | 27 text items under 12 px at 390; at 1440 **blocking**: one node label is covered by an element, and axe serious: interactive controls are nested |
| `librarian` | `librarian-390.png` | `librarian-768.png` | `librarian-1440.png` | 148 text items under 12 px at 390 (the densest surface) |
| `wiki` | `wiki-390.png` | `wiki-768.png` | `wiki-1440.png` | 58 text items under 12 px at 390 |
| `deck` | `deck-390.png` | `deck-768.png` | `deck-1440.png` | clipped text at every width (`REVENUE`, `$1,074,000`, `Jan 25` at 1440); 637 text items under 12 px at 390; 25 serious axe findings at 1440 (4 buttons without text, 20 form elements without labels, 1 select without a name) and 10 moderate |

None of this was introduced by F0: the desk moved from `/` to `/desk/` with the same
markup. Recorded so F1 can diff against it and so a later phase fixes them on purpose.

PLAN §12 records 13 overlapping text boxes in the Memory Files panel (`UtilityDock.tsx`)
at 1440. Re-measured this run, `#/memory` at 1440 reports 0 overlaps, 0 clipped text and
0 low-contrast text, but the Files panel is a tab of the right dock and starts closed; the
`]` shortcut did not open it in a fresh headless profile, so the dock-open case is carried
from PLAN §12 and was not re-measured here.


## 6. Known gaps at baseline

- The browser log shows one aborted request, `/desk/vault/goals.md` (`net::ERR_ABORTED`).
  The file is present and answers `200` to curl; `App.tsx:183` aborts the fetch in the
  effect cleanup, so the first of the two StrictMode mounts is cancelled. Benign, and
  recorded so F1 does not chase it as a missing artifact.
- `/graph` is `503` whenever the gateway starts without `DATABASE_URL`, and the `app`
  database has no relations yet, so a gateway **with** `DATABASE_URL` would answer `500`
  until `prisma/memory.sql` is applied.
- `/traces` needs `LIBRARIAN_TRACE_TOKEN`; without it the deck's trace panel is empty.
- The deck clips labels at every width (`REVENUE`, `$1,074,000`, `Jan 25` at 1440) and
  carries 25 serious accessibility findings; the graph view has one covered control and a
  nested-interactive finding at 1440. Recorded in §5.1, not fixed — F0 changes hosting, not
  markup.
- No CI exists yet: `.github/` is absent. F0-03 adds the workflow (PLAN §13).

## 7. What later phases must not regress

- **I1** one origin: the desk, the deck and the API stay on the same host, so
  `STORE_KEYS` values keep resolving.
- **I2** the deck iframe stays same-origin and `fromParent` stays the only accepted sender.
- **I3** the 18 event names in §3.1 and their `seq` cursor behaviour stay as they are.
- **I4** `hashedProvider` stays the default embedding provider; a swap is an eval decision.
- The gate block in §2 stays the pass bar: `255` vitest tests, `103` server tests,
  `vite build` green, and the three eval thresholds met.

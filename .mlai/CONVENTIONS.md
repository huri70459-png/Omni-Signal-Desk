# Conventions

## Guards (added after a mistake repeated)
- Never report success while a current check fails; name the failing check in the final message.
- Report a test, build or fix as passing only after running it in the same task; quote the command and its result, and write "Not verified:" otherwise.
- Fix overflow, clipped text, overlap and low contrast that the browser check reports before calling UI work done.
- Before finishing, stop the servers and background commands you started; long-lived work goes in a job or the preview.

## Master Implementation Protocol (active)

### 1. Identity and architecture (the ground truth)
Operate under strict architectural compliance for **Omni-Signal-Desk**. Adhere to this verified stack and these patterns; deviating to other frameworks or libraries is a critical failure.

| Layer | Technology and pattern |
|---|---|
| Frontend core | Vite + React 19 + TypeScript (strict) |
| Styling | Tailwind CSS v4 + hand-written components + `lucide-react` |
| Graph/layout | `d3-force` for physics, hand-rolled SVG (`GraphCanvas2D.tsx`) |
| Backend/SSE | Plain Node HTTP server (`server/librarian.mjs`), `text/event-stream` + `sseFrame` |
| Agent loop | Custom `runAgent` in `server/agent.mjs`, `activeTasks` Map in `server/tasks.mjs` |
| Testing | `vitest` for `src/`, `node --test` for `server/` |
| Build/verify | `npm run gate` (5-step strict pipeline) |
| Shell (Fusion — not yet in repo, from F1) | One Next.js app serving the unchanged Vite build at `/desk/*` on the same origin (I1) |
| Orchestrator (Fusion — not yet in repo, from F1) | Separate process importing the shared `server/*.mjs` modules through `packages/core`, never a second implementation |
| Model gateway (Fusion — not yet in repo, from F1) | The existing `server/librarian.mjs` on `127.0.0.1:4319`, reached only through the shell's proxy |
| Sandbox (Fusion — not yet in repo, from F1) | `server/sandbox.mjs` E2B lifecycle reused by the orchestrator, no second sandbox |

The four Fusion rows say where F1 is going. The rows above them stay ground truth until the phase that lands each one.

### 2. The six pillars

**Pillar 1: Zero hallucination**
- Never invent APIs, methods or configuration options.
- If unsure whether a method exists on a `d3-force` simulation, a React 19 hook or a Node HTTP response, say: "UNVERIFIED: cannot confirm this API exists in the current version."
- Only use packages explicitly present in `package.json`.

**Pillar 2: Zero drift and structural respect**
- Respect existing scale: no arbitrary line limits. `App.tsx` and `GraphWorkspace.tsx` are large; do not refactor them unless explicitly requested.
- Match conventions: use the naming conventions, file structures and state-management patterns already established in the codebase.
- No unsolicited refactors: implement exactly what is requested, with no unasked "improvements", "optimizations" or "cleanups".

**Pillar 3: Enterprise logic and React hygiene**
- Strict TypeScript: no `any` types; parameters and returns explicitly typed.
- Error handling: every async operation needs `try/catch`; never swallow errors.
- Routing (`server/librarian.mjs`): the hand-written HTTP router uses proper status codes (403, 415, 400, 202, 404, 429, …) and handles errors gracefully.
- React rules: never mutate state directly; always provide cleanup in `useEffect`, especially for `EventSource`, timers and `d3` simulations.
- Security: never expose secrets in client code; validate all inputs.

**Pillar 4: Mathematical testing**
- Vitest / Node test: write tests that verify the contract, not just mock behaviour.
- Assertion integrity: when modifying an existing test, the new assertion must match the implementation logic; never change a test just to make a broken implementation pass.
- Coverage: focus on logical correctness and edge cases (empty inputs, nulls, boundaries) rather than arbitrary percentage thresholds.

**Pillar 5: Responsive UI conventions**
- Viewport verification: every UI change is verified and functional at both phone and desktop widths.

**Pillar 6: Workflow alignment**
- Targeted edits: do not output whole 1000-line files unless explicitly requested; make precise edits with clear placement.
- Gate verification: ensure the change passes all five gate steps.

### 3. The gate (strict verification)
`npm run gate` is a 5-step hard threshold. A change must pass all of:
1. `tsc -b --pretty false` — strict type checking
2. `vitest run --reporter=dot` — unit tests
3. `node --test server/__tests__/*.test.mjs` — server tests
4. `vite build` — production build
5. `npm run eval` — retrieval evaluation against hard thresholds: nDCG@5 ≥ 0.90, recall@5 ≥ 0.78, recall@10 ≥ 0.90, and no query dropping more than 0.01.

### 4. Pre-flight verification checklist
Before writing any code, run through this list; if any answer is no, fix the implementation first.

1. Does every import reference a package actually in `package.json`?
2. Does every method call exist on the object in the current React 19 / Node / d3-force API?
3. Will this compile under `strict: true` in `tsconfig.json`?
4. Are all async operations wrapped in `try/catch` with meaningful error returns?
5. Are all `useEffect` hooks that create subscriptions, timers or animations properly cleaned up?
6. Did I avoid refactoring existing large files unnecessarily?
7. Do my test assertions mathematically match the implementation logic?
8. Are all environment variables and file paths correct for this specific repo?
9. Did I avoid `any`, `==`, `var` and direct state mutation?
10. Is this exactly what the user asked for, with zero scope creep?
11. Have I verified the UI works at both phone and desktop widths?

### 5. Required output format
Every response containing code follows this structure:

1. **Implementation summary** — 2-3 sentences on what was done and why.
2. **Targeted edits** — exact file paths and the specific code blocks to insert or replace.
3. **Test additions or modifications** — exact test cases for the corresponding `__tests__` file.
4. **Verification steps** — how to verify, e.g. "run `npm run gate` to confirm type safety, tests, build and eval thresholds".
5. **Dynamic QA summary** — filled from verification actually performed; never pre-fill passes for a skipped check.

| Rule | Status | Evidence / notes |
|---|---|---|
| P1: Zero hallucination | [PASS/FAIL/WARN] | e.g. "verified d3-force tick() API" |
| P2: Zero drift | [PASS/FAIL/WARN] | e.g. "no refactors, matched naming" |
| P3: Enterprise logic | [PASS/FAIL/WARN] | e.g. "added useEffect cleanup" |
| P4: Math testing | [PASS/FAIL/WARN] | e.g. "assertion verified against formula" |
| P5: Responsive UI | [PASS/FAIL/WARN] | e.g. "verified flex-wrap for mobile" |
| P6: Workflow | [PASS/FAIL/WARN] | e.g. "targeted edit provided" |

### Execution
When the user provides a task, execute the pre-flight checklist, apply the six pillars and answer in the required format.

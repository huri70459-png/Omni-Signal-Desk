# SonarCloud triage — Omni-Signal-Desk

Read from the SonarCloud API on 2026-12-07. Project key
`huri70459-png_Omni-Signal-Desk`.

## The analysis of record

Revision `f7d98e9ee82bbe60db1a5329096d9bc307cfc9d2`, analysed
2026-12-07T08:27:55Z. Quality gate: **ERROR**.

| Condition | Actual | Threshold | Status |
|---|---|---|---|
| New reliability rating | 5 | 1 | ERROR |
| New security rating | 4 | 1 | ERROR |
| New maintainability rating | 1 | 1 | OK |
| New duplicated lines density on new code | 52.0% | 3% | ERROR |
| New security hotspots reviewed | 100.0% | 100% | OK |

The three failed conditions are the two ratings and the duplication density.
The ratings are driven by the new-code issue counts below, not by the overall
debt, so nothing here is a surprise from the removal of the stale Dashboard
copies.

## Pre-deletion figures

New code (since the leak period), unresolved:

| Type | Count |
|---|---|
| BUG | 59 |
| VULNERABILITY | 2 |
| CODE_SMELL | 909 |

Whole project: 69 bugs, 2 vulnerabilities, 1,103 code smells, 35,104 ncloc,
10,822 duplicated lines (28.8% of all lines).

Duplication by path:

| Path | Duplicated lines |
|---|---|
| `public/CORTEX-ULTRON.html` | 2,327 (93.1% of the file) |
| `Dashboard/CORTEX-ULTRON.html` | 2,372 (100%) |
| `Dashboard/preview/index.html` | 2,372 (100%) |
| `Dashboard/repo/public/assets/aistudio/Dashboard_qwen_3463e073.html` | 2,372 (100%) |
| `Dashboard/uploads/Dashboard qwen.html` | 1,226 (93.2%) |
| `server/__tests__` (three files at 23 lines each) | 69 |

The four Dashboard paths accounted for 8,342 duplicated lines, 77% of the
project total.

Two named findings for later work:

- `css:S9424` — `public/CORTEX-ULTRON.html:273`, "Unknown value `5` for
  property `r`". Not a value error: `r` is an SVG geometry property and a
  unitless `5` is a valid length, so mark it "won't fix" in SonarCloud.
  Measured in Chrome: `CSS.supports("r", "5")` is true, the rect computes
  `r: 5px`, and the hover transition from `3px` to `5px` runs. Firefox and
  Safari were not verified. The same rule fires on the deleted copies at
  line 262.
- `javascript:S2871` — `server/librarian.mjs:376`, "Provide a compare
  function to avoid sorting elements alphabetically". A default `Array.sort`
  on strings; worth a numeric/locale compare when that call site is next
  touched.

Only the second is for the follow-up tasks (P2), not for F0-R1: this branch
changes no behaviour in `server/librarian.mjs`.

## Why deleting the copies lowers duplication

The three large Dashboard copies were byte-identical (one blob,
`2c731d2a`), and Sonar charges each *file* its duplicated lines, so removing
them takes their share out of the project total. The PR analysis measures
what is left: **0.5% duplicated lines, 153 lines**, which is the analysis of
record with the removed copies and the deck's cloned lines accounted for:
10,822 − 8,342 − 2,327 = 153.

That is 153 lines left in the whole project, not a deck-sized block. With
duplication at 0.5%, two follow-ups keep it from climbing again:

1. **Stop the deck from counting as new code.** The new-code period is set to
   `sonar.leak.period = previous_version` (SonarCloud settings, inherited from
   the instance). No analysis has ever carried a project version ("not
   provided" in the analysis history), so `previous_version` resolves to the
   previous analysis and every analysis re-charges the whole deck as "new".
   Analysing with a `sonar.projectVersion` — a release version or the commit
   SHA — and then moving the leak period to `version` would make new-code
   metrics measure the actual change since the last release.
2. **Deduplicate the deck's blocks as it grows.** Emitting the deck's
   repeated card/tab/panel templates from one JS builder instead of
   copy-pasted markup keeps a future edit from re-introducing the clone group
   this branch removed.

Neither is a safe change inside F0-R1, which is tests and cleanup only.

## Reconciliation with the planning notes

The notes quoted 10,768 duplicated lines out of 20,691 new lines (52.04%) and
"61 BUG/VULNERABILITY". The API today reports 10,822 duplicated lines overall
and a new-code duplication density of 52.0%; 59 + 2 = 61 new-code bugs and
vulnerabilities, and 909 new-code smells, match the notes exactly. The line
counts drifted by 54 lines between the notes being written and this run; the
counts above are the measured values.

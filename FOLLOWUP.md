# FOLLOWUP

Things I noticed while fixing the three v0.4 bugs but **did not touch**
because the brief was strict: surgical fixes, no scope creep. Each entry
is a candidate for a future PR.

## Classification

### `exploration` as a real type, separate from `research`

The v0.4 brief proposed adding `exploration` as a new `ObservationType`
distinct from `research`, with `research` reserved for WebFetch /
WebSearch / intentional doc reading.

I did **not** add it because the dashboard HTML, CLI display strings,
pattern-detector focus labels, and any FTS / search consumers all
expect the existing closed enum. Adding `exploration` is a touch in
cascade across files the brief explicitly forbade (dashboard, hooks).
For 0.4 I routed exploration-shaped events into `research` with
importance 2, which already removes them from "top observations" and
context injection.

**For 0.5:** add the type properly, update the dashboard color/legend,
update `deduceWorkFocus` in `src/ai/compressor.ts`, and run
`autoctxd reclassify --all` to re-tag existing rows.

### PowerShell still has a smaller heuristic surface than Bash

I extended the Bash branch of `inferFromToolAndFiles` to also cover
PowerShell for the explicit cases the brief named (list / check /
find / git status). But PowerShell-specific commands (`Get-ChildItem`,
`Select-String`, `Invoke-WebRequest`, `Test-Path`, …) still fall
through and end up as `other`. A future pass should add Verb-Noun
heuristics — `Get-*` and `Test-*` are exploration, `Set-*` and `New-*`
are config or new_feature.

### The classifier scores by keyword count × baseImportance

`src/ai/classifier.ts:91-100` picks the type with the highest
`matches.length * baseImportance`. That biases toward types with
common keywords. A summary that says "add new auth migration test"
matches `new_feature`, `test`, `bug_fix` boost (via `auth` file path),
and `config`. The first one whose `matches.length × baseImportance`
wins, but this is fragile. A future pass could move to a small weighted
multi-label classifier or at least normalize by `keywords.source.length`.

Out of scope for 0.4: the brief said don't refactor what isn't broken.

## Decision extractor

### Real "switched from X to Y" decisions never carry the package install

When the user runs `bun add iron-session` after deciding to migrate
from JWT, the extractor emits **two** decisions:

1. "Added bun dep: iron-session"
2. "Migrated auth from JWT to iron-session" (if the summary later
   matches the pattern)

These should arguably be merged or cross-linked. The decision-chains
feature (`src/ai/decision-chains.ts`) already detects sequences across
sessions, but doesn't link a dep-add to its corresponding
chose/switched/migrated narrative.

### `decision_text` is the raw observation summary

For "Added bun dep: drizzle-orm", the `decision_text` is just
`"Ran: bun add drizzle-orm"`. That's not very useful in the dashboard —
the title carries all the signal, the body is redundant. A future
pass could pull surrounding context from the same session (the
observation right after the install, if it edits a file that imports
the package, becomes the "what we used it for").

## DB / schema

### `decisions.alternatives` and `rationale` are free-text

There's no schema for "what was rejected" — it's a single string. For
chains across sessions ("postgres → sqlite → libsql") the dashboard
has to text-match. A normalized `decision_alternatives(decision_id,
alternative)` table would make the chain detector simpler and faster.

### `idx_decisions_project_title` uses `COALESCE(project_path, '')`

SQLite supports expression indexes, but if the brief's installer ever
ships a build with an older SQLite that doesn't, the migration will
silently fail (it's in a try/catch). Worth confirming the minimum
SQLite version supported by `bun:sqlite` and either pinning it in
`engines` or adding a doctor check.

### No vacuum after `cleanup-decisions`

The CLI deletes rows but doesn't `VACUUM`. On a heavily-polluted DB
that's hundreds of dead rows. Low priority but cheap to add.

## Context injection

### Context hit rate 11% / 3.3k tokens saved is real, not just a metric bug

I didn't touch this in 0.4 (the brief said don't), but it's the
visible weak number in the dashboard. Likely causes:

- The injected context is "decisions + recent + hotspots" all
  concatenated, regardless of relevance to the current task. A
  session about CSS will still get the auth-migration decision pinned.
- "Hit" is counted when an injected file appears in a subsequent
  Edit/Read. If the user is doing genuinely new work, none of the
  injected files match — but the injection wasn't wrong, just stale.

For 0.5: per-injection relevance scoring (cosine vs the first
user message) plus a "files mentioned in recent observations but
NOT injected" miss counter would give a more honest metric.

## Tests

### Integration test for `extractDecisionsFromObservations` against the DB

`tests/decision-extractor.test.ts` now has two DB-touching tests
(the dedup ones). They share the same test DB via `tests/setup.ts`
and don't clean their inserts. With more tests like this, isolation
will start to matter — either each test should `BEGIN; ... ROLLBACK`
or the setup should use a fresh DB per file.

## Out of repo

### v0.3 README references badge for "Tests"; v0.4 swapped to CI badge

The CI badge (`https://github.com/autoctxd/autoctxd/actions/workflows/ci.yml/badge.svg`)
will be broken until the first push to GitHub. After the first
successful CI run on `main`, it will turn green automatically. No
action needed unless the first push fails CI — then look at the CI run.

### `bun run typecheck` fails — pre-existing config drift

`tsconfig.json` declares `"types": ["bun-types"]` but `bun-types` is in
neither `package.json` nor `bun.lock`, so `bunx tsc --noEmit` errors
out with `TS2688: Cannot find type definition file for 'bun-types'`.
This is not caused by the v0.4 changes — it was already broken on the
v0.3 tip. `bun test` (the actual success criterion of v0.4) passes:
95/95.

**The bug brief forbids changing dependencies**, so I did not add
`@types/bun` (the modern replacement for the deprecated `bun-types`).
Two options for v0.4.1:

1. `bun add -d @types/bun` and change `"types": ["bun-types"]` →
   `"types": ["bun"]` in `tsconfig.json`. One-line dep add. Restores
   typecheck.
2. Drop the `"types"` line entirely from `tsconfig.json`. `bunx tsc`
   will rely on the global env types; some `Bun.*` globals will lose
   their typings but compilation will succeed.

The CI workflow at `.github/workflows/ci.yml` runs `bun run typecheck`
unconditionally — it will go red on first push until this is resolved.
If you want the first push to be green, remove the `Typecheck` step
from CI temporarily.

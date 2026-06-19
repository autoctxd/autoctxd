# Changelog

All notable changes to this project will be documented in this file.

The format is based on [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and this project adheres to [Semantic Versioning](https://semver.org/spec/v2.0.0.html).

## [0.4.4] - 2026-06-19

### Fixed
- Decision extractor no longer captures `npm install <word>` patterns embedded in descriptive sentences. The regex now requires the package-manager keyword to appear at the **start of a command segment** (after a tool prefix like `Bash:`/`Ran:`/`PowerShell:`, after a shell separator like `&&`/`||`/`;`/`|`, or after a string delimiter for JSON-wrapped tool payloads). Sentences like `"Esperar y verificar que el npm install termine bien"`, `"Check npm install state and log tail"`, or `"Check if npm install completed"` no longer create phantom decisions.
- Real invocations still detected: `npm install @supabase/supabase-js` (bare), `Bash: bun add zod` (tool-prefixed), `cd web && npm install lodash` (chained), `PowerShell: {"command":"npm install ..."}` (JSON-wrapped).
- Meta-tool payloads (`Monitor:`, `ToolSearch:`, `TaskStop:`, `TaskOutput:`, `TodoWrite`) are now skipped at the top of the dependency detector instead of being filtered downstream, eliminating an entire class of false positives.

### Docs
- **INTEGRATIONS.md (Claude Code):** corrected the long-standing instruction that told users to add `mcpServers` to `~/.claude/settings.json` — Claude Code never reads MCP servers from `settings.json`. The doc now recommends `claude mcp add-json` as the primary path and documents the two valid file locations (`~/.claude.json` for personal scope, `.mcp.json` at project root for shared/team scope) for users who prefer editing JSON directly.

### Internal
- Temporarily removed legacy demo GIF from README pending re-recording with current branding (claude-ctx → autoctxd).
- Expanded `PACKAGE_REJECT_LIST` with words observed leaking from Spanish/English descriptive sentences (`termine`, `termina`, `state`, `log`, `background`, `completed`, plus common stopwords `and`/`or`/`the`/`que`/`el`/`la`/`los`/`las`). Belt-and-suspenders backup to the new segment-based detection.
- Added 8 regression tests in `tests/decision-extractor.test.ts` covering the 5 real-world trap phrases pulled from the author's DB plus 3 positive cases (bare, chained, JSON-wrapped).

## [0.4.3] - 2026-05-19

### Fixed
- Session context banner now shows `AUTOCTXD: SESSION CONTEXT` instead of the legacy `CLAUDE-CTX: SESSION CONTEXT` placeholder. Cosmetic but visible to every user on every session start.

### Internal
- `install-hooks.ts` and `uninstall-hooks.ts` now match both `autoctxd` and `claude-ctx` patterns when cleaning `settings.json`, to help users migrating from pre-rename installations.

## [0.4.2] - 2026-05-16

### Fixed
- `npm install -g autoctxd` now shows a helpful message when Bun is missing from PATH, instead of crashing with a cryptic error. The new Node.js wrapper in `bin/autoctxd.cjs` detects Bun availability and provides clear, platform-specific installation instructions for the user.

## [0.4.1] - 2026-05-16

### Added
- `.npmignore` so the npm tarball ships only the runtime files (excludes `tests/`, dev scripts, models, docs assets, internal notes, build artifacts).
- `repository`, `homepage`, `bugs`, and `preferGlobal` fields in `package.json` for npm discoverability.

### Fixed
- Typecheck cleanup in `src/db/vector/search.ts` (consistent `_distance` access via `as any`).
- `tsconfig.json` types switched from the unmaintained `bun-types` package to the official `bun` types.

## [0.4.0] - 2026-05-15

Quality pass before the first public release. Same surface area, three pre-existing bugs in the classifier and decision extractor fixed.

### Fixed
- Decision extractor no longer captures `npm install` / `bun add` / `pip install` mentions in Monitor commands, task descriptions, and log streams as architectural decisions. The dependency detector now validates the captured token against a reject list (`output`, `progress`, `tsx`, `tests`, `dev`, `prod`, …) and rejects numeric-only tokens, very short bare words, and anything without alphabetic characters.
- Classifier filters internal harness tools (`Monitor`, `ToolSearch`, `TaskStop`, `TaskOutput`, `TodoWrite`) and Bash/PowerShell summaries that carry their payloads. These are still persisted but at importance 1, so they fall out of "top observations" and never get injected as recovered context.
- Bash/PowerShell exploration commands (`List …`, `Check …`, `Find …`, `git status`, `git log`, `git diff`, `git blame`, …) are now classified as `research` with low importance instead of dropping to `other`. PowerShell gets the same Bash heuristics it lacked before.
- Decisions no longer duplicate across sessions. A unique index on `(project_path, title)` plus `INSERT OR IGNORE` makes re-extraction idempotent.
- The decision extractor's "tool-prefixed noise" guard was extended to catch `Bash:` / `PowerShell:` / `Edit:` / `Edited ` / `Monitor:` / `ToolSearch:` / `TodoWrite` / `TaskStop:` / `TaskOutput:` summaries that previously slipped through when the classifier promoted them to type=decision via a stray keyword.

### Added
- `autoctxd cleanup-decisions [--dry-run]` — deletes generic-word noise (`Added npm dep: output`, …) and tool-prefixed leftovers from the pre-0.4 extractor, and collapses any cross-session duplicates that predate the unique index. Idempotent; safe to re-run.
- Schema migration: cross-session duplicate decisions in legacy DBs are collapsed to the earliest row on open, then the unique index is enforced going forward.

### Improved
- On the author's real DB, this collapsed the architectural-decisions feed from 142 noisy rows to 4 actual decisions.

## [0.3.0] - 2026-05-15

First public release.

### Added
- **MCP server** with 7 tools (`recall_decisions`, `recall_unfinished`, `search_memory`, `get_project_history`, `check_intent`, `record_feedback`, `record_decision`) for active memory recall in Claude Code, Cursor, Windsurf, Cline, and Claude Desktop.
- **Active Guard** — `check_intent` flags actions that contradict past decisions before they happen.
- **Feedback loop** — `record_feedback` lets the system learn which memories are useful, irrelevant, or wrong per user.
- **Pluggable embeddings** — TF-IDF (default, zero-install), MiniLM-L6-v2 via `@xenova/transformers` (opt-in), and Ollama for any local embedding model. Switch with `autoctxd embeddings switch`; cache is partitioned per provider.
- **Local web dashboard** at `http://localhost:4589` — metric cards, activity timeline, decision feed, decision chains, pattern panel, hybrid search.
- **Decision chains** — automatically detects sequences like `mysql → postgres → sqlite` across sessions.
- **Token-savings metrics** — accumulated estimate of tokens injected vs. tokens that would otherwise be re-explained.
- **One-command installer** for macOS, Linux (`install.sh`) and Windows (`install.ps1`) — bootstraps Bun if missing, clones the repo, installs deps, initializes the DB, registers the hooks in `settings.json` (non-destructive merge).
- **Health-check doctor** (`autoctxd doctor`) — validates runtime, deps, DB schema, LanceDB, hook registration, data directory, and accumulated metrics.
- **`.autoctxd-ignore`** — gitignore-style opt-out for sensitive projects (single `*` opts the whole project out).
- **Cross-session pattern detection** — tool preferences, work-type focus, file hotspots, TDD vs. fix-first, peak coding hours (after 3+ sessions per project).
- **Hybrid search** — semantic (vector) + full-text (FTS5) with project filter.
- **Re-classification** — `autoctxd reclassify` re-runs the classifier on old observations after improvements.
- **Export** — `autoctxd export ./my-app > context.md` for project memory as markdown.

### Stack
- Bun runtime
- SQLite + FTS5 for structured storage and full-text search
- LanceDB for vector storage (dim adapts to active provider)
- Keyword + tool/file heuristics for classification (no LLM calls)

### Privacy
- No telemetry. No cloud. No network calls during operation.
- Everything in `~/.claude/autoctxd/data/` — delete to wipe.
- See [SECURITY.md](SECURITY.md) for the full threat model.

### Testing
- 75 tests, isolated temp DB (never touches real memory).
- Cross-provider embeddings benchmark (`bun run benchmark:embeddings`).
- Tests cover classifier, compressor, decision extractor, decision chains, ignore matcher, embedding providers, and end-to-end integration.

[0.3.0]: https://github.com/autoctxd/autoctxd/releases/tag/v0.3.0

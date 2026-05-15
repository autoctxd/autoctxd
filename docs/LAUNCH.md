# Launch checklist

This file is for the author — it is not part of the public docs that matter. Delete it before or after you launch if you want.

## Before posting anywhere

- [ ] Public GitHub repo created at `github.com/autoctxd/autoctxd`
- [ ] First commit pushed to `main`
- [ ] CI green (Actions tab shows passing)
- [ ] Repo description set to: `Persistent, local, zero-API memory for Claude Code.`
- [ ] Repo topics set: `claude`, `claude-code`, `mcp`, `memory`, `local-first`, `sqlite`, `lancedb`, `ai-coding-assistant`, `bun`
- [ ] Repo "Releases" → cut `v0.3.0` from the `CHANGELOG.md` entry
- [ ] Read README on the GitHub web view — confirm screenshots load and badges aren't broken
- [ ] `bun install && bun run src/cli/index.ts doctor` on a fresh clone in a temp dir (sanity check the README install path)

## Posting plan (suggested order)

### 1. Show HN (best first beat)

**Title:**
```
Show HN: autoctxd – Local, zero-API memory for Claude Code
```

**Body:**
```
Hi HN — I built autoctxd because every Claude Code session starts from scratch. You re-explain your project, re-state decisions, re-describe what you were doing yesterday. Existing memory tools (Mem0, memori, etc.) all phone home to a cloud API and bill per call.

autoctxd is local-first by design:
- Captures every tool use automatically via Claude Code hooks (PreToolUse / PostToolUse / Stop)
- Injects ~600 tokens of context at session start
- Exposes 7 MCP tools so Claude/Cursor/Windsurf/Cline can actively query memory during reasoning
- Active Guard flags actions that contradict past decisions (e.g. you decided "use iron-session not jwt" three weeks ago, and now you're about to add a jwt dependency)
- TF-IDF default for retrieval (zero install), MiniLM and Ollama as opt-in upgrades with a real benchmark
- Local web dashboard at localhost:4589

Zero API calls. Nothing leaves your disk. SQLite + FTS5 for structured storage, LanceDB for vectors.

The interesting design choices, since this is HN:
- Heuristic classifier over a tiny LLM. 5500 LOC, 75 tests, runs in <1s on a postgres-sized observation table.
- Hooks-based capture means there's no SDK to integrate. You install once, and it works for every project.
- Embeddings are pluggable and cache is partitioned per provider, so switching providers re-embeds without losing your old data.
- `.autoctxd-ignore` file (gitignore-style) for sensitive projects.

One-command install (macOS/Linux/Windows). MIT.

Repo: https://github.com/autoctxd/autoctxd

Happy to talk about any of the design tradeoffs.
```

### 2. r/ClaudeAI

**Title:**
```
I built local, zero-API memory for Claude Code — captures decisions, flags contradictions, dashboard included [MIT]
```

Lead with the Active Guard GIF. Body: shorter version of the HN post, focus on "what it does for you in a real session." Don't talk architecture much, the audience is more user-facing.

### 3. r/LocalLLaMA

**Title:**
```
autoctxd: local-only memory layer for Claude Code (no API, no telemetry, MIT)
```

This audience cares about: local-first, no telemetry, pluggable embeddings (Ollama support specifically), threat model. Lead with the table from the README's "Why autoctxd" section.

### 4. Twitter / X

A short thread (4-5 tweets):
1. The problem (one screenshot of you re-explaining a project)
2. The solution (Active Guard GIF)
3. The dashboard screenshot
4. "Local. Zero API. MIT." — link to repo

## After posting

- [ ] Watch the GitHub issue tracker for the first 48h — first issues set the tone
- [ ] Reply to every HN comment within 6h if possible — engagement matters more than upvotes for HN ranking
- [ ] If you hit front page of HN: prepare a follow-up post about what people asked for. Don't ship hot fixes the same day unless they're trivial.

## What you'll probably get asked

| Question | Short answer |
|---|---|
| "Why not just CLAUDE.md?" | CLAUDE.md is static. autoctxd captures automatically and surfaces what's relevant per session. |
| "How does Active Guard avoid false positives?" | It surfaces, doesn't block. You decide. Threshold is tunable. |
| "Does it work without MCP?" | Yes — the passive hooks mode injects context at session start without MCP. |
| "Mem0 / memori comparison?" | They're cloud-first SDKs; this is local-first hooks. Different audience. Different cost. |
| "Can I use it with Aider / Cline / other?" | Cline yes (MCP). Aider not directly — would need a wrapper to call the MCP tools. |
| "What about Windows?" | First-class — installer.ps1 exists, tested on Windows 11. |
| "How big does the DB get?" | ~1 KB per observation. 3000 observations ≈ 3 MB. Negligible. |
| "Is the classifier any good?" | Heuristic, ~60% precision on the common types. `autoctxd reclassify` re-runs it after improvements. Roadmap item: LLM-assisted reclassification opt-in. |

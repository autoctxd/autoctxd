# Security & Privacy

`autoctxd` is designed around a single promise: **nothing leaves your machine.** This document explains exactly what that means in practice, what is and isn't persisted, and how to report a vulnerability.

## Privacy model

| Property | Status |
|---|---|
| Network calls during operation | None |
| Telemetry | None |
| Third-party API keys required | None |
| LLM calls (yours or ours) | None — embeddings and classification are local heuristics |
| Cloud sync | None |
| Data location | `~/.claude/autoctxd/data/` (or `$AUTOCTXD_DATA_DIR` if set) |

The only network activity in the project comes from the one-shot installer scripts (cloning the repo, installing Bun if missing). Once installed, the runtime is fully offline.

## What gets persisted

The hooks intercept Claude Code tool calls and store **summaries** — not raw content:

- **Edit / Write**: the file path plus the first ~80 characters of old/new snippets. The full file content is **not** stored.
- **Bash**: the command's `description` field if present, otherwise the first command, truncated to 200 characters. **Stdout and stderr are never stored.**
- **WebFetch / WebSearch / Agent**: prompt and URL/query, truncated to ~160 characters.
- **Read / Glob / Grep**: counted for metrics only — never stored as observations.

The `tool_response` field exists in the hook payload but is intentionally never read. See `src/hooks/post-tool-use.ts`.

Generated artifacts that live in `~/.claude/autoctxd/data/`:

- `autoctxd.db` — SQLite (sessions, observations, decisions, summaries, FTS index, feedback, MCP access log)
- `vectors/` — LanceDB vector index of session embeddings
- `error.log` / `debug.log` — diagnostic logs (only present after errors or when `AUTOCTXD_DEBUG=1`)

## Opting out for sensitive projects

Drop a `.autoctxd-ignore` file at a project's root. Patterns follow a `.gitignore`-style subset (no negation):

```
# anything matching these is dropped before being written to the DB
.env
.env.*
*.pem
*.key
secrets/
config/credentials.*
```

Use `*` (or `**`) on a line by itself to opt the entire project out.

The matcher lives in `src/util/ignore.ts` and runs inside the post-tool-use hook before any DB write.

## Wiping all memory

Everything is in one folder. Delete it:

```bash
rm -rf ~/.claude/autoctxd/data/
```

Or run `bun run src/cli/index.ts reset` for a structured reset that re-creates an empty database.

## Reporting a vulnerability

Please **do not** open a public GitHub issue for security problems.

Email **jatibeliel@gmail.com** with:

- A description of the issue and impact
- Steps to reproduce
- The commit hash you tested against

You can expect an initial response within 5 days. If the issue is confirmed, a fix will be prioritized over feature work and credited in the release notes (unless you prefer to remain anonymous).

## Threat model — what `autoctxd` does not protect against

Being clear about scope:

- **A compromised local machine.** If an attacker has read access to `~/.claude/autoctxd/data/`, they can read your observation history. Treat it like any other file in your home directory.
- **Malicious MCP clients.** The MCP server trusts its caller. Don't expose it over the network.
- **Hostile prompts in tool inputs.** The classifier is heuristic and won't sanitize adversarial content embedded in commit messages, file contents, or commands. Summaries are length-capped, but the design assumption is that you are the only user driving Claude Code on your machine.

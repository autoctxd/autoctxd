# Contributing to autoctxd

Thanks for the interest. This is a small, opinionated project — keep PRs focused and the scope tight.

## Dev setup

Requires [Bun](https://bun.sh) ≥ 1.1 and Git.

```bash
git clone https://github.com/autoctxd/autoctxd.git
cd autoctxd
bun install
bun run src/cli/index.ts init   # creates an isolated DB at ./data/autoctxd.db
bun test
```

The test suite uses an isolated temp DB — it never touches your real `~/.claude/autoctxd/data/`.

## Running the hooks against a real Claude Code session

1. Install hooks pointing at your dev clone:
   ```bash
   AUTOCTXD_REPO_DIR="$(pwd)" bun run scripts/install-hooks.ts
   ```
2. Set `AUTOCTXD_DEBUG=1` so every hook invocation appends to `data/debug.log`.
3. Start a Claude Code session in any project. `tail -f data/debug.log` while you work.
4. To uninstall: `bun run scripts/uninstall-hooks.ts`.

## Running the MCP server standalone

```bash
bun run src/mcp/server.ts
```

It speaks stdio MCP. Easiest way to poke it is to wire it into Claude Desktop / Cursor / Cline (see `docs/INTEGRATIONS.md`) and call the tools from there.

## Project layout

```
src/
  hooks/           pre-tool-use, post-tool-use, stop — the passive capture path
  mcp/server.ts    7 MCP tools — the active query path
  ai/              classifier, compressor, decision extractor, active-guard, patterns
  context/         builder + ranker + formatter for the injected context block
  db/sqlite/       schema, observations, sessions, decisions, summaries, feedback
  db/vector/       LanceDB client, embeddings (128-dim TF-IDF hashing), search
  cli/index.ts     all CLI commands
  util/            path normalization, debug logger, metrics, ignore matcher
scripts/           install / uninstall, demo seeders, observation cleanup
tests/             bun test — classifier, compressor, decisions, integration, ignore
docs/              INTEGRATIONS.md + assets
```

## What kind of PRs are welcome

- Bug fixes (with a regression test).
- Better classification / heuristics. Add a test case in `tests/classifier.test.ts` showing the before/after.
- New CLI commands that surface data already in the DB.
- Editor integrations beyond the five already documented.
- Performance improvements with a measurement, not a guess.

## What is out of scope (for now)

- Cloud sync, accounts, or any network call during operation. The "100% local, zero API" promise is the product.
- Swapping SQLite or LanceDB for something else.
- Heavyweight ML dependencies. The MiniLM upgrade on the roadmap is intentionally bounded to `transformers.js` running locally.

If you're not sure whether something is in scope, open an issue first and we'll talk before you write code.

## PR checklist

- [ ] `bun test` passes
- [ ] `bunx tsc --noEmit` is clean
- [ ] New behavior has a test
- [ ] Public API changes are reflected in the README
- [ ] Commits are scoped and have meaningful messages

## License

By contributing, you agree your contributions will be licensed under the MIT License (see `LICENSE`).

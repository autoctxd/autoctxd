---
name: Bug report
about: Something is broken or behaving unexpectedly
title: ""
labels: bug
---

## What happened

A clear description of the bug.

## What you expected

What should have happened instead.

## Reproduction

Smallest sequence of steps that triggers it. If a Claude Code session is involved, include the prompt/command that caused it.

```
1. ...
2. ...
3. ...
```

## Environment

- OS: (macOS / Linux / Windows + version)
- Bun version: `bun --version`
- autoctxd version / commit: `git -C ~/.claude/autoctxd rev-parse HEAD`
- Claude Code version (if relevant)
- MCP client (if relevant): Claude Code / Claude Desktop / Cursor / Windsurf / Cline

## Doctor output

```
$ bun run src/cli/index.ts doctor
(paste here)
```

## Logs

If `AUTOCTXD_DEBUG=1` was set, paste the relevant lines from `data/debug.log`. **Redact any file paths or commands you don't want public.**

```
(paste here)
```

# Editor integrations

autoctxd works in any MCP-compatible client. Same database, same memory, different frontends. Work in Cursor in the morning, Claude Code at night — your AI remembers either way.

All examples below assume the default install path `~/.claude/autoctxd`. If you installed elsewhere, substitute that path. On Windows, MCP configs need an absolute path — use `C:\\Users\\<YOUR_USERNAME>\\.claude\\autoctxd` (note the doubled backslashes inside JSON strings).

---

## Claude Code

Already configured by `install-hooks.ts`. Claude Code uses the hook lifecycle for passive injection. To also enable MCP mode (active queries), use `claude mcp add-json` — it writes to the right config file for you and avoids the most common setup mistake:

```bash
claude mcp add-json autoctxd '{"command":"bun","args":["run","~/.claude/autoctxd/src/mcp/server.ts"]}'
```

Restart Claude Code. Run `claude mcp list` and you should see `autoctxd · ✔ connected`. The 7 `autoctxd` tools are now available during reasoning.

### Or by hand, if you prefer editing JSON

Claude Code does **not** read MCP servers from `settings.json` — that's a frequent gotcha. The valid locations are:

| Scope                                   | File                                    |
| --------------------------------------- | --------------------------------------- |
| Personal, current machine only          | `~/.claude.json`                        |
| Shared with the team (committable)      | `.mcp.json` in the project root         |

Add the same block to either file:

```json
{
  "mcpServers": {
    "autoctxd": {
      "command": "bun",
      "args": ["run", "~/.claude/autoctxd/src/mcp/server.ts"]
    }
  }
}
```

If Claude Code already has other servers configured, merge the `mcpServers` object — don't overwrite. Restart Claude Code after editing.

---

## Claude Desktop

Edit `%APPDATA%\Claude\claude_desktop_config.json` (Windows) or `~/Library/Application Support/Claude/claude_desktop_config.json` (macOS):

```json
{
  "mcpServers": {
    "autoctxd": {
      "command": "bun",
      "args": ["run", "~/.claude/autoctxd/src/mcp/server.ts"]
    }
  }
}
```

Restart Claude Desktop. The tools appear in the 🔌 icon.

---

## Cursor

Edit `~/.cursor/mcp.json` (create if missing):

```json
{
  "mcpServers": {
    "autoctxd": {
      "command": "bun",
      "args": ["run", "~/.claude/autoctxd/src/mcp/server.ts"]
    }
  }
}
```

In Cursor settings, enable MCP servers (Settings → Features → Model Context Protocol). Cursor's agent can now call autoctxd tools.

---

## Windsurf

Windsurf supports MCP natively. Add to your Windsurf config (Cascade → MCP Servers):

```json
{
  "mcpServers": {
    "autoctxd": {
      "command": "bun",
      "args": ["run", "~/.claude/autoctxd/src/mcp/server.ts"]
    }
  }
}
```

---

## Cline (VS Code extension)

Cline supports MCP. In VS Code: Command Palette → "Cline: Open MCP Settings" → add:

```json
{
  "autoctxd": {
    "command": "bun",
    "args": ["run", "~/.claude/autoctxd/src/mcp/server.ts"]
  }
}
```

---

## Verification

After configuring, test it by asking your AI assistant:

> "What architectural decisions have I made in this project?"

If the assistant calls `recall_decisions` and returns real content, you're wired up. If nothing happens, run `autoctxd doctor` and check the client's MCP logs.

---

## The 7 MCP tools Claude can call

| Tool | When Claude uses it |
|---|---|
| `recall_decisions` | Before suggesting tech/patterns — checks if user already chose differently |
| `recall_unfinished` | At conversation start — surfaces blockers from past sessions |
| `search_memory` | When asked "have we done X before?" |
| `get_project_history` | To understand the arc of recent work |
| `check_intent` | **Active Guard** — before non-trivial actions, validates vs past decisions |
| `record_feedback` | Learns from user reactions ("that was helpful"/"that was noise") |
| `record_decision` | Persists explicit decisions mentioned in conversation |

Tool 5 (`check_intent`) is the revolutionary bit — Claude pro-actively asks "is this consistent with what we decided?" before doing something that might break past work.

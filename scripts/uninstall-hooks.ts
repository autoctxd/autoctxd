#!/usr/bin/env bun
// Removes only autoctxd hook entries from settings.json, leaves other hooks intact.

import { existsSync, readFileSync, writeFileSync, copyFileSync } from "fs";
import { join, resolve } from "path";

const CTX_ROOT = resolve(join(import.meta.dir, ".."));
const CLAUDE_DIR = resolve(join(CTX_ROOT, ".."));
const SETTINGS = join(CLAUDE_DIR, "settings.json");

function isClaudeCtxHookEntry(entry: any): boolean {
  // Match both the current name ("autoctxd") and the legacy name
  // ("claude-ctx") so uninstall removes entries from older installs too.
  const s = JSON.stringify(entry);
  return s.includes("autoctxd") || s.includes("claude-ctx");
}

async function main() {
  if (!existsSync(SETTINGS)) {
    console.log("  No settings.json found — nothing to uninstall.");
    return;
  }

  const backup = `${SETTINGS}.backup.${Date.now()}`;
  copyFileSync(SETTINGS, backup);
  console.log(`  Backed up → ${backup}`);

  let cfg: any;
  try {
    cfg = JSON.parse(readFileSync(SETTINGS, "utf8"));
  } catch (e) {
    console.error(`  Cannot parse settings.json: ${e}`);
    process.exit(1);
  }

  let removed = 0;
  for (const hookName of ["PreToolUse", "PostToolUse", "Stop"]) {
    const entries: any[] = cfg.hooks?.[hookName] || [];
    const kept = entries.filter(e => !isClaudeCtxHookEntry(e));
    removed += entries.length - kept.length;

    if (kept.length === 0) {
      delete cfg.hooks?.[hookName];
    } else {
      cfg.hooks[hookName] = kept;
    }
  }

  // Clean empty hooks object
  if (cfg.hooks && Object.keys(cfg.hooks).length === 0) {
    delete cfg.hooks;
  }

  writeFileSync(SETTINGS, JSON.stringify(cfg, null, 2) + "\n");
  console.log(`  Removed ${removed} autoctxd hook entries.`);
  console.log(`  Data directory preserved. To wipe memory: bun run src/cli/index.ts reset`);
  console.log(`  Restart Claude Code for changes to take effect.`);
}

main();

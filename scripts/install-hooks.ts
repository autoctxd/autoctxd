#!/usr/bin/env bun
// Merges autoctxd hooks into ~/.claude/settings.json, preserving any existing
// hooks the user has configured. Idempotent: running twice does the same thing.

import { existsSync, readFileSync, writeFileSync, copyFileSync } from "fs";
import { join, resolve } from "path";

const CTX_ROOT = resolve(join(import.meta.dir, ".."));
const CLAUDE_DIR = resolve(join(CTX_ROOT, ".."));
const SETTINGS = join(CLAUDE_DIR, "settings.json");

const HOOK_MAPPING: Record<string, string> = {
  PreToolUse: "src/hooks/pre-tool-use.ts",
  PostToolUse: "src/hooks/post-tool-use.ts",
  Stop: "src/hooks/stop.ts",
};

function isClaudeCtxHookEntry(entry: any): boolean {
  // Match both the current name ("autoctxd") and the legacy name
  // ("claude-ctx") so re-running this script cleans up entries left over
  // from the pre-rename install.
  const s = JSON.stringify(entry);
  return s.includes("autoctxd") || s.includes("claude-ctx");
}

function buildHookEntry(relativePath: string): any {
  const abs = join(CTX_ROOT, relativePath).replace(/\\/g, "/");
  return {
    matcher: "",
    hooks: [
      {
        type: "command",
        command: `bun run ${abs}`,
      },
    ],
  };
}

async function main() {
  let cfg: any = {};

  if (existsSync(SETTINGS)) {
    // Backup before modifying
    const backup = `${SETTINGS}.backup.${Date.now()}`;
    copyFileSync(SETTINGS, backup);
    console.log(`  Backed up existing settings.json → ${backup}`);

    try {
      cfg = JSON.parse(readFileSync(SETTINGS, "utf8"));
    } catch (e) {
      console.error(`  Cannot parse existing settings.json: ${e}`);
      console.error(`  Keeping current file as-is. Edit it manually or delete it to proceed.`);
      process.exit(1);
    }
  }

  cfg.hooks ||= {};

  let installed = 0;
  let skipped = 0;

  for (const [hookName, relPath] of Object.entries(HOOK_MAPPING)) {
    const current = cfg.hooks[hookName] || [];
    // Strip any pre-existing autoctxd entries — we'll add a fresh one
    const cleaned = current.filter((e: any) => !isClaudeCtxHookEntry(e));
    const skippedHere = current.length - cleaned.length;

    cleaned.push(buildHookEntry(relPath));
    cfg.hooks[hookName] = cleaned;

    installed++;
    skipped += skippedHere;
  }

  writeFileSync(SETTINGS, JSON.stringify(cfg, null, 2) + "\n");

  console.log(`\n  Installed ${installed} autoctxd hooks in ${SETTINGS}`);
  if (skipped > 0) {
    console.log(`  Replaced ${skipped} previous autoctxd hook entries.`);
  }
  console.log(`\n  Restart Claude Code for hooks to take effect.`);
}

main();

// Doctor: verifies install integrity, prints fixable diagnostics

import { existsSync, readFileSync, writeFileSync, unlinkSync } from "fs";
import { join, resolve } from "path";
import { getDb, closeDb } from "../db/sqlite/schema";
import { getGlobalMetrics } from "../util/metrics";

const CTX_ROOT = resolve(join(import.meta.dir, "..", ".."));
const CLAUDE_DIR = resolve(join(CTX_ROOT, ".."));
const SETTINGS = join(CLAUDE_DIR, "settings.json");

interface Check {
  name: string;
  status: "ok" | "warn" | "fail";
  detail: string;
  fix?: string;
}

export async function runDoctor(): Promise<number> {
  const checks: Check[] = [];

  // 1. Bun available
  try {
    const proc = Bun.spawnSync(["bun", "--version"], { stdout: "pipe" });
    if (proc.success) {
      checks.push({ name: "Bun runtime", status: "ok", detail: proc.stdout.toString().trim() });
    } else {
      checks.push({ name: "Bun runtime", status: "fail", detail: "bun command failed" });
    }
  } catch {
    checks.push({
      name: "Bun runtime",
      status: "fail",
      detail: "Bun not on PATH",
      fix: "Install Bun from https://bun.sh",
    });
  }

  // 2. node_modules present
  checks.push(
    existsSync(join(CTX_ROOT, "node_modules"))
      ? { name: "Dependencies", status: "ok", detail: "node_modules exists" }
      : { name: "Dependencies", status: "fail", detail: "node_modules missing", fix: "Run: bun install" }
  );

  // 3. SQLite DB accessible
  try {
    const db = getDb();
    const tables = db.prepare("SELECT COUNT(*) as c FROM sqlite_master WHERE type='table'").get() as any;
    checks.push({
      name: "SQLite database",
      status: "ok",
      detail: `${tables.c} tables initialized`,
    });
    closeDb();
  } catch (e) {
    checks.push({
      name: "SQLite database",
      status: "fail",
      detail: `Cannot open DB: ${e}`,
      fix: "Run: bun run src/cli/index.ts init",
    });
  }

  // 4. LanceDB module loadable
  try {
    await import("@lancedb/lancedb");
    checks.push({ name: "LanceDB module", status: "ok", detail: "loaded" });
  } catch (e) {
    checks.push({
      name: "LanceDB module",
      status: "warn",
      detail: `module load failed: ${String(e).slice(0, 80)}`,
      fix: "Vector search will be disabled. Re-run: bun install",
    });
  }

  // 5. Hooks registered in settings.json
  if (!existsSync(SETTINGS)) {
    checks.push({
      name: "Hooks registration",
      status: "fail",
      detail: `${SETTINGS} missing`,
      fix: "Create settings.json — run: bun run scripts/install-hooks.ts",
    });
  } else {
    try {
      const raw = readFileSync(SETTINGS, "utf8");
      const cfg = JSON.parse(raw);
      const hookNames = ["PreToolUse", "PostToolUse", "Stop"];
      const missing: string[] = [];
      for (const name of hookNames) {
        const hooks = cfg?.hooks?.[name] || [];
        const found = JSON.stringify(hooks).includes("autoctxd");
        if (!found) missing.push(name);
      }
      if (missing.length === 0) {
        checks.push({
          name: "Hooks registration",
          status: "ok",
          detail: "all 3 hooks registered",
        });
      } else {
        checks.push({
          name: "Hooks registration",
          status: "warn",
          detail: `missing: ${missing.join(", ")}`,
          fix: "Run: bun run scripts/install-hooks.ts",
        });
      }
    } catch (e) {
      checks.push({
        name: "Hooks registration",
        status: "warn",
        detail: `Cannot parse settings.json: ${e}`,
      });
    }
  }

  // 6. Data directory writable
  const dataDir = process.env.AUTOCTXD_DATA_DIR || join(CTX_ROOT, "data");
  try {
    const probe = join(dataDir, ".doctor-probe");
    writeFileSync(probe, "x");
    try { unlinkSync(probe); } catch {}
    checks.push({ name: "Data directory", status: "ok", detail: dataDir });
  } catch (e) {
    checks.push({
      name: "Data directory",
      status: "fail",
      detail: `${dataDir} not writable: ${e}`,
      fix: "Check directory permissions",
    });
  }

  // 7. Metrics summary (informational)
  try {
    const m = getGlobalMetrics();
    checks.push({
      name: "Accumulated metrics",
      status: "ok",
      detail: `${m.sessionsWithContext} sessions · ${m.totalInjected} tokens injected · ~${m.totalSaved} tokens saved`,
    });
    closeDb();
  } catch {}

  // Print
  console.log("\n╔══════════════════════════════════════╗");
  console.log("║       autoctxd doctor              ║");
  console.log("╚══════════════════════════════════════╝\n");

  let fails = 0;
  for (const c of checks) {
    const icon = c.status === "ok" ? "✓" : c.status === "warn" ? "!" : "✗";
    const pad = c.name.padEnd(22);
    console.log(`  [${icon}] ${pad} ${c.detail}`);
    if (c.fix) {
      console.log(`        → ${c.fix}`);
    }
    if (c.status === "fail") fails++;
  }

  console.log("");
  if (fails === 0) {
    console.log("  All checks passed. autoctxd is healthy.\n");
    return 0;
  } else {
    console.log(`  ${fails} check(s) failed. Run the suggested fixes above.\n`);
    return 1;
  }
}

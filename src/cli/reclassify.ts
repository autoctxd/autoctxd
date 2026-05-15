// Re-runs classifier on existing observations to clean up historical "other" entries.

import { getDb } from "../db/sqlite/schema";
import { classifyObservation } from "../ai/classifier";
import { compressSession } from "../ai/compressor";
import { insertSummary } from "../db/sqlite/summaries";
import { getObservationsBySession } from "../db/sqlite/observations";

interface StoredObs {
  id: number;
  tool_name: string | null;
  summary: string;
  file_paths: string | null;
  type: string;
  importance_score: number;
}

export function reclassifyAll(options: { onlyOther?: boolean; dryRun?: boolean } = {}): {
  scanned: number;
  updated: number;
  changes: Map<string, number>;
} {
  const { onlyOther = false, dryRun = false } = options;
  const db = getDb();

  const rows = (onlyOther
    ? db.prepare("SELECT id, tool_name, summary, file_paths, type, importance_score FROM observations WHERE type = 'other'").all()
    : db.prepare("SELECT id, tool_name, summary, file_paths, type, importance_score FROM observations").all()
  ) as StoredObs[];

  const update = db.prepare("UPDATE observations SET type = ?, importance_score = ? WHERE id = ?");
  const changes = new Map<string, number>();
  let updated = 0;

  for (const row of rows) {
    const filePaths = row.file_paths ? row.file_paths.split(",").map(s => s.trim()).filter(Boolean) : [];
    const result = classifyObservation(row.tool_name || "", row.summary, filePaths);

    if (result.type !== row.type || result.importance !== row.importance_score) {
      const key = `${row.type} → ${result.type}`;
      changes.set(key, (changes.get(key) || 0) + 1);

      if (!dryRun) {
        update.run(result.type, result.importance, row.id);
      }
      updated++;
    }
  }

  return { scanned: rows.length, updated, changes };
}

export interface RecompressResult {
  sessionsScanned: number;
  summariesRewritten: number;
}

export function recompressAll(options: { dryRun?: boolean; project?: string } = {}): RecompressResult {
  const { dryRun = false, project } = options;
  const db = getDb();

  // Pick sessions that already have a Level-1 summary — those are the rows that
  // show up in "RECENT SESSIONS" in the injected context block.
  const rows = (project
    ? db.prepare(`
        SELECT DISTINCT s.session_id, s.project_path
        FROM summaries s
        WHERE s.level = 1 AND s.session_id IS NOT NULL
          AND s.project_path LIKE ?
      `).all(`%${project}%`)
    : db.prepare(`
        SELECT DISTINCT session_id, project_path FROM summaries
        WHERE level = 1 AND session_id IS NOT NULL
      `).all()
  ) as Array<{ session_id: string; project_path: string | null }>;

  let rewritten = 0;
  for (const row of rows) {
    const observations = getObservationsBySession(row.session_id);
    if (observations.length === 0) continue;

    const summary = compressSession(observations, row.project_path || undefined);
    if (!dryRun) {
      // insertSummary upserts on (session_id, level=1) — see summaries.ts
      insertSummary({
        session_id: row.session_id,
        level: 1,
        text: summary.text,
        project_path: row.project_path || undefined,
      });
    }
    rewritten++;
  }

  return { sessionsScanned: rows.length, summariesRewritten: rewritten };
}

export function runReclassifyCli(args: string[]): void {
  const dryRun = args.includes("--dry-run");
  const recompress = args.includes("--recompress");
  const onlyOther = args.includes("--only-other") || !args.includes("--all");
  const projectIdx = args.indexOf("--project");
  const project = projectIdx >= 0 ? args[projectIdx + 1] : undefined;

  console.log(`\nReclassifying observations...`);
  console.log(`  Mode: ${onlyOther ? "only 'other' type" : "all observations"}${dryRun ? " (DRY RUN)" : ""}`);
  console.log("─".repeat(60));

  const { scanned, updated, changes } = reclassifyAll({ onlyOther, dryRun });

  console.log(`\n  Scanned: ${scanned}`);
  console.log(`  Updated: ${updated}${dryRun ? " (not applied)" : ""}`);

  if (changes.size > 0) {
    console.log(`\n  Type transitions:`);
    const sorted = [...changes.entries()].sort((a, b) => b[1] - a[1]);
    for (const [transition, count] of sorted) {
      console.log(`    ${transition}  (${count}x)`);
    }
  } else {
    console.log(`\n  No changes needed — classifier agrees with stored types.`);
  }

  if (recompress) {
    console.log(`\nRecompressing historical session summaries${project ? ` for project matching "${project}"` : ""}...`);
    console.log("─".repeat(60));
    const r = recompressAll({ dryRun, project });
    console.log(`  Sessions scanned:     ${r.sessionsScanned}`);
    console.log(`  Summaries rewritten:  ${r.summariesRewritten}${dryRun ? " (not applied)" : ""}`);
    if (r.summariesRewritten === 0 && r.sessionsScanned === 0) {
      console.log(`  Nothing to rewrite — no level-1 summaries found.`);
    }
  }
}

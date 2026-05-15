// Assembles the context block from multiple data sources

import { getDb } from "../db/sqlite/schema";
import { getRecentSessions } from "../db/sqlite/sessions";
import { getRecentSummaries } from "../db/sqlite/summaries";
import { getDecisionsByProject } from "../db/sqlite/decisions";
import { generateEmbedding } from "../db/vector/embeddings";
import { searchSimilar } from "../db/vector/client";
import { formatContextBlock } from "./formatter";
import { normalizePath } from "../util/path";

export async function buildContext(projectPath: string, gitBranch?: string): Promise<string> {
  const db = getDb();

  // Gather data from all sources
  const recentSessions = getRecentSessions(projectPath, 3);
  const recentSummaries = getRecentSummaries(projectPath, 1, 3);
  const decisions = getDecisionsByProject(projectPath);

  // Semantic search for similar past work
  let semanticSummaries: Array<{ session_id: string; text: string; level: number; project_path: string; created_at: string }> = [];
  try {
    const contextText = `project ${projectPath} ${gitBranch || ""} development session`;
    const embedding = await generateEmbedding(contextText);
    semanticSummaries = await searchSimilar(Array.from(embedding), 5, projectPath);
  } catch {
    // Semantic search unavailable
  }

  // Merge semantic results with recent summaries
  const allSummaries = [...recentSummaries];
  for (const sr of semanticSummaries) {
    if (!allSummaries.some(s => s.session_id === sr.session_id)) {
      allSummaries.push({
        session_id: sr.session_id,
        level: sr.level,
        text: sr.text,
        project_path: sr.project_path,
        created_at: sr.created_at,
      });
    }
  }

  // Hot files
  const hotFiles = getHotFiles(db, projectPath);

  // Patterns — pick the highest-frequency row per pattern_type so two rows
  // for the same kind of insight (e.g. "Heavily uses Bash") never both appear.
  const patterns = db.prepare(`
    SELECT p.pattern_type, p.description
    FROM patterns p
    JOIN (
      SELECT pattern_type, MAX(frequency) AS max_freq
      FROM patterns WHERE project_path = ?
      GROUP BY pattern_type
    ) m ON m.pattern_type = p.pattern_type AND m.max_freq = p.frequency
    WHERE p.project_path = ?
    ORDER BY p.frequency DESC, p.last_seen DESC
    LIMIT 5
  `).all(projectPath, projectPath) as Array<{ pattern_type: string; description: string }>;

  return formatContextBlock({
    projectPath,
    gitBranch,
    recentSessions,
    recentSummaries: allSummaries.slice(0, 5),
    decisions: decisions.slice(0, 5),
    hotFiles,
    patterns,
  });
}

function getHotFiles(db: any, projectPath: string): string[] {
  try {
    const rows = db.prepare(`
      SELECT file_paths FROM observations o
      JOIN sessions s ON o.session_id = s.session_id
      WHERE s.project_path = ? AND o.file_paths IS NOT NULL AND o.file_paths != ''
      ORDER BY o.timestamp DESC LIMIT 100
    `).all(projectPath) as Array<{ file_paths: string }>;

    const counts = new Map<string, number>();
    for (const row of rows) {
      for (const fp of row.file_paths.split(",")) {
        const norm = normalizePath(fp);
        if (norm) counts.set(norm, (counts.get(norm) || 0) + 1);
      }
    }

    return [...counts.entries()]
      .filter(([, count]) => count >= 3)
      .sort((a, b) => b[1] - a[1])
      .map(([f]) => f);
  } catch {
    return [];
  }
}

// Proactive suggestions: surface unfinished work and pending blockers from past sessions

import { getDb } from "../db/sqlite/schema";

export interface UnfinishedItem {
  summary: string;
  session_id: string;
  timestamp: string;
  age_days: number;
  file_paths?: string;
}

export function getUnfinishedItems(projectPath: string, limit = 3): UnfinishedItem[] {
  const db = getDb();

  try {
    // Look for blocked observations in the last 30 days for this project
    const rows = db.prepare(`
      SELECT o.summary, o.session_id, o.timestamp, o.file_paths
      FROM observations o
      JOIN sessions s ON o.session_id = s.session_id
      WHERE s.project_path = ?
        AND o.type = 'blocked'
        AND o.timestamp >= datetime('now', '-30 days')
      ORDER BY o.timestamp DESC
      LIMIT ?
    `).all(projectPath, limit * 2) as Array<{
      summary: string;
      session_id: string;
      timestamp: string;
      file_paths: string | null;
    }>;

    const items: UnfinishedItem[] = rows.map(r => ({
      summary: r.summary,
      session_id: r.session_id,
      timestamp: r.timestamp,
      age_days: ageDays(r.timestamp),
      file_paths: r.file_paths || undefined,
    }));

    // Filter: skip items from the currently active session
    const active = db.prepare(`
      SELECT session_id FROM sessions
      WHERE project_path = ? AND ended_at IS NULL
      ORDER BY started_at DESC LIMIT 1
    `).get(projectPath) as { session_id: string } | undefined;

    const filtered = active
      ? items.filter(i => i.session_id !== active.session_id)
      : items;

    // Dedup near-identical summaries
    const seen = new Set<string>();
    const deduped: UnfinishedItem[] = [];
    for (const item of filtered) {
      const key = item.summary.slice(0, 60).toLowerCase();
      if (!seen.has(key)) {
        seen.add(key);
        deduped.push(item);
      }
      if (deduped.length >= limit) break;
    }

    return deduped;
  } catch {
    return [];
  }
}

function ageDays(timestamp: string): number {
  try {
    const diff = Date.now() - new Date(timestamp).getTime();
    return Math.floor(diff / (1000 * 60 * 60 * 24));
  } catch {
    return 0;
  }
}

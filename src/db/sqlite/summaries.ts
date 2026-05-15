import { getDb } from "./schema";

export interface Summary {
  id?: number;
  session_id?: string;
  level: number;
  text: string;
  embedding_id?: string;
  project_path?: string;
  created_at?: string;
}

export function insertSummary(summary: Summary): void {
  const db = getDb();
  // For per-session summaries, replace any existing (session_id, level) row so a
  // Stop hook that fires more than once doesn't duplicate. SQLite doesn't
  // accept ON CONFLICT against the partial unique index used here, so we
  // do the delete + insert explicitly inside a transaction. Digests have a
  // null session_id and just append.
  if (summary.session_id) {
    const tx = db.transaction((s: Summary) => {
      db.prepare(`DELETE FROM summaries WHERE session_id = ? AND level = ?`).run(
        s.session_id!,
        s.level
      );
      db.prepare(`
        INSERT INTO summaries (session_id, level, text, embedding_id, project_path)
        VALUES (?, ?, ?, ?, ?)
      `).run(
        s.session_id!,
        s.level,
        s.text,
        s.embedding_id || null,
        s.project_path || null
      );
    });
    tx(summary);
    return;
  }
  db.prepare(`
    INSERT INTO summaries (session_id, level, text, embedding_id, project_path)
    VALUES (?, ?, ?, ?, ?)
  `).run(
    null,
    summary.level,
    summary.text,
    summary.embedding_id || null,
    summary.project_path || null
  );
}

export function getRecentSummaries(projectPath: string, level = 1, limit = 3): Summary[] {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM summaries
    WHERE project_path = ? AND level = ?
    ORDER BY created_at DESC
    LIMIT ?
  `).all(projectPath, level, limit) as Summary[];
}

export function getAllSummariesForDigest(projectPath: string, since: string): Summary[] {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM summaries
    WHERE project_path = ? AND level = 1 AND created_at >= ?
    ORDER BY created_at ASC
  `).all(projectPath, since) as Summary[];
}

import { getDb } from "./schema";

export interface Decision {
  id?: number;
  project_path?: string;
  title: string;
  decision_text: string;
  alternatives?: string;
  rationale?: string;
  files_affected?: string;
  embedding_id?: string;
  created_at?: string;
  last_referenced?: string;
}

export function insertDecision(decision: Decision): void {
  const db = getDb();
  // INSERT OR IGNORE pairs with the unique index on (project_path, title)
  // declared in schema.ts: re-extracting the same decision across sessions
  // becomes a no-op instead of duplicating the row.
  db.prepare(`
    INSERT OR IGNORE INTO decisions (project_path, title, decision_text, alternatives, rationale, files_affected, embedding_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    decision.project_path || null,
    decision.title,
    decision.decision_text,
    decision.alternatives || null,
    decision.rationale || null,
    decision.files_affected || null,
    decision.embedding_id || null
  );
}

export function getDecisionsByProject(projectPath: string): Decision[] {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM decisions WHERE project_path = ? ORDER BY created_at DESC
  `).all(projectPath) as Decision[];
}

export function searchDecisions(query: string, limit = 5): Decision[] {
  const db = getDb();
  return db.prepare(`
    SELECT d.* FROM decisions d
    JOIN decisions_fts fts ON d.id = fts.rowid
    WHERE decisions_fts MATCH ?
    ORDER BY rank
    LIMIT ?
  `).all(query, limit) as Decision[];
}

export function touchDecision(id: number) {
  const db = getDb();
  db.prepare(`UPDATE decisions SET last_referenced = datetime('now') WHERE id = ?`).run(id);
}

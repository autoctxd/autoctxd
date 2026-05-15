import { getDb } from "./schema";

export interface Observation {
  id?: number;
  session_id: string;
  type: string;
  tool_name?: string;
  summary: string;
  file_paths?: string;
  timestamp?: string;
  importance_score?: number;
}

export function insertObservation(obs: Observation): void {
  const db = getDb();
  db.prepare(`
    INSERT INTO observations (session_id, type, tool_name, summary, file_paths, importance_score)
    VALUES (?, ?, ?, ?, ?, ?)
  `).run(
    obs.session_id,
    obs.type,
    obs.tool_name || null,
    obs.summary,
    obs.file_paths || null,
    obs.importance_score ?? 5
  );
}

export function getObservationsBySession(sessionId: string): Observation[] {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM observations WHERE session_id = ? ORDER BY importance_score DESC, timestamp DESC
  `).all(sessionId) as Observation[];
}

export function getTopObservations(sessionId: string, limit = 5): Observation[] {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM observations WHERE session_id = ? ORDER BY importance_score DESC LIMIT ?
  `).all(sessionId, limit) as Observation[];
}

export function searchObservations(query: string, limit = 10): Observation[] {
  const db = getDb();
  return db.prepare(`
    SELECT o.* FROM observations o
    JOIN observations_fts fts ON o.id = fts.rowid
    WHERE observations_fts MATCH ?
    ORDER BY rank
    LIMIT ?
  `).all(query, limit) as Observation[];
}

export function countObservationsBySession(sessionId: string): number {
  const db = getDb();
  const row = db.prepare(`SELECT COUNT(*) as count FROM observations WHERE session_id = ?`).get(sessionId) as any;
  return row?.count ?? 0;
}

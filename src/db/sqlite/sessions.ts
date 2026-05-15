import { getDb } from "./schema";

export interface Session {
  id?: number;
  session_id: string;
  project_path?: string;
  git_repo?: string;
  git_branch?: string;
  started_at?: string;
  ended_at?: string;
  total_observations?: number;
  tokens_injected?: number;
}

export function createSession(session: Session): void {
  const db = getDb();
  db.prepare(`
    INSERT OR IGNORE INTO sessions (session_id, project_path, git_repo, git_branch)
    VALUES (?, ?, ?, ?)
  `).run(
    session.session_id,
    session.project_path || null,
    session.git_repo || null,
    session.git_branch || null
  );
}

export function endSession(sessionId: string, totalObs: number) {
  const db = getDb();
  db.prepare(`
    UPDATE sessions SET ended_at = datetime('now'), total_observations = ? WHERE session_id = ?
  `).run(totalObs, sessionId);
}

export function getRecentSessions(projectPath: string, limit = 3): Session[] {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM sessions WHERE project_path = ? ORDER BY started_at DESC LIMIT ?
  `).all(projectPath, limit) as Session[];
}

export function getSessionById(sessionId: string): Session | undefined {
  const db = getDb();
  return db.prepare(`SELECT * FROM sessions WHERE session_id = ?`).get(sessionId) as Session | undefined;
}

export function getAllSessions(limit = 50): Session[] {
  const db = getDb();
  return db.prepare(`SELECT * FROM sessions ORDER BY started_at DESC LIMIT ?`).all(limit) as Session[];
}

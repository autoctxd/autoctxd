// Stores user feedback on what autoctxd surfaced. Used by the adaptive ranker
// to suppress irrelevant items and amplify useful ones for this specific user.

import { getDb } from "./schema";

export type Verdict = "useful" | "irrelevant" | "wrong";

export interface Feedback {
  id?: number;
  target_type: "decision" | "observation" | "summary" | "pattern" | "unfinished";
  target_id: string;
  target_text?: string;
  verdict: Verdict;
  reason?: string;
  project_path?: string;
  session_id?: string;
  created_at?: string;
}

export function recordFeedback(fb: Feedback): number {
  const db = getDb();
  const info = db.prepare(`
    INSERT INTO feedback (target_type, target_id, target_text, verdict, reason, project_path, session_id)
    VALUES (?, ?, ?, ?, ?, ?, ?)
  `).run(
    fb.target_type,
    fb.target_id,
    fb.target_text || null,
    fb.verdict,
    fb.reason || null,
    fb.project_path || null,
    fb.session_id || null
  );
  return Number(info.lastInsertRowid);
}

export function getFeedbackFor(targetType: string, targetId: string): Feedback[] {
  const db = getDb();
  return db.prepare(`
    SELECT * FROM feedback WHERE target_type = ? AND target_id = ? ORDER BY created_at DESC
  `).all(targetType, targetId) as Feedback[];
}

// Returns a score delta per target: negative if irrelevant/wrong, positive if useful
export function getScoreDeltas(projectPath?: string): Map<string, number> {
  const db = getDb();
  const rows = (projectPath
    ? db.prepare(`
        SELECT target_type, target_id, verdict, COUNT(*) as c FROM feedback
        WHERE project_path = ? GROUP BY target_type, target_id, verdict
      `).all(projectPath)
    : db.prepare(`
        SELECT target_type, target_id, verdict, COUNT(*) as c FROM feedback
        GROUP BY target_type, target_id, verdict
      `).all()
  ) as Array<{ target_type: string; target_id: string; verdict: Verdict; c: number }>;

  const deltas = new Map<string, number>();
  for (const r of rows) {
    const key = `${r.target_type}:${r.target_id}`;
    const sign = r.verdict === "useful" ? 1 : r.verdict === "irrelevant" ? -2 : -3;
    deltas.set(key, (deltas.get(key) || 0) + sign * r.c);
  }
  return deltas;
}

// Aggregated stats for dashboard/telemetry
export function getFeedbackStats(): {
  total: number;
  useful: number;
  irrelevant: number;
  wrong: number;
  byType: Record<string, { useful: number; irrelevant: number; wrong: number }>;
} {
  const db = getDb();
  const total = (db.prepare("SELECT COUNT(*) as c FROM feedback").get() as any).c;
  const useful = (db.prepare("SELECT COUNT(*) as c FROM feedback WHERE verdict = 'useful'").get() as any).c;
  const irrelevant = (db.prepare("SELECT COUNT(*) as c FROM feedback WHERE verdict = 'irrelevant'").get() as any).c;
  const wrong = (db.prepare("SELECT COUNT(*) as c FROM feedback WHERE verdict = 'wrong'").get() as any).c;

  const byTypeRows = db.prepare(`
    SELECT target_type, verdict, COUNT(*) as c FROM feedback GROUP BY target_type, verdict
  `).all() as Array<{ target_type: string; verdict: Verdict; c: number }>;

  const byType: Record<string, { useful: number; irrelevant: number; wrong: number }> = {};
  for (const r of byTypeRows) {
    byType[r.target_type] ||= { useful: 0, irrelevant: 0, wrong: 0 };
    byType[r.target_type][r.verdict] = r.c;
  }

  return { total, useful, irrelevant, wrong, byType };
}

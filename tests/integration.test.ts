import { describe, test, expect, beforeEach } from "bun:test";
import { getDb } from "../src/db/sqlite/schema";
import { createSession } from "../src/db/sqlite/sessions";
import { insertObservation } from "../src/db/sqlite/observations";
import { compressSession } from "../src/ai/compressor";
import { classifyObservation } from "../src/ai/classifier";
import { getUnfinishedItems } from "../src/ai/proactive";
import { estimateTokens, recordInjection, recordSavings, recordExplorationCall, recordFirstEdit, getGlobalMetrics } from "../src/util/metrics";

describe("integration: end-to-end observation → summary → metrics", () => {
  beforeEach(() => {
    const db = getDb();
    for (const t of ["observations", "sessions", "summaries", "decisions", "patterns", "token_metrics"]) {
      db.exec(`DELETE FROM ${t}`);
    }
    try { db.exec("DELETE FROM observations_fts"); } catch {}
    try { db.exec("DELETE FROM decisions_fts"); } catch {}
  });

  test("simulated session flow produces summary + metrics", () => {
    const sessionId = "test-session-1";
    const projectPath = "/test/project";

    createSession({ session_id: sessionId, project_path: projectPath });

    // Simulate observations
    const rawActions = [
      { tool: "Bash", summary: "Ran: bun add zod" },
      { tool: "Write", summary: "Wrote /src/schema.ts (1500 chars): export const UserSchema = z.object", filePaths: ["/src/schema.ts"] },
      { tool: "Edit", summary: "Fixed login crash when session is null", filePaths: ["/src/auth.ts"] },
      { tool: "Bash", summary: "Blocked on CORS config, adding TODO", filePaths: [] },
    ];

    for (const a of rawActions) {
      const c = classifyObservation(a.tool, a.summary, a.filePaths);
      insertObservation({
        session_id: sessionId,
        type: c.type,
        tool_name: a.tool,
        summary: a.summary,
        file_paths: a.filePaths?.join(","),
        importance_score: c.importance,
      });
    }

    const db = getDb();
    const stored = db.prepare("SELECT * FROM observations WHERE session_id = ?").all(sessionId) as any[];
    expect(stored.length).toBe(4);

    // Verify types: first 2 or 3 should be different types
    const types = new Set(stored.map(o => o.type));
    expect(types.has("other")).toBe(false);
    expect(types.size).toBeGreaterThanOrEqual(3);

    // Compress
    const summary = compressSession(stored, projectPath);
    expect(summary.text).toContain("project:");
    expect(summary.unfinished.length).toBeGreaterThan(0); // blocked item
  });

  test("token metrics round-trip", () => {
    const sessionId = "metrics-test";
    createSession({ session_id: sessionId, project_path: "/m" });

    const ctx = "a".repeat(400); // ~100 tokens
    recordInjection(sessionId, ctx, "/m", ["schema.ts", "index.ts"]);

    // Simulate exploration: one hit (schema.ts is in injected files), one miss
    recordExplorationCall(sessionId, "src/db/schema.ts");
    recordExplorationCall(sessionId, "src/unknown/random.ts");

    // Record first edit
    recordFirstEdit(sessionId);

    const obs = [
      { summary: "a" }, { summary: "b" }, { summary: "c" }, { summary: "d" }, { summary: "e" },
    ];
    recordSavings(sessionId, obs);

    const metrics = getGlobalMetrics();
    expect(metrics.totalInjected).toBeGreaterThanOrEqual(100);
    expect(metrics.totalSaved).toBeGreaterThan(0); // 1 hit * 80 tokens = 80
    expect(metrics.sessionsWithContext).toBeGreaterThanOrEqual(1);
    expect(metrics.totalHits).toBe(1);
    expect(metrics.totalMisses).toBe(1);
    expect(metrics.contextHitRate).toBe(50); // 1 hit / 2 total = 50%
    expect(metrics.avgExplorationBeforeEdit).toBeGreaterThan(0);
  });

  test("unfinished items surface blocked observations from past sessions", () => {
    const oldSessionId = "old-session";
    const newSessionId = "new-session";

    createSession({ session_id: oldSessionId, project_path: "/p" });
    const db = getDb();
    db.prepare("UPDATE sessions SET ended_at = datetime('now', '-1 day') WHERE session_id = ?").run(oldSessionId);

    insertObservation({
      session_id: oldSessionId,
      type: "blocked",
      summary: "Stuck on OAuth redirect loop, workaround pending",
      importance_score: 6,
    });

    createSession({ session_id: newSessionId, project_path: "/p" });

    const items = getUnfinishedItems("/p", 5);
    expect(items.length).toBeGreaterThanOrEqual(1);
    expect(items[0].summary).toContain("OAuth");
  });

  test("estimateTokens returns rough char/4", () => {
    expect(estimateTokens("abcd")).toBe(1);
    expect(estimateTokens("a".repeat(400))).toBe(100);
  });
});

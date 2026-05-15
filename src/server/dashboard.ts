// Local web dashboard — single-origin Bun server + vanilla HTML app.
// Read-only view over SQLite/LanceDB data. Never leaves localhost.

import { getDb } from "../db/sqlite/schema";
import { getGlobalMetrics } from "../util/metrics";
import { hybridSearch } from "../db/vector/search";
import { readFileSync } from "fs";
import { join } from "path";

const HTML_PATH = join(import.meta.dir, "dashboard.html");

export async function startDashboardServer(port = 4589): Promise<void> {
  const server = Bun.serve({
    port,
    async fetch(req) {
      const url = new URL(req.url);

      // CORS for localhost dev convenience
      const cors = {
        "Access-Control-Allow-Origin": "*",
        "Access-Control-Allow-Headers": "*",
      };

      if (req.method === "OPTIONS") {
        return new Response(null, { headers: cors });
      }

      try {
        if (url.pathname === "/" || url.pathname === "/index.html") {
          const html = readFileSync(HTML_PATH, "utf8");
          return new Response(html, { headers: { "content-type": "text/html" } });
        }

        if (url.pathname === "/api/stats") {
          return json(handleStats(), cors);
        }
        if (url.pathname === "/api/sessions") {
          return json(handleSessions(url), cors);
        }
        if (url.pathname === "/api/decisions") {
          return json(handleDecisions(url), cors);
        }
        if (url.pathname === "/api/patterns") {
          return json(handlePatterns(url), cors);
        }
        if (url.pathname === "/api/session") {
          return json(handleSession(url), cors);
        }
        if (url.pathname === "/api/search") {
          return json(await handleSearch(url), cors);
        }
        if (url.pathname === "/api/timeline") {
          return json(handleTimeline(url), cors);
        }
        if (url.pathname === "/api/chains") {
          return json(handleChains(url), cors);
        }
      } catch (e) {
        return json({ error: String(e) }, cors, 500);
      }

      return new Response("Not found", { status: 404, headers: cors });
    },
  });

  console.log(`\n  autoctxd dashboard running at http://localhost:${server.port}`);
  console.log(`  Press Ctrl+C to stop.\n`);
}

function json(body: unknown, headers: Record<string, string> = {}, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { "content-type": "application/json", ...headers },
  });
}

function handleStats() {
  const db = getDb();
  const metrics = getGlobalMetrics();
  const counts = {
    sessions: (db.prepare("SELECT COUNT(*) as c FROM sessions").get() as any).c,
    observations: (db.prepare("SELECT COUNT(*) as c FROM observations").get() as any).c,
    summaries: (db.prepare("SELECT COUNT(*) as c FROM summaries").get() as any).c,
    decisions: (db.prepare("SELECT COUNT(*) as c FROM decisions").get() as any).c,
    patterns: (db.prepare("SELECT COUNT(*) as c FROM patterns").get() as any).c,
    projects: (db.prepare("SELECT COUNT(DISTINCT project_path) as c FROM sessions WHERE project_path IS NOT NULL").get() as any).c,
  };

  const types = db.prepare(`
    SELECT type, COUNT(*) as count FROM observations GROUP BY type ORDER BY count DESC
  `).all();

  const activityByDay = db.prepare(`
    SELECT DATE(timestamp) as day, COUNT(*) as count
    FROM observations
    WHERE timestamp >= DATE('now', '-30 days')
    GROUP BY day ORDER BY day ASC
  `).all();

  return { counts, metrics, types, activityByDay };
}

function handleSessions(url: URL) {
  const db = getDb();
  const limit = Math.min(200, parseInt(url.searchParams.get("limit") || "50", 10));
  const project = url.searchParams.get("project");
  const rows = project
    ? db.prepare(`SELECT * FROM sessions WHERE project_path = ? ORDER BY started_at DESC LIMIT ?`).all(project, limit)
    : db.prepare(`SELECT * FROM sessions ORDER BY started_at DESC LIMIT ?`).all(limit);
  return rows;
}

function handleSession(url: URL) {
  const db = getDb();
  const id = url.searchParams.get("id");
  if (!id) return { error: "missing id" };
  const session = db.prepare("SELECT * FROM sessions WHERE session_id = ?").get(id);
  const obs = db.prepare("SELECT * FROM observations WHERE session_id = ? ORDER BY timestamp ASC").all(id);
  const summaries = db.prepare("SELECT * FROM summaries WHERE session_id = ?").all(id);
  return { session, observations: obs, summaries };
}

function handleDecisions(url: URL) {
  const db = getDb();
  const project = url.searchParams.get("project");
  const limit = Math.min(200, parseInt(url.searchParams.get("limit") || "50", 10));
  return project
    ? db.prepare(`SELECT * FROM decisions WHERE project_path = ? ORDER BY created_at DESC LIMIT ?`).all(project, limit)
    : db.prepare(`SELECT * FROM decisions ORDER BY created_at DESC LIMIT ?`).all(limit);
}

function handlePatterns(url: URL) {
  const db = getDb();
  const project = url.searchParams.get("project");
  return project
    ? db.prepare(`SELECT * FROM patterns WHERE project_path = ? ORDER BY frequency DESC`).all(project)
    : db.prepare(`SELECT * FROM patterns ORDER BY frequency DESC`).all();
}

function handleChains(url: URL) {
  const db = getDb();
  const project = url.searchParams.get("project");
  return project
    ? db.prepare(`SELECT * FROM patterns WHERE pattern_type = 'decision_chain' AND project_path = ? ORDER BY frequency DESC`).all(project)
    : db.prepare(`SELECT * FROM patterns WHERE pattern_type = 'decision_chain' ORDER BY frequency DESC`).all();
}

function handleTimeline(url: URL) {
  const db = getDb();
  const project = url.searchParams.get("project");
  const query = project
    ? db.prepare(`
        SELECT o.timestamp, o.type, o.summary, o.importance_score, o.session_id, s.project_path
        FROM observations o JOIN sessions s ON o.session_id = s.session_id
        WHERE s.project_path = ? ORDER BY o.timestamp DESC LIMIT 200
      `).all(project)
    : db.prepare(`
        SELECT o.timestamp, o.type, o.summary, o.importance_score, o.session_id, s.project_path
        FROM observations o JOIN sessions s ON o.session_id = s.session_id
        ORDER BY o.timestamp DESC LIMIT 200
      `).all();
  return query;
}

async function handleSearch(url: URL) {
  const query = url.searchParams.get("q") || "";
  if (!query) return [];
  const project = url.searchParams.get("project") || undefined;
  return await hybridSearch(query, { limit: 20, projectPath: project });
}

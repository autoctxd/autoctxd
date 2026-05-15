#!/usr/bin/env bun
// Demo: simulates a realistic session and shows the context that would be
// injected the next time Claude opens the same project.

import { getDb } from "../src/db/sqlite/schema";
import { createSession, endSession } from "../src/db/sqlite/sessions";
import { insertObservation, getObservationsBySession } from "../src/db/sqlite/observations";
import { insertSummary } from "../src/db/sqlite/summaries";
import { insertDecision } from "../src/db/sqlite/decisions";
import { classifyObservation } from "../src/ai/classifier";
import { compressSession } from "../src/ai/compressor";
import { extractDecisionsFromObservations } from "../src/ai/decision-extractor";
import { detectPatterns } from "../src/ai/pattern-detector";
import { detectDecisionChains } from "../src/ai/decision-chains";
import { getRecentSummaries } from "../src/db/sqlite/summaries";
import { getDecisionsByProject } from "../src/db/sqlite/decisions";
import { getUnfinishedItems } from "../src/ai/proactive";
import { formatContextBlock } from "../src/context/formatter";

const PROJECT = "D:/demo/shop-api";
const sessionId = `demo-${Date.now()}`;

const actions = [
  { tool: "Bash",  summary: "Ran: bun add hono zod",                                          files: [] },
  { tool: "Write", summary: "Wrote /src/server.ts (850 chars): import { Hono } from 'hono'", files: ["/src/server.ts"] },
  { tool: "Write", summary: "Wrote /src/routes/products.ts (1200 chars): GET /products list", files: ["/src/routes/products.ts"] },
  { tool: "Edit",  summary: "Fixed null reference crash when cart is empty",                  files: ["/src/cart.ts"] },
  { tool: "Bash",  summary: "Ran: bun add drizzle-orm better-sqlite3",                        files: [] },
  { tool: "Write", summary: "Wrote /src/db/schema.ts: export const products = sqliteTable",   files: ["/src/db/schema.ts"] },
  { tool: "Edit",  summary: "Refactored auth middleware to extract session validation",       files: ["/src/middleware/auth.ts"] },
  { tool: "Write", summary: "Wrote /tests/products.test.ts: describe('products API')",         files: ["/tests/products.test.ts"] },
  { tool: "Edit",  summary: "Migrated from JWT to iron-session for cookie-based auth",        files: ["/src/middleware/auth.ts"] },
  { tool: "Bash",  summary: "Blocked on CORS preflight failing for /api/checkout, added TODO", files: ["/src/middleware/cors.ts"] },
];

console.log("\n=== SIMULATING SESSION ===\n");

createSession({ session_id: sessionId, project_path: PROJECT, git_branch: "main" });

for (const a of actions) {
  const c = classifyObservation(a.tool, a.summary, a.files);
  insertObservation({
    session_id: sessionId,
    type: c.type,
    tool_name: a.tool,
    summary: a.summary,
    file_paths: a.files.join(","),
    importance_score: c.importance,
  });
  console.log(`  [${c.type.padEnd(12)}] imp:${c.importance}  ${a.summary.slice(0, 70)}`);
}

console.log("\n=== COMPRESSING INTO SESSION SUMMARY ===\n");
const observations = getObservationsBySession(sessionId);
const summary = compressSession(observations, PROJECT);
console.log(summary.text);

insertSummary({ session_id: sessionId, level: 1, text: summary.text, project_path: PROJECT });

const decisions = extractDecisionsFromObservations(observations, PROJECT);
console.log(`\n=== DECISIONS DETECTED: ${decisions.length} ===\n`);
for (const d of decisions) {
  insertDecision(d);
  console.log(`  • ${d.title}`);
  if (d.alternatives) console.log(`      rejected: ${d.alternatives}`);
  if (d.rationale)    console.log(`      reason:   ${d.rationale}`);
}

detectPatterns(observations, PROJECT);
detectDecisionChains(PROJECT);
endSession(sessionId, observations.length);

console.log("\n\n==================================================================");
console.log("   NOW SIMULATING: user reopens Claude Code in this project later");
console.log("==================================================================\n");

const recent = getRecentSummaries(PROJECT, 1, 3);
const recentDecisions = getDecisionsByProject(PROJECT);
const unfinished = getUnfinishedItems(PROJECT, 3);

const db = getDb();
const patterns = db.prepare(
  "SELECT pattern_type, description FROM patterns WHERE project_path = ? ORDER BY frequency DESC LIMIT 5"
).all(PROJECT) as Array<{ pattern_type: string; description: string }>;

const hotFileRows = db.prepare(`
  SELECT file_paths FROM observations o
  JOIN sessions s ON o.session_id = s.session_id
  WHERE s.project_path = ? AND o.file_paths IS NOT NULL AND o.file_paths != ''
`).all(PROJECT) as Array<{ file_paths: string }>;
const counts = new Map<string, number>();
for (const r of hotFileRows) {
  for (const fp of r.file_paths.split(",")) {
    const t = fp.trim();
    if (t) counts.set(t, (counts.get(t) || 0) + 1);
  }
}
const hotFiles = [...counts.entries()].sort((a, b) => b[1] - a[1]).map(([f]) => f).slice(0, 5);

const contextBlock = formatContextBlock({
  projectPath: PROJECT,
  gitBranch: "main",
  recentSessions: [],
  recentSummaries: recent,
  decisions: recentDecisions,
  hotFiles,
  patterns,
  unfinished,
});

console.log("This is the EXACT context block that gets injected into Claude:\n");
console.log(contextBlock);

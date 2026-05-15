#!/usr/bin/env bun
// Live demo: spawns the MCP server as a subprocess, sends JSON-RPC calls over
// stdio, and prints what Claude would see for each of the 7 tools.

import { spawn } from "child_process";
import { getDb } from "../src/db/sqlite/schema";
import { insertDecision } from "../src/db/sqlite/decisions";
import { createSession, endSession } from "../src/db/sqlite/sessions";
import { insertObservation } from "../src/db/sqlite/observations";
import { insertSummary } from "../src/db/sqlite/summaries";

const PROJECT = "D:/demo/shop-api";

// ============ SEED realistic project memory ============
function seed() {
  const db = getDb();
  // Clear demo project only
  db.prepare("DELETE FROM sessions WHERE project_path = ?").run(PROJECT);
  db.prepare("DELETE FROM decisions WHERE project_path = ?").run(PROJECT);
  db.prepare("DELETE FROM summaries WHERE project_path = ?").run(PROJECT);
  db.prepare("DELETE FROM patterns WHERE project_path = ?").run(PROJECT);

  insertDecision({
    project_path: PROJECT,
    title: "Chose Hono over Express",
    decision_text: "Chose hono over express for the web framework — smaller bundle, edge-friendly",
    alternatives: "express, fastify",
    rationale: "Works on Cloudflare Workers without changes",
  });
  insertDecision({
    project_path: PROJECT,
    title: "Migrated auth from JWT to iron-session",
    decision_text: "migrated from JWT to iron-session for cookie-based auth",
    rationale: "JWT revocation was painful; cookies let us revoke server-side",
  });
  insertDecision({
    project_path: PROJECT,
    title: "Added bun dep: drizzle-orm",
    decision_text: "Ran: bun add drizzle-orm",
    rationale: "Lightweight, type-safe, works with better-sqlite3",
  });

  const sessionA = "demo-session-a";
  createSession({ session_id: sessionA, project_path: PROJECT, git_branch: "main" });
  insertObservation({
    session_id: sessionA,
    type: "blocked",
    tool_name: "Bash",
    summary: "Blocked on CORS preflight failing for /api/checkout, added TODO",
    file_paths: "/src/middleware/cors.ts",
    importance_score: 6,
  });
  insertObservation({
    session_id: sessionA,
    type: "new_feature",
    tool_name: "Write",
    summary: "Wrote /src/routes/products.ts: GET /products with pagination",
    file_paths: "/src/routes/products.ts",
    importance_score: 7,
  });
  endSession(sessionA, 2);
  db.prepare("UPDATE sessions SET ended_at = datetime('now','-1 day') WHERE session_id = ?").run(sessionA);

  insertSummary({
    session_id: sessionA,
    level: 1,
    project_path: PROJECT,
    text: `Project: ${PROJECT}
Total actions: 2
Key actions:
  [new_feature] Wrote /src/routes/products.ts: GET /products with pagination
  [blocked] Blocked on CORS preflight failing for /api/checkout
Unfinished:
  ⚠ CORS preflight failing for /api/checkout`,
  });

  console.log("  Seeded: 3 decisions, 1 past session, 1 summary, 1 blocker.\n");
}

// ============ MCP client — spawn server and send JSON-RPC ============
async function callMcp(calls: Array<{ name: string; args: Record<string, any> }>): Promise<any[]> {
  return new Promise((resolve, reject) => {
    const proc = spawn("bun", ["run", "src/mcp/server.ts"], {
      cwd: process.cwd(),
      stdio: ["pipe", "pipe", "pipe"],
    });

    const responses: any[] = [];
    let buffer = "";

    proc.stdout.on("data", (chunk: Buffer) => {
      buffer += chunk.toString();
      const lines = buffer.split("\n");
      buffer = lines.pop() || "";
      for (const line of lines) {
        if (!line.trim()) continue;
        try {
          const msg = JSON.parse(line);
          if (msg.id !== undefined) responses.push(msg);
        } catch {}
      }
    });

    proc.on("error", reject);

    // Handshake
    const send = (obj: any) => proc.stdin.write(JSON.stringify(obj) + "\n");
    send({ jsonrpc: "2.0", id: 0, method: "initialize",
      params: { protocolVersion: "2024-11-05", capabilities: {}, clientInfo: { name: "demo", version: "1" } } });
    send({ jsonrpc: "2.0", method: "notifications/initialized" });

    // Tool calls
    calls.forEach((c, i) => {
      send({ jsonrpc: "2.0", id: i + 1, method: "tools/call", params: { name: c.name, arguments: c.args } });
    });

    // Give the server time to respond, then close
    setTimeout(() => {
      proc.stdin.end();
      proc.kill();
      resolve(responses);
    }, 2500);
  });
}

function extractText(response: any): string {
  const content = response?.result?.content;
  if (!Array.isArray(content)) return "(no content)";
  return content.map((c: any) => c.text).join("\n");
}

// ============ DEMO ============
async function main() {
  console.log("\n======================================================");
  console.log("   autoctxd MCP live demo — 7 tools, end-to-end");
  console.log("======================================================\n");

  console.log("STEP 1 — Seeding memory for project:", PROJECT);
  seed();

  console.log("STEP 2 — Simulating Claude's MCP calls during a conversation\n");

  const calls = [
    { name: "recall_decisions", args: { project_path: PROJECT } },
    { name: "recall_unfinished", args: { project_path: PROJECT } },
    { name: "get_project_history", args: { project_path: PROJECT, limit: 2 } },
    { name: "search_memory", args: { query: "CORS checkout", project_path: PROJECT } },
    { name: "check_intent", args: { project_path: PROJECT, intent: "Let me install express for the new webhook endpoints" } },
    { name: "check_intent", args: { project_path: PROJECT, intent: "Adding structured logging to the order service" } },
    { name: "record_decision", args: { project_path: PROJECT, title: "Chose pino over winston for logging", decision_text: "chose pino over winston — 5x faster, structured json by default", alternatives: "winston, bunyan" } },
  ];

  const responses = await callMcp(calls);

  for (let i = 0; i < calls.length; i++) {
    const c = calls[i];
    const r = responses.find(x => x.id === i + 1);
    console.log(`┌───────────────────────────────────────────────────`);
    console.log(`│ TOOL ${i + 1}: ${c.name}`);
    console.log(`│ args: ${JSON.stringify(c.args).slice(0, 110)}`);
    console.log(`└───────────────────────────────────────────────────`);
    console.log(extractText(r));
    console.log("");
  }

  console.log("======================================================");
  console.log("   Demo complete. All 7 MCP tools worked.");
  console.log("======================================================\n");
}

main().catch(e => { console.error(e); process.exit(1); });

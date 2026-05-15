#!/usr/bin/env bun
// Seeds a demo dataset for screenshots / showcase.
// Usage:
//   AUTOCTXD_DATA_DIR=/tmp/demo-data bun run scripts/seed-dashboard-demo.ts
//   AUTOCTXD_DATA_DIR=/tmp/demo-data bun run src/cli/index.ts dashboard

import { createSession, endSession } from "../src/db/sqlite/sessions";
import { insertObservation, getObservationsBySession } from "../src/db/sqlite/observations";
import { insertSummary } from "../src/db/sqlite/summaries";
import { insertDecision } from "../src/db/sqlite/decisions";
import { classifyObservation } from "../src/ai/classifier";
import { compressSession } from "../src/ai/compressor";
import { extractDecisionsFromObservations } from "../src/ai/decision-extractor";
import { detectPatterns } from "../src/ai/pattern-detector";
import { detectDecisionChains } from "../src/ai/decision-chains";

type Action = { tool: string; summary: string; files: string[] };

const projects: Array<{ path: string; sessions: Action[][] }> = [
  {
    path: "~/code/shop-api",
    sessions: [
      [
        { tool: "Bash",  summary: "Ran: bun add hono zod", files: [] },
        { tool: "Write", summary: "Wrote /src/server.ts: import { Hono } from 'hono'", files: ["/src/server.ts"] },
        { tool: "Write", summary: "Wrote /src/routes/products.ts: GET /products list endpoint", files: ["/src/routes/products.ts"] },
        { tool: "Bash",  summary: "Ran: bun add drizzle-orm better-sqlite3", files: [] },
        { tool: "Write", summary: "Wrote /src/db/schema.ts: products + carts tables", files: ["/src/db/schema.ts"] },
      ],
      [
        { tool: "Edit",  summary: "Migrated from JWT to iron-session for cookie-based auth", files: ["/src/middleware/auth.ts"] },
        { tool: "Edit",  summary: "Refactored auth middleware to extract session validation", files: ["/src/middleware/auth.ts"] },
        { tool: "Write", summary: "Wrote /tests/auth.test.ts: describe('iron-session middleware')", files: ["/tests/auth.test.ts"] },
        { tool: "Bash",  summary: "Ran: bun test — 12 pass", files: [] },
      ],
      [
        { tool: "Edit",  summary: "Fixed null reference crash when cart is empty", files: ["/src/cart.ts"] },
        { tool: "Bash",  summary: "Blocked on CORS preflight failing for /api/checkout, added TODO", files: ["/src/middleware/cors.ts"] },
        { tool: "Edit",  summary: "Switched from sqlite to postgres for /src/db/schema.ts", files: ["/src/db/schema.ts"] },
      ],
    ],
  },
  {
    path: "~/code/blog-frontend",
    sessions: [
      [
        { tool: "Bash",  summary: "Ran: npm create vite@latest blog-frontend -- --template react-ts", files: [] },
        { tool: "Write", summary: "Wrote /src/App.tsx: routing skeleton with react-router", files: ["/src/App.tsx"] },
        { tool: "Bash",  summary: "Ran: npm install tailwindcss postcss autoprefixer", files: [] },
        { tool: "Write", summary: "Wrote /tailwind.config.ts", files: ["/tailwind.config.ts"] },
      ],
      [
        { tool: "Edit",  summary: "Decided to use TanStack Query over SWR for data fetching", files: ["/src/api/client.ts"] },
        { tool: "Bash",  summary: "Ran: npm install @tanstack/react-query", files: [] },
        { tool: "Write", summary: "Wrote /src/api/posts.ts: queries for /posts list and detail", files: ["/src/api/posts.ts"] },
        { tool: "Edit",  summary: "Refactored PostCard to memoize image loader", files: ["/src/components/PostCard.tsx"] },
      ],
    ],
  },
  {
    path: "~/code/ml-pipeline",
    sessions: [
      [
        { tool: "Bash",  summary: "Ran: poetry add pandas scikit-learn pyarrow", files: [] },
        { tool: "Write", summary: "Wrote /pipeline/ingest.py: parquet loader", files: ["/pipeline/ingest.py"] },
        { tool: "Write", summary: "Wrote /pipeline/features.py: rolling-window aggregations", files: ["/pipeline/features.py"] },
      ],
      [
        { tool: "Edit",  summary: "Switched from RandomForest to GradientBoosting after eval", files: ["/pipeline/model.py"] },
        { tool: "Write", summary: "Wrote /tests/test_features.py: test rolling means", files: ["/tests/test_features.py"] },
        { tool: "Bash",  summary: "Ran: pytest -q — 18 passed", files: [] },
      ],
    ],
  },
  {
    path: "~/code/infra-terraform",
    sessions: [
      [
        { tool: "Write", summary: "Wrote /modules/vpc/main.tf: 3 AZs, public/private subnets", files: ["/modules/vpc/main.tf"] },
        { tool: "Edit",  summary: "Migrated state from local to S3 + DynamoDB lock", files: ["/backend.tf"] },
        { tool: "Bash",  summary: "Ran: terraform plan — 14 to add, 0 to change, 0 to destroy", files: [] },
      ],
    ],
  },
];

const now = Date.now();
let sessionCounter = 0;

console.log("Seeding demo dataset...\n");

for (const project of projects) {
  for (const actions of project.sessions) {
    const sessionId = `demo-${now}-${sessionCounter++}`;
    createSession({ session_id: sessionId, project_path: project.path, git_branch: "main" });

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
    }

    const observations = getObservationsBySession(sessionId);
    const summary = compressSession(observations, project.path);
    insertSummary({ session_id: sessionId, level: 1, text: summary.text, project_path: project.path });

    const decisions = extractDecisionsFromObservations(observations, project.path);
    for (const d of decisions) insertDecision(d);

    detectPatterns(observations, project.path);
    detectDecisionChains(project.path);
    endSession(sessionId, observations.length);

    console.log(`  [${project.path}] session ${sessionCounter} → ${actions.length} observations, ${decisions.length} decisions`);
  }
}

console.log(`\nDone. ${sessionCounter} sessions across ${projects.length} projects seeded.`);
console.log(`\nNow run: AUTOCTXD_DATA_DIR=${process.env.AUTOCTXD_DATA_DIR} bun run src/cli/index.ts dashboard`);

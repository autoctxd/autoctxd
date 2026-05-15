#!/usr/bin/env bun
// Stop hook: session-end logic - compress observations, generate embeddings, detect patterns

import { getDb, closeDb } from "../db/sqlite/schema";
import { getObservationsBySession, countObservationsBySession } from "../db/sqlite/observations";
import { endSession } from "../db/sqlite/sessions";
import { insertSummary } from "../db/sqlite/summaries";
import { insertDecision } from "../db/sqlite/decisions";
import { compressSession } from "../ai/compressor";
import { extractDecisionsFromObservations } from "../ai/decision-extractor";
import { generateEmbedding } from "../db/vector/embeddings";
import { addVector, closeVectorDb } from "../db/vector/client";
import { detectPatterns } from "../ai/pattern-detector";
import { debug } from "../util/debug";
import { recordSavings } from "../util/metrics";
import { detectDecisionChains } from "../ai/decision-chains";

interface HookInput {
  session_id: string;
  transcript_path: string;
  cwd: string;
  hook_event_name: string;
}

async function main() {
  let input: HookInput;
  try {
    const raw = await Bun.stdin.text();
    input = JSON.parse(raw);
  } catch {
    process.exit(0);
  }

  if (input.hook_event_name !== "Stop") {
    process.exit(0);
  }

  try {
    const sessionId = input.session_id;

    // Check if this session has observations
    const obsCount = countObservationsBySession(sessionId);
    if (obsCount === 0) {
      process.exit(0);
    }

    // Get all observations for this session
    const observations = getObservationsBySession(sessionId);

    // Compress into session summary (Level 1)
    const summary = compressSession(observations, input.cwd);

    // Save summary to SQLite
    insertSummary({
      session_id: sessionId,
      level: 1,
      text: summary.text,
      project_path: input.cwd,
    });

    // Generate embedding and save to LanceDB
    try {
      const embedding = await generateEmbedding(summary.text);
      await addVector({
        id: `summary-${sessionId}`,
        session_id: sessionId,
        project_path: input.cwd,
        text: summary.text,
        level: 1,
        created_at: new Date().toISOString(),
        vector: Array.from(embedding),
      });
    } catch (e) {
      // Vector storage is non-critical
    }

    // Extract and save decisions
    const decisions = extractDecisionsFromObservations(observations, input.cwd);
    for (const decision of decisions) {
      insertDecision(decision);

      // Also embed decisions for semantic search
      try {
        const decEmbedding = await generateEmbedding(`${decision.title} ${decision.decision_text}`);
        await addVector({
          id: `decision-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
          session_id: sessionId,
          project_path: input.cwd,
          text: `DECISION: ${decision.title} — ${decision.decision_text}`,
          level: 9, // High priority level for decisions
          created_at: new Date().toISOString(),
          vector: Array.from(decEmbedding),
        });
      } catch {
        // Non-critical
      }
    }

    // Detect and save patterns
    try {
      detectPatterns(observations, input.cwd);
    } catch {
      // Non-critical
    }

    // Update session end
    endSession(sessionId, obsCount);

    // Token savings estimate
    recordSavings(sessionId, observations);

    // Detect cross-session decision chains (e.g. A→B then B→C)
    try {
      detectDecisionChains(input.cwd);
    } catch {
      // Non-critical
    }

    // Check if we need a weekly digest
    try {
      await maybeGenerateWeeklyDigest(input.cwd);
    } catch {
      // Non-critical
    }

    // Check if we need a monthly digest (Level 3)
    try {
      await maybeGenerateMonthlyDigest(input.cwd);
    } catch {
      // Non-critical
    }

    debug("stop", "session ended", {
      session: sessionId.slice(0, 8),
      observations: obsCount,
      decisions: decisions.length,
    });

  } catch (e) {
    const errorLog = Bun.file(`${import.meta.dir}/../../data/error.log`);
    await Bun.write(errorLog, `${new Date().toISOString()} Stop error: ${e}\n`);
  } finally {
    closeDb();
    await closeVectorDb();
  }

  process.exit(0);
}

async function maybeGenerateWeeklyDigest(projectPath: string) {
  const db = getDb();

  // Check last weekly digest
  const lastDigest = db.prepare(`
    SELECT created_at FROM summaries
    WHERE project_path = ? AND level = 2
    ORDER BY created_at DESC LIMIT 1
  `).get(projectPath) as any;

  const oneWeekAgo = new Date(Date.now() - 7 * 24 * 60 * 60 * 1000).toISOString();

  if (lastDigest && lastDigest.created_at > oneWeekAgo) {
    return; // Too recent
  }

  // Get all session summaries since last digest (or last 7 days)
  const since = lastDigest?.created_at || oneWeekAgo;
  const sessionSummaries = db.prepare(`
    SELECT text FROM summaries
    WHERE project_path = ? AND level = 1 AND created_at >= ?
    ORDER BY created_at ASC
  `).all(projectPath, since) as Array<{ text: string }>;

  if (sessionSummaries.length < 2) {
    return; // Not enough data
  }

  // Generate weekly digest (heuristic: combine and compress)
  const combined = sessionSummaries.map(s => s.text).join("\n---\n");
  const digestLines: string[] = [
    `Weekly Digest | ${new Date().toISOString().slice(0, 10)}`,
    `Sessions: ${sessionSummaries.length}`,
    "",
  ];

  // Extract key themes by counting common words across summaries
  const wordCounts = new Map<string, number>();
  for (const s of sessionSummaries) {
    const words = s.text.toLowerCase().split(/\s+/).filter(w => w.length > 3);
    const unique = new Set(words);
    for (const w of unique) {
      wordCounts.set(w, (wordCounts.get(w) || 0) + 1);
    }
  }

  const themes = [...wordCounts.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 10)
    .map(([w]) => w);

  if (themes.length > 0) {
    digestLines.push(`Key themes: ${themes.join(", ")}`);
  }

  // Take first 2 lines from each session summary
  digestLines.push("");
  digestLines.push("Session highlights:");
  for (const s of sessionSummaries.slice(-5)) {
    const firstLines = s.text.split("\n").filter(l => l.trim()).slice(0, 2);
    for (const line of firstLines) {
      digestLines.push(`  ${line.trim()}`);
    }
  }

  const digestText = digestLines.join("\n");

  insertSummary({
    level: 2,
    text: digestText,
    project_path: projectPath,
  });

  // Embed weekly digest
  try {
    const embedding = await generateEmbedding(digestText);
    await addVector({
      id: `digest-${Date.now()}`,
      session_id: "",
      project_path: projectPath,
      text: digestText,
      level: 2,
      created_at: new Date().toISOString(),
      vector: Array.from(embedding),
    });
  } catch {
    // Non-critical
  }
}

async function maybeGenerateMonthlyDigest(projectPath: string) {
  const db = getDb();

  const lastDigest = db.prepare(`
    SELECT created_at FROM summaries
    WHERE project_path = ? AND level = 3
    ORDER BY created_at DESC LIMIT 1
  `).get(projectPath) as any;

  const oneMonthAgo = new Date(Date.now() - 30 * 24 * 60 * 60 * 1000).toISOString();

  if (lastDigest && lastDigest.created_at > oneMonthAgo) {
    return;
  }

  const since = lastDigest?.created_at || oneMonthAgo;

  // Aggregate from weekly digests (Level 2) if available, else from session summaries
  const weeklies = db.prepare(`
    SELECT text FROM summaries
    WHERE project_path = ? AND level = 2 AND created_at >= ?
    ORDER BY created_at ASC
  `).all(projectPath, since) as Array<{ text: string }>;

  if (weeklies.length < 2) return; // Need at least 2 weekly digests

  const lines: string[] = [
    `Monthly Digest | ${new Date().toISOString().slice(0, 10)}`,
    `Weekly digests aggregated: ${weeklies.length}`,
    "",
  ];

  // Extract recurring themes from weekly digests
  const themeCounts = new Map<string, number>();
  for (const w of weeklies) {
    const m = w.text.match(/Key themes:\s*(.+)/);
    if (m) {
      for (const theme of m[1].split(/,\s*/)) {
        const t = theme.trim().toLowerCase();
        if (t) themeCounts.set(t, (themeCounts.get(t) || 0) + 1);
      }
    }
  }

  const persistentThemes = [...themeCounts.entries()]
    .filter(([, c]) => c >= 2)
    .sort((a, b) => b[1] - a[1])
    .slice(0, 8)
    .map(([t]) => t);

  if (persistentThemes.length > 0) {
    lines.push(`Persistent themes across the month: ${persistentThemes.join(", ")}`);
  }

  // Top decisions of the month
  const topDecs = db.prepare(`
    SELECT title FROM decisions
    WHERE project_path = ? AND created_at >= ?
    ORDER BY created_at DESC LIMIT 10
  `).all(projectPath, since) as Array<{ title: string }>;

  if (topDecs.length > 0) {
    lines.push("");
    lines.push("Key decisions this month:");
    for (const d of topDecs) {
      lines.push(`  • ${d.title}`);
    }
  }

  const digestText = lines.join("\n");

  insertSummary({
    level: 3,
    text: digestText,
    project_path: projectPath,
  });

  try {
    const embedding = await generateEmbedding(digestText);
    await addVector({
      id: `monthly-${Date.now()}`,
      session_id: "",
      project_path: projectPath,
      text: digestText,
      level: 3,
      created_at: new Date().toISOString(),
      vector: Array.from(embedding),
    });
  } catch {
    // Non-critical
  }
}

main();

#!/usr/bin/env bun
// PreToolUse hook: session-start logic - injects semantic context on first tool use

import { getDb, closeDb } from "../db/sqlite/schema";
import { createSession, getRecentSessions } from "../db/sqlite/sessions";
import { getRecentSummaries } from "../db/sqlite/summaries";
import { getDecisionsByProject } from "../db/sqlite/decisions";
import { formatContextBlock } from "../context/formatter";
import { generateEmbedding } from "../db/vector/embeddings";
import { searchSimilar, closeVectorDb } from "../db/vector/client";
import { existsSync, readFileSync, mkdirSync, writeFileSync } from "fs";
import { join } from "path";
import { debug } from "../util/debug";
import { recordInjection } from "../util/metrics";
import { getUnfinishedItems } from "../ai/proactive";
import { normalizePath } from "../util/path";

interface HookInput {
  session_id: string;
  transcript_path: string;
  cwd: string;
  hook_event_name: string;
  tool_name: string;
  tool_input: Record<string, any>;
  tool_use_id: string;
}

const STATE_DIR = join(import.meta.dir, "..", "..", "data");
const ACTIVE_SESSION_FILE = join(STATE_DIR, "active-session.json");

async function main() {
  let input: HookInput;
  try {
    const raw = await Bun.stdin.text();
    input = JSON.parse(raw);
  } catch {
    process.exit(0);
  }

  if (input.hook_event_name !== "PreToolUse") {
    process.exit(0);
  }

  try {
    // Check if this is the first tool use of the session
    const isFirstUse = checkAndSetActiveSession(input.session_id);

    if (!isFirstUse) {
      process.exit(0);
    }

    // Create session record
    const gitBranch = await getGitBranch(input.cwd);
    const gitRepo = await getGitRepo(input.cwd);

    createSession({
      session_id: input.session_id,
      project_path: input.cwd,
      git_repo: gitRepo,
      git_branch: gitBranch,
    });

    // Build context from multiple sources in parallel
    const [recentSummaries, decisions, hotFiles, patterns, semanticResults] = await Promise.all([
      Promise.resolve(getRecentSummaries(input.cwd, 1, 3)),
      Promise.resolve(getDecisionsByProject(input.cwd)),
      Promise.resolve(getHotFiles(input.cwd)),
      Promise.resolve(getPatterns(input.cwd)),
      semanticSearch(input.cwd, gitBranch),
    ]);

    const recentSessions = getRecentSessions(input.cwd, 3);

    // Only inject if we have something useful
    if (recentSummaries.length === 0 && decisions.length === 0 && semanticResults.length === 0) {
      process.exit(0);
    }

    // Merge semantic results into summaries if they're from different sessions
    const allSummaries = [...recentSummaries];
    for (const sr of semanticResults) {
      if (!allSummaries.some(s => s.session_id === sr.session_id)) {
        allSummaries.push({
          session_id: sr.session_id,
          level: sr.level,
          text: sr.text,
          project_path: sr.project_path,
          created_at: sr.created_at,
        });
      }
    }

    const unfinished = getUnfinishedItems(input.cwd, 3);

    const contextBlock = formatContextBlock({
      projectPath: input.cwd,
      gitBranch,
      recentSessions,
      recentSummaries: allSummaries.slice(0, 5),
      decisions: decisions.slice(0, 5),
      hotFiles,
      patterns,
      unfinished,
    });

    // Collect all files mentioned in context for hit-rate tracking
    const injectedFiles: string[] = [...hotFiles];
    for (const dec of decisions.slice(0, 5)) {
      if (dec.files_affected) {
        for (const f of dec.files_affected.split(",")) {
          const trimmed = f.trim();
          if (trimmed) injectedFiles.push(trimmed);
        }
      }
    }

    recordInjection(input.session_id, contextBlock, input.cwd, injectedFiles);
    debug("pre-tool-use", "injected context", {
      session: input.session_id.slice(0, 8),
      project: input.cwd,
      chars: contextBlock.length,
      decisions: decisions.length,
      summaries: allSummaries.length,
      semantic: semanticResults.length,
      unfinished: unfinished.length,
    });

    const output = {
      hookSpecificOutput: {
        hookEventName: "PreToolUse",
        additionalContext: contextBlock,
      },
    };

    console.log(JSON.stringify(output));
  } catch (e) {
    const errorLog = Bun.file(`${import.meta.dir}/../../data/error.log`);
    await Bun.write(errorLog, `${new Date().toISOString()} PreToolUse error: ${e}\n`);
  } finally {
    closeDb();
    await closeVectorDb();
  }

  process.exit(0);
}

function checkAndSetActiveSession(sessionId: string): boolean {
  try {
    if (existsSync(ACTIVE_SESSION_FILE)) {
      const data = JSON.parse(readFileSync(ACTIVE_SESSION_FILE, "utf8"));
      if (data.session_id === sessionId) {
        return false;
      }
    }
  } catch {
    // Treat as first use
  }

  mkdirSync(STATE_DIR, { recursive: true });
  writeFileSync(ACTIVE_SESSION_FILE, JSON.stringify({
    session_id: sessionId,
    started_at: new Date().toISOString(),
  }));
  return true;
}

async function semanticSearch(cwd: string, branch?: string): Promise<Array<{
  session_id: string;
  project_path: string;
  text: string;
  level: number;
  created_at: string;
}>> {
  try {
    // Build a richer query from actual project state rather than the path
    const queryText = buildSemanticQuery(cwd, branch);
    const embedding = await generateEmbedding(queryText);
    // Cross-project search (no filter) so similar work in other repos can surface too
    const results = await searchSimilar(Array.from(embedding), 8);
    // Prefer same-project results but keep the richest matches overall
    const sameProject = results.filter(r => r.project_path === cwd);
    const otherProject = results.filter(r => r.project_path !== cwd).slice(0, 2);
    return [...sameProject, ...otherProject].slice(0, 5);
  } catch {
    return [];
  }
}

function buildSemanticQuery(cwd: string, branch?: string): string {
  const db = getDb();
  const parts: string[] = [];

  // Project name + branch provide baseline signal
  const projectName = cwd.split(/[/\\]/).filter(Boolean).slice(-2).join(" ");
  parts.push(projectName);
  if (branch) parts.push(`branch ${branch}`);

  try {
    // Pull titles of recent decisions — these describe the project's stack/architecture
    const decs = db.prepare(
      "SELECT title FROM decisions WHERE project_path = ? ORDER BY created_at DESC LIMIT 5"
    ).all(cwd) as Array<{ title: string }>;
    for (const d of decs) parts.push(d.title);

    // Pull last session's first 200 chars — captures what we were just working on
    const lastSum = db.prepare(
      "SELECT text FROM summaries WHERE project_path = ? AND level = 1 ORDER BY created_at DESC LIMIT 1"
    ).get(cwd) as { text: string } | undefined;
    if (lastSum?.text) parts.push(lastSum.text.slice(0, 200));

    // Recent hot files by basename
    const hotRows = db.prepare(`
      SELECT file_paths FROM observations o
      JOIN sessions s ON o.session_id = s.session_id
      WHERE s.project_path = ? AND o.file_paths IS NOT NULL
      ORDER BY o.timestamp DESC LIMIT 40
    `).all(cwd) as Array<{ file_paths: string }>;
    const basenames = new Set<string>();
    for (const r of hotRows) {
      for (const fp of r.file_paths.split(",")) {
        const base = fp.trim().split(/[/\\]/).pop();
        if (base) basenames.add(base);
      }
    }
    parts.push([...basenames].slice(0, 8).join(" "));
  } catch {
    // Missing historical data — fall back to project name alone
  }

  return parts.filter(Boolean).join(" ").slice(0, 1000);
}

function getHotFiles(projectPath: string): string[] {
  const db = getDb();
  try {
    const rows = db.prepare(`
      SELECT file_paths FROM observations o
      JOIN sessions s ON o.session_id = s.session_id
      WHERE s.project_path = ? AND o.file_paths IS NOT NULL AND o.file_paths != ''
      ORDER BY o.timestamp DESC
      LIMIT 100
    `).all(projectPath) as Array<{ file_paths: string }>;

    const counts = new Map<string, number>();
    for (const row of rows) {
      for (const fp of row.file_paths.split(",")) {
        const norm = normalizePath(fp);
        if (norm) {
          counts.set(norm, (counts.get(norm) || 0) + 1);
        }
      }
    }

    return [...counts.entries()]
      .filter(([, count]) => count >= 3)
      .sort((a, b) => b[1] - a[1])
      .map(([f]) => f);
  } catch {
    return [];
  }
}

function getPatterns(projectPath: string): Array<{ pattern_type: string; description: string }> {
  const db = getDb();
  try {
    // Dedupe by pattern_type — keep the highest-frequency row per type so two
    // rows for the same insight (legacy duplicates) never both render.
    return db.prepare(`
      SELECT p.pattern_type, p.description
      FROM patterns p
      JOIN (
        SELECT pattern_type, MAX(frequency) AS max_freq
        FROM patterns WHERE project_path = ?
        GROUP BY pattern_type
      ) m ON m.pattern_type = p.pattern_type AND m.max_freq = p.frequency
      WHERE p.project_path = ?
      ORDER BY p.frequency DESC, p.last_seen DESC
      LIMIT 5
    `).all(projectPath, projectPath) as Array<{ pattern_type: string; description: string }>;
  } catch {
    return [];
  }
}

async function getGitRepo(cwd: string): Promise<string | undefined> {
  try {
    const proc = Bun.spawn(["git", "remote", "get-url", "origin"], { cwd, stdout: "pipe", stderr: "pipe" });
    const text = await new Response(proc.stdout).text();
    return text.trim() || undefined;
  } catch {
    return undefined;
  }
}

async function getGitBranch(cwd: string): Promise<string | undefined> {
  try {
    const proc = Bun.spawn(["git", "branch", "--show-current"], { cwd, stdout: "pipe", stderr: "pipe" });
    const text = await new Response(proc.stdout).text();
    return text.trim() || undefined;
  } catch {
    return undefined;
  }
}

main();

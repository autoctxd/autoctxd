#!/usr/bin/env bun
// PostToolUse hook: captures and classifies each tool use as an observation

import { getDb, closeDb } from "../db/sqlite/schema";
import { insertObservation } from "../db/sqlite/observations";
import { createSession } from "../db/sqlite/sessions";
import { classifyObservation, extractFilePaths } from "../ai/classifier";
import { recordExplorationCall, recordFirstEdit } from "../util/metrics";
import { normalizePaths } from "../util/path";
import { shouldIgnorePaths } from "../util/ignore";

interface HookInput {
  session_id: string;
  transcript_path: string;
  cwd: string;
  hook_event_name: string;
  tool_name: string;
  tool_input: Record<string, any>;
  tool_response?: any;
  tool_use_id: string;
}

async function main() {
  let input: HookInput;
  try {
    const raw = await Bun.stdin.text();
    input = JSON.parse(raw);
  } catch {
    process.exit(0);
  }

  if (input.hook_event_name !== "PostToolUse") {
    process.exit(0);
  }

  // Exploration tools: track for metrics but don't save as observations
  const EXPLORATION_TOOLS = new Set(["Read", "Glob", "Grep"]);
  // Tools that are pure noise — skip entirely
  const SKIP_TOOLS = new Set(["TodoWrite", "AskUserQuestion"]);
  // Substantive edit tools — trigger "first edit" recording
  const EDIT_TOOLS = new Set(["Edit", "Write", "Bash"]);

  if (SKIP_TOOLS.has(input.tool_name) || input.tool_name.startsWith("mcp__")) {
    process.exit(0);
  }

  try {
    // Ensure session exists
    createSession({
      session_id: input.session_id,
      project_path: input.cwd,
      git_repo: await getGitRepo(input.cwd),
      git_branch: await getGitBranch(input.cwd),
    });

    // Track exploration calls for metrics (Read/Glob/Grep)
    if (EXPLORATION_TOOLS.has(input.tool_name)) {
      const exploredPath = input.tool_input.file_path
        || input.tool_input.pattern
        || input.tool_input.path
        || "";
      if (exploredPath) {
        recordExplorationCall(input.session_id, exploredPath);
      }
      process.exit(0); // Don't save as observation
    }

    // Track first substantive action
    if (EDIT_TOOLS.has(input.tool_name)) {
      recordFirstEdit(input.session_id);
    }

    // Build a summary from tool input/response
    const summary = buildSummary(input);
    const filePaths = extractFilePathsFromInput(input);

    // Honor .autoctxd-ignore at the project root before persisting anything.
    if (shouldIgnorePaths(input.cwd, [input.cwd, ...filePaths])) {
      process.exit(0);
    }

    const classification = classifyObservation(input.tool_name, summary, filePaths);

    insertObservation({
      session_id: input.session_id,
      type: classification.type,
      tool_name: input.tool_name,
      summary,
      file_paths: filePaths.join(","),
      importance_score: classification.importance,
    });
  } catch (e) {
    // Silently fail - don't interrupt Claude
    const errorLog = Bun.file(`${import.meta.dir}/../../data/error.log`);
    await Bun.write(errorLog, `${new Date().toISOString()} PostToolUse error: ${e}\n`);
  } finally {
    closeDb();
  }

  process.exit(0);
}

function buildSummary(input: HookInput): string {
  const { tool_name, tool_input, tool_response } = input;

  switch (tool_name) {
    case "Edit": {
      const file = tool_input.file_path || "file";
      const oldSnippet = firstMeaningfulLine(tool_input.old_string || "", 80);
      const newSnippet = firstMeaningfulLine(tool_input.new_string || "", 80);
      return `Edited ${file}: ${oldSnippet} → ${newSnippet}`;
    }

    case "Write": {
      const file = tool_input.file_path || "file";
      const content = tool_input.content || "";
      const firstLines = content.split("\n").filter((l: string) => l.trim()).slice(0, 3).join(" | ");
      return `Wrote ${file} (${content.length} chars): ${truncate(firstLines, 160)}`;
    }

    case "Bash": {
      const cmd = tool_input.command || "";
      const desc = tool_input.description || "";
      if (desc) {
        return `Bash: ${truncate(desc, 200)}`;
      }
      const shortCmd = extractBashIntent(cmd);
      return `Bash: ${truncate(shortCmd, 200)}`;
    }

    case "Agent":
      return `Spawned agent: ${tool_input.description || ""} — ${truncate(tool_input.prompt || "", 160)}`;

    case "WebFetch":
      return `WebFetch ${tool_input.url || ""}: ${truncate(tool_input.prompt || "", 120)}`;

    case "WebSearch":
      return `WebSearch: ${tool_input.query || ""}`;

    case "NotebookEdit":
      return `Notebook ${tool_input.edit_mode || "edit"} ${tool_input.notebook_path || ""}`;

    default:
      return `${tool_name}: ${truncate(JSON.stringify(tool_input), 160)}`;
  }
}

function firstMeaningfulLine(text: string, maxLen: number): string {
  const line = text.split("\n").find(l => l.trim()) || text;
  return truncate(line.trim(), maxLen);
}

function extractFilePathsFromInput(input: HookInput): string[] {
  const raw: string[] = [];

  if (input.tool_input.file_path) {
    raw.push(input.tool_input.file_path);
  }

  if (input.tool_input.command) {
    for (const fp of extractFilePaths(input.tool_input.command)) {
      raw.push(fp);
    }
  }

  return normalizePaths(raw);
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

function extractBashIntent(cmd: string): string {
  const first = cmd.split("&&")[0].split(";")[0].trim();
  if (/\b(npm|bun|pnpm|yarn)\s+(install|add|i|remove|run|test)\b/i.test(first)) return first;
  if (/\b(git)\s+(commit|push|pull|merge|rebase|checkout|branch)\b/i.test(first)) return first;
  if (/\b(pip|cargo|go)\s+(install|add|get|build|test)\b/i.test(first)) return first;
  if (/\bcd\s+/.test(first) && cmd.includes("&&")) {
    return extractBashIntent(cmd.split("&&").slice(1).join("&&"));
  }
  return first.length > 120 ? first.slice(0, 117) + "..." : first;
}

function truncate(s: string, max: number): string {
  if (s.length <= max) return s;
  return s.slice(0, max - 3) + "...";
}

main();

// Formats the context block that gets injected into Claude's session

import type { Decision } from "../db/sqlite/decisions";
import type { Summary } from "../db/sqlite/summaries";
import type { Session } from "../db/sqlite/sessions";

interface ContextData {
  projectPath: string;
  gitBranch?: string;
  recentSessions: Session[];
  recentSummaries: Summary[];
  decisions: Decision[];
  hotFiles?: string[];
  patterns?: Array<{ pattern_type: string; description: string }>;
  unfinished?: Array<{ summary: string; age_days: number; file_paths?: string }>;
}

export function formatContextBlock(data: ContextData): string {
  const lines: string[] = [];

  const branch = data.gitBranch ? ` | Branch: ${data.gitBranch}` : "";
  lines.push(`╔══════════════════════════════════════════╗`);
  lines.push(`║  CLAUDE-CTX: SESSION CONTEXT              ║`);
  lines.push(`║  Project: ${truncPath(data.projectPath, 28)}${branch} ║`);
  lines.push(`╚══════════════════════════════════════════╝`);
  lines.push("");

  // Proactive: unfinished items bubble to the top
  if (data.unfinished && data.unfinished.length > 0) {
    lines.push("▸ UNFINISHED FROM PAST SESSIONS");
    for (const u of data.unfinished.slice(0, 3)) {
      const age = u.age_days === 0 ? "today" : u.age_days === 1 ? "yesterday" : `${u.age_days}d ago`;
      lines.push(`  ⚠ [${age}] ${truncate(u.summary, 100)}`);
      if (u.file_paths) {
        const shortPaths = u.file_paths.split(",").slice(0, 2).map(p => p.trim().split(/[/\\]/).pop()).join(", ");
        if (shortPaths) lines.push(`      Files: ${shortPaths}`);
      }
    }
    lines.push("");
  }

  // Decisions (always relevant, never compressed)
  if (data.decisions.length > 0) {
    lines.push("▸ ARCHITECTURAL DECISIONS");
    for (const d of data.decisions.slice(0, 5)) {
      const date = d.created_at ? formatDate(d.created_at) : "";
      const alt = d.alternatives ? ` — rejected ${truncate(d.alternatives, 40)}` : "";
      lines.push(`  • ${d.title} [${date}]${alt}`);
      if (d.rationale) {
        lines.push(`    Reason: ${truncate(d.rationale, 60)}`);
      }
    }
    lines.push("");
  }

  // Recent session summaries — compact format
  if (data.recentSummaries.length > 0) {
    lines.push("▸ RECENT SESSIONS");
    for (const s of data.recentSummaries.slice(0, 3)) {
      const date = s.created_at ? formatDate(s.created_at) : "";
      const summaryLines = s.text.split("\n").filter(l => l.trim()).slice(0, 6);
      lines.push(`  [${date}] ${summaryLines[0] || "Session"}`);
      for (const line of summaryLines.slice(1)) {
        lines.push(`    ${line.trim()}`);
      }
    }
    lines.push("");
  }

  // Hot files
  if (data.hotFiles && data.hotFiles.length > 0) {
    lines.push(`▸ HOT FILES (frequently modified)`);
    lines.push(`  ${data.hotFiles.slice(0, 6).join(", ")}`);
    lines.push("");
  }

  // Patterns
  if (data.patterns && data.patterns.length > 0) {
    lines.push("▸ YOUR PATTERNS IN THIS PROJECT");
    for (const p of data.patterns.slice(0, 4)) {
      lines.push(`  • ${p.description}`);
    }
    lines.push("");
  }

  return lines.join("\n");
}

function truncPath(path: string, maxLen: number): string {
  if (path.length <= maxLen) return path;
  const parts = path.split(/[/\\]/);
  if (parts.length <= 2) return path.slice(-maxLen);
  return "..." + parts.slice(-2).join("/");
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

function formatDate(dateStr: string): string {
  try {
    const d = new Date(dateStr);
    const months = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];
    return `${months[d.getMonth()]} ${d.getDate()}`;
  } catch {
    return dateStr.slice(0, 10);
  }
}

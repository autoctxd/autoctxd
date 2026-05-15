// Heuristic session compressor - generates summaries without API calls

import type { Observation } from "../db/sqlite/observations";
import { normalizePath } from "../util/path";

interface SessionSummary {
  text: string;
  keyFiles: string[];
  decisionsDetected: string[];
  unfinished: string[];
}

export function compressSession(observations: Observation[], projectPath?: string): SessionSummary {
  const keyFiles = extractTopFiles(observations);
  const decisionsDetected = extractDecisions(observations);
  const unfinished = extractUnfinished(observations);

  // Deduce what the session was about from the work done
  const workFocus = deduceWorkFocus(observations);

  const lines: string[] = [];

  // One-line session summary instead of raw dump
  const projectName = projectPath ? projectPath.split(/[/\\]/).filter(Boolean).pop() || projectPath : "unknown";
  lines.push(`${projectName}: ${workFocus} (${observations.length} actions)`);

  if (keyFiles.length > 0) {
    lines.push(`Files: ${keyFiles.slice(0, 5).map(f => f.split(/[/\\]/).pop()).join(", ")}`);
  }

  if (decisionsDetected.length > 0) {
    lines.push("Decisions:");
    for (const d of decisionsDetected) {
      lines.push(`  • ${d}`);
    }
  }

  if (unfinished.length > 0) {
    lines.push("Blocked:");
    for (const u of unfinished) {
      lines.push(`  ⚠ ${u}`);
    }
  }

  return {
    text: lines.join("\n"),
    keyFiles,
    decisionsDetected,
    unfinished,
  };
}

function deduceWorkFocus(observations: Observation[]): string {
  const typeCounts = new Map<string, number>();
  for (const o of observations) {
    typeCounts.set(o.type, (typeCounts.get(o.type) || 0) + 1);
  }

  const sorted = [...typeCounts.entries()].sort((a, b) => b[1] - a[1]);
  const primary = sorted[0]?.[0] || "other";

  const focusLabels: Record<string, string> = {
    bug_fix: "Bug fixing",
    refactor: "Refactoring",
    new_feature: "Building new features",
    config: "Configuration & setup",
    research: "Research & exploration",
    test: "Testing",
    decision: "Architecture decisions",
    blocked: "Debugging blockers",
    deploy: "Deployment",
    other: "General work",
  };

  // Add detail from high-importance observations
  const topObs = observations
    .filter(o => (o.importance_score ?? 0) >= 6)
    .sort((a, b) => (b.importance_score ?? 0) - (a.importance_score ?? 0))
    .slice(0, 3);

  const details = topObs.map(o => {
    const s = o.summary;
    // Extract just the meaningful part (file edited, package installed, etc)
    if (s.startsWith("Edited ")) return s.split(":")[0];
    if (s.startsWith("Wrote ")) return `Created ${s.split(" ")[1]?.split(/[/\\]/).pop() || "file"}`;
    if (s.startsWith("Bash: ")) return s.slice(6);
    return truncate(s, 60);
  });

  const label = focusLabels[primary] || "General work";
  if (details.length > 0) {
    return `${label} — ${details.join(", ")}`;
  }
  return label;
}

function extractTopFiles(observations: Observation[]): string[] {
  const fileCounts = new Map<string, number>();
  for (const obs of observations) {
    if (obs.file_paths) {
      for (const fp of obs.file_paths.split(",")) {
        const norm = normalizePath(fp);
        if (norm) {
          fileCounts.set(norm, (fileCounts.get(norm) || 0) + 1);
        }
      }
    }
  }
  return [...fileCounts.entries()]
    .sort((a, b) => b[1] - a[1])
    .map(([f]) => f);
}

function extractDecisions(observations: Observation[]): string[] {
  return observations
    .filter(o => o.type === "decision")
    .map(o => truncate(o.summary, 100));
}

function extractUnfinished(observations: Observation[]): string[] {
  return observations
    .filter(o => o.type === "blocked")
    .map(o => truncate(o.summary, 100));
}

function truncate(text: string, maxLen: number): string {
  if (text.length <= maxLen) return text;
  return text.slice(0, maxLen - 3) + "...";
}

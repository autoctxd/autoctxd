// Detects recurring patterns in user's work based on observations

import { getDb } from "../db/sqlite/schema";
import type { Observation } from "../db/sqlite/observations";
import { normalizePath } from "../util/path";

interface PatternCandidate {
  pattern_type: string;
  description: string;
  examples: string;
}

export function detectPatterns(observations: Observation[], projectPath: string): void {
  const db = getDb();
  const candidates = analyzeObservations(observations, projectPath);

  for (const candidate of candidates) {
    // Check if this pattern already exists
    const existing = db.prepare(`
      SELECT id, frequency FROM patterns
      WHERE project_path = ? AND pattern_type = ? AND description = ?
    `).get(projectPath, candidate.pattern_type, candidate.description) as any;

    if (existing) {
      // Update frequency
      db.prepare(`
        UPDATE patterns SET frequency = frequency + 1, last_seen = datetime('now'),
        examples = ? WHERE id = ?
      `).run(candidate.examples, existing.id);
    } else {
      // Insert new pattern
      db.prepare(`
        INSERT INTO patterns (project_path, pattern_type, description, frequency, examples)
        VALUES (?, ?, ?, 1, ?)
      `).run(projectPath, candidate.pattern_type, candidate.description, candidate.examples);
    }
  }
}

function analyzeObservations(observations: Observation[], projectPath: string): PatternCandidate[] {
  const patterns: PatternCandidate[] = [];
  const db = getDb();

  // Pattern 1: Tool usage patterns
  const toolCounts = new Map<string, number>();
  for (const obs of observations) {
    if (obs.tool_name) {
      toolCounts.set(obs.tool_name, (toolCounts.get(obs.tool_name) || 0) + 1);
    }
  }

  const dominantTool = [...toolCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (dominantTool && dominantTool[1] >= 5) {
    // Description must be stable so the (project_path, pattern_type, description)
    // upsert key matches across sessions — otherwise every session with a
    // different count inserts a fresh row ("Heavily uses Bash (7 times...)" vs
    // "(32 times...)" both showing in the same context block).
    patterns.push({
      pattern_type: "tool_preference",
      description: `Heavily uses ${dominantTool[0]}`,
      examples: `Last session: ${dominantTool[1]}/${observations.length} actions`,
    });
  }

  // Pattern 2: Work type patterns (from historical data)
  const typeCounts = new Map<string, number>();
  for (const obs of observations) {
    typeCounts.set(obs.type, (typeCounts.get(obs.type) || 0) + 1);
  }

  const dominantType = [...typeCounts.entries()].sort((a, b) => b[1] - a[1])[0];
  if (dominantType && dominantType[1] >= 3) {
    patterns.push({
      pattern_type: "work_focus",
      description: `Sessions focused on ${dominantType[0]}`,
      examples: observations.filter(o => o.type === dominantType[0]).map(o => o.summary.slice(0, 60)).slice(0, 3).join("; "),
    });
  }

  // Pattern 3: File hotspots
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

  const hotFiles = [...fileCounts.entries()].filter(([, c]) => c >= 3).sort((a, b) => b[1] - a[1]);
  if (hotFiles.length > 0) {
    patterns.push({
      pattern_type: "file_hotspot",
      description: `Frequently modifies: ${hotFiles.slice(0, 3).map(([f]) => f.split(/[/\\]/).pop()).join(", ")}`,
      examples: hotFiles.map(([f, c]) => `${f} (${c}x)`).join("; "),
    });
  }

  // Pattern 4: Testing pattern detection
  const hasTests = observations.some(o => o.type === "test");
  const hasBugFix = observations.some(o => o.type === "bug_fix");
  const hasNewFeature = observations.some(o => o.type === "new_feature");

  if (hasBugFix && hasTests) {
    const bugFixIdx = observations.findIndex(o => o.type === "bug_fix");
    const testIdx = observations.findIndex(o => o.type === "test");
    if (testIdx > bugFixIdx) {
      patterns.push({
        pattern_type: "workflow",
        description: "Writes tests after fixing bugs (fix-then-test pattern)",
        examples: "",
      });
    } else {
      patterns.push({
        pattern_type: "workflow",
        description: "Writes tests before fixing bugs (TDD pattern)",
        examples: "",
      });
    }
  }

  // Pattern 5: Time-of-day pattern (from historical)
  try {
    const hourRows = db.prepare(`
      SELECT CAST(strftime('%H', started_at) AS INTEGER) as hour, COUNT(*) as c
      FROM sessions WHERE project_path = ?
      GROUP BY hour ORDER BY c DESC LIMIT 3
    `).all(projectPath) as Array<{ hour: number; c: number }>;

    if (hourRows.length > 0 && hourRows[0].c >= 3) {
      const peakHour = hourRows[0].hour;
      const period = peakHour < 12 ? "morning" : peakHour < 18 ? "afternoon" : "evening";
      patterns.push({
        pattern_type: "schedule",
        description: `Most active in the ${period} (around ${peakHour}:00)`,
        examples: hourRows.map(h => `${h.hour}:00 (${h.c} sessions)`).join(", "),
      });
    }
  } catch {
    // Historical data not available yet
  }

  return patterns;
}

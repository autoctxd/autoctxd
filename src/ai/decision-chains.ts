// Detects cross-session decision chains like "switched A → B" then later "replaced B → C".
// Writes them into the patterns table as type 'decision_chain' for surfacing in the dashboard.

import { getDb } from "../db/sqlite/schema";

interface DecisionNode {
  id: number;
  title: string;
  decision_text: string;
  created_at: string;
}

export function detectDecisionChains(projectPath: string): void {
  const db = getDb();

  const decisions = db.prepare(`
    SELECT id, title, decision_text, created_at
    FROM decisions
    WHERE project_path = ?
    ORDER BY created_at ASC
  `).all(projectPath) as DecisionNode[];

  if (decisions.length < 2) return;

  // Extract { from, to } tuples from each decision
  const tuples = decisions
    .map(d => ({ d, tuple: extractTransition(d.decision_text + " " + d.title) }))
    .filter(x => x.tuple !== null) as Array<{ d: DecisionNode; tuple: { from: string; to: string } }>;

  // Build chains: if A→B exists and later B→C exists, record A→B→C
  const chains: string[][] = [];
  for (let i = 0; i < tuples.length; i++) {
    const chain = [tuples[i].tuple.from, tuples[i].tuple.to];
    let current = tuples[i].tuple.to;
    for (let j = i + 1; j < tuples.length; j++) {
      if (normalize(tuples[j].tuple.from) === normalize(current)) {
        chain.push(tuples[j].tuple.to);
        current = tuples[j].tuple.to;
      }
    }
    if (chain.length >= 3) {
      chains.push(chain);
    }
  }

  // Deduplicate chains by their stringified form
  const seen = new Set<string>();
  for (const chain of chains) {
    const description = chain.join(" → ");
    if (seen.has(description)) continue;
    seen.add(description);

    const existing = db.prepare(`
      SELECT id, frequency FROM patterns
      WHERE project_path = ? AND pattern_type = 'decision_chain' AND description = ?
    `).get(projectPath, description) as any;

    if (existing) {
      db.prepare(`
        UPDATE patterns SET frequency = frequency + 1, last_seen = datetime('now') WHERE id = ?
      `).run(existing.id);
    } else {
      db.prepare(`
        INSERT INTO patterns (project_path, pattern_type, description, frequency, examples)
        VALUES (?, 'decision_chain', ?, 1, ?)
      `).run(projectPath, description, `Chain spans ${chain.length} decisions`);
    }
  }
}

const TRANSITION_PATTERNS = [
  /(?:switched|migrated)\s+(?:from\s+)?([\w\-/@.]+?)\s+to\s+([\w\-/@.]+)/i,
  /replaced\s+([\w\-/@.]+?)\s+with\s+([\w\-/@.]+)/i,
  /chose\s+([\w\-/@.]+?)\s+over\s+([\w\-/@.]+)/i,
  /([\w\-/@.]+?)\s+(?:instead\s+of|rather\s+than)\s+([\w\-/@.]+)/i,
  // Dependency add: from nothing to pkg
  /(?:npm|bun|pnpm|yarn|pip|cargo)\s+(?:install|add|i)\s+([@\w\-/\.]+)/i,
];

function extractTransition(text: string): { from: string; to: string } | null {
  // Dependency decisions: "from" is implicit (no prior choice)
  const depMatch = text.match(TRANSITION_PATTERNS[4]);
  if (depMatch) {
    return { from: "∅", to: depMatch[1] };
  }

  for (let i = 0; i < 4; i++) {
    const m = text.match(TRANSITION_PATTERNS[i]);
    if (m) {
      // Pattern 3 is "X instead of Y" — X is chosen, Y is rejected
      if (i === 3) return { from: m[2], to: m[1] };
      return { from: m[1], to: m[2] };
    }
  }
  return null;
}

function normalize(s: string): string {
  return s.toLowerCase().replace(/[^a-z0-9]/g, "");
}

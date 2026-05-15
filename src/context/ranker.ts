// Ranks context items by relevance to prioritize what gets injected

import type { Decision } from "../db/sqlite/decisions";
import type { Summary } from "../db/sqlite/summaries";

interface RankedItem {
  type: "decision" | "summary" | "pattern";
  text: string;
  score: number;
  metadata: Record<string, any>;
}

export function rankContextItems(
  decisions: Decision[],
  summaries: Summary[],
  patterns: Array<{ pattern_type: string; description: string; frequency?: number }>,
  tokenBudget = 800
): RankedItem[] {
  const items: RankedItem[] = [];

  // Decisions always get high priority (never compressed)
  for (const d of decisions) {
    const recency = getRecencyScore(d.created_at);
    items.push({
      type: "decision",
      text: `${d.title}: ${d.decision_text}`,
      score: 10 + recency, // Base 10 for decisions
      metadata: d,
    });
  }

  // Summaries scored by recency and level
  for (const s of summaries) {
    const recency = getRecencyScore(s.created_at);
    const levelBonus = s.level === 2 ? 2 : s.level === 3 ? 3 : 0;
    items.push({
      type: "summary",
      text: s.text,
      score: 5 + recency + levelBonus,
      metadata: s,
    });
  }

  // Patterns scored by frequency
  for (const p of patterns) {
    items.push({
      type: "pattern",
      text: p.description,
      score: 3 + Math.min(5, (p.frequency || 1) / 2),
      metadata: p,
    });
  }

  // Sort by score descending
  items.sort((a, b) => b.score - a.score);

  // Trim to fit token budget (rough estimate: 4 chars per token)
  let totalChars = 0;
  const result: RankedItem[] = [];
  for (const item of items) {
    const itemChars = item.text.length + 50; // 50 for formatting overhead
    if (totalChars + itemChars > tokenBudget * 4) break;
    totalChars += itemChars;
    result.push(item);
  }

  return result;
}

function getRecencyScore(dateStr?: string): number {
  if (!dateStr) return 0;
  try {
    const ageMs = Date.now() - new Date(dateStr).getTime();
    const ageDays = ageMs / (1000 * 60 * 60 * 24);
    if (ageDays < 1) return 5;
    if (ageDays < 3) return 4;
    if (ageDays < 7) return 3;
    if (ageDays < 14) return 2;
    if (ageDays < 30) return 1;
    return 0;
  } catch {
    return 0;
  }
}

// Adaptive ranker: the same base ranker, but adjusts scores using accumulated
// user feedback. Items marked irrelevant get suppressed; items marked useful
// get amplified. This is what makes autoctxd learn over time.

import { getScoreDeltas } from "../db/sqlite/feedback";

export interface RankableItem {
  type: "decision" | "observation" | "summary" | "pattern" | "unfinished";
  id: string | number;
  text: string;
  baseScore: number;
}

export interface RankedItem extends RankableItem {
  finalScore: number;
  feedbackDelta: number;
  suppressed: boolean;
}

const SUPPRESSION_THRESHOLD = -4;

export function adaptiveRank(
  items: RankableItem[],
  projectPath?: string
): RankedItem[] {
  const deltas = getScoreDeltas(projectPath);
  const globalDeltas = projectPath ? getScoreDeltas() : new Map();

  const ranked: RankedItem[] = items.map(item => {
    const key = `${item.type}:${item.id}`;
    const projectDelta = deltas.get(key) || 0;
    const globalDelta = globalDeltas.get(key) || 0;
    // Project-specific feedback weighs 2x vs cross-project
    const totalDelta = projectDelta * 2 + globalDelta;
    const finalScore = item.baseScore + totalDelta;

    return {
      ...item,
      finalScore,
      feedbackDelta: totalDelta,
      suppressed: totalDelta <= SUPPRESSION_THRESHOLD,
    };
  });

  return ranked
    .filter(r => !r.suppressed)
    .sort((a, b) => b.finalScore - a.finalScore);
}

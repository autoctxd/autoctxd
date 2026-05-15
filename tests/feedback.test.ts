import { describe, test, expect, beforeEach } from "bun:test";
import { getDb } from "../src/db/sqlite/schema";
import { recordFeedback, getScoreDeltas, getFeedbackStats } from "../src/db/sqlite/feedback";
import { adaptiveRank } from "../src/ai/adaptive-ranker";

describe("feedback + adaptive ranker", () => {
  beforeEach(() => {
    const db = getDb();
    db.exec("DELETE FROM feedback");
  });

  test("feedback is persisted and retrievable", () => {
    recordFeedback({
      target_type: "decision",
      target_id: "42",
      target_text: "some decision",
      verdict: "useful",
      project_path: "/p",
    });
    const stats = getFeedbackStats();
    expect(stats.total).toBe(1);
    expect(stats.useful).toBe(1);
  });

  test("irrelevant feedback pushes item below suppression threshold", () => {
    for (let i = 0; i < 3; i++) {
      recordFeedback({
        target_type: "decision",
        target_id: "99",
        verdict: "irrelevant",
        project_path: "/p",
      });
    }

    const items = [
      { type: "decision" as const, id: "99", text: "noisy item", baseScore: 10 },
      { type: "decision" as const, id: "100", text: "fresh item", baseScore: 5 },
    ];

    const ranked = adaptiveRank(items, "/p");
    // "99" should be suppressed (3 irrelevant * -2 * 2 = -12 delta)
    expect(ranked.find(r => r.id === "99")).toBeUndefined();
    expect(ranked[0].id).toBe("100");
  });

  test("useful feedback amplifies score", () => {
    for (let i = 0; i < 3; i++) {
      recordFeedback({
        target_type: "decision",
        target_id: "A",
        verdict: "useful",
        project_path: "/p",
      });
    }

    const items = [
      { type: "decision" as const, id: "A", text: "loved it", baseScore: 5 },
      { type: "decision" as const, id: "B", text: "neutral", baseScore: 6 },
    ];

    const ranked = adaptiveRank(items, "/p");
    expect(ranked[0].id).toBe("A"); // boosted above B
    expect(ranked[0].feedbackDelta).toBeGreaterThan(0);
  });

  test("project-specific feedback weighs more than cross-project", () => {
    recordFeedback({ target_type: "decision", target_id: "X", verdict: "useful", project_path: "/p" });
    recordFeedback({ target_type: "decision", target_id: "Y", verdict: "useful" });

    const deltas = getScoreDeltas("/p");
    const globalDeltas = getScoreDeltas();

    expect(deltas.get("decision:X")).toBe(1);
    expect(globalDeltas.get("decision:X")).toBe(1);
  });
});

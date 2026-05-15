import { describe, test, expect } from "bun:test";
import { compressSession } from "../src/ai/compressor";
import type { Observation } from "../src/db/sqlite/observations";

function mkObs(over: Partial<Observation>): Observation {
  return {
    session_id: "test",
    type: "other",
    summary: "test",
    importance_score: 5,
    ...over,
  };
}

describe("compressSession", () => {
  test("generates text with project name", () => {
    const result = compressSession([mkObs({ summary: "did stuff" })], "/my/project");
    expect(result.text).toContain("project:");
    expect(result.text).toContain("1 actions");
  });

  test("reflects work focus from observation types", () => {
    const obs = [
      mkObs({ type: "bug_fix", summary: "fixed login crash", importance_score: 9 }),
      mkObs({ type: "refactor", summary: "extracted handler", importance_score: 6 }),
    ];
    const result = compressSession(obs, "/p");
    expect(result.text).toContain("Bug fixing");
    expect(result.text).toContain("fixed login crash");
  });

  test("extracts decisions into separate section", () => {
    const obs = [
      mkObs({ type: "decision", summary: "chose postgres over mysql" }),
      mkObs({ type: "other", summary: "regular edit" }),
    ];
    const result = compressSession(obs);
    expect(result.decisionsDetected.length).toBe(1);
    expect(result.text).toContain("Decisions:");
  });

  test("extracts unfinished items from blocked observations", () => {
    const obs = [
      mkObs({ type: "blocked", summary: "cors config blocking login" }),
    ];
    const result = compressSession(obs);
    expect(result.unfinished.length).toBe(1);
    expect(result.text).toContain("Blocked:");
  });

  test("computes hot files from file_paths", () => {
    const obs = [
      mkObs({ file_paths: "src/auth.ts" }),
      mkObs({ file_paths: "src/auth.ts" }),
      mkObs({ file_paths: "src/auth.ts, src/user.ts" }),
    ];
    const result = compressSession(obs);
    expect(result.keyFiles[0]).toBe("src/auth.ts");
  });

  test("includes high-importance observations in summary", () => {
    const obs = [
      mkObs({ summary: "trivial change", importance_score: 2 }),
      mkObs({ summary: "critical auth fix", importance_score: 9 }),
    ];
    const result = compressSession(obs);
    expect(result.text).toContain("critical auth fix");
  });
});

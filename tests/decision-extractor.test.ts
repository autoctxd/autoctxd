import { describe, test, expect } from "bun:test";
import { extractDecisionsFromObservations } from "../src/ai/decision-extractor";
import type { Observation } from "../src/db/sqlite/observations";
import { getDb } from "../src/db/sqlite/schema";
import { insertDecision, getDecisionsByProject } from "../src/db/sqlite/decisions";

function mkObs(over: Partial<Observation>): Observation {
  return {
    session_id: "test",
    type: "other",
    summary: "",
    ...over,
  };
}

describe("extractDecisionsFromObservations", () => {
  test("detects dependency decisions from bun add", () => {
    const obs = [mkObs({ summary: "Ran: bun add zod" })];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(1);
    expect(decisions[0].title).toContain("zod");
    expect(decisions[0].title).toContain("bun");
  });

  test("detects npm install as decision", () => {
    const obs = [mkObs({ summary: "Ran: npm install express" })];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions[0].title).toContain("express");
  });

  test("deduplicates same package installed twice", () => {
    const obs = [
      mkObs({ summary: "Ran: bun add zod" }),
      mkObs({ summary: "Ran: bun add zod" }),
    ];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(1);
  });

  test("extracts 'chose X over Y' pattern", () => {
    const obs = [
      mkObs({ type: "decision", summary: "chose Redis over Memcached because of persistence" }),
    ];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(1);
    expect(decisions[0].alternatives).toContain("Memcached");
    expect(decisions[0].rationale).toContain("persistence");
  });

  test("non-decision observations are skipped", () => {
    const obs = [
      mkObs({ type: "refactor", summary: "refactored user service" }),
    ];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(0);
  });

  test("agent-spawn observations classified as decision (legacy data) are filtered out", () => {
    // Even if a stale row in the DB has type='decision' on a "Spawned agent:" summary,
    // it must not surface as an architectural decision.
    const obs = [
      mkObs({ type: "decision", summary: "Spawned agent: Explore autoctxd repo — review architecture" }),
    ];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(0);
  });

  test("decision observations without a real decision pattern are filtered out", () => {
    // Keyword scoring sometimes promotes things to type=decision that aren't.
    // Only summaries matching DECISION_PATTERNS (chose/switched/migrated/...) pass.
    const obs = [
      mkObs({ type: "decision", summary: "Edited src/foo.ts: this is the architecture for X" }),
    ];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(0);
  });

  test("rejects npm install when package is generic word", () => {
    const obs = [
      mkObs({ summary: "Monitor: npm install output progress" }),
    ];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(0);
  });

  test("rejects npm install in monitor commands", () => {
    const obs = [
      mkObs({ summary: 'Monitor: {"command":"until [ -f node_modules/.bin/tsx ] || npm install output"}' }),
    ];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(0);
  });

  test("rejects 'npm install tsx' bare token in noise", () => {
    const obs = [
      mkObs({ summary: "until npm install tsx finishes" }),
    ];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(0);
  });

  test("accepts real npm install of scoped package", () => {
    const obs = [mkObs({ summary: "npm install @supabase/supabase-js" })];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(1);
    expect(decisions[0].title).toContain("@supabase/supabase-js");
  });

  test("accepts real bun add of dashed package", () => {
    const obs = [mkObs({ summary: "Bash: bun add simple-git" })];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(1);
    expect(decisions[0].title).toContain("simple-git");
  });

  test("accepts dotted package like better-sqlite3", () => {
    const obs = [mkObs({ summary: "Ran: bun add better-sqlite3" })];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(1);
    expect(decisions[0].title).toContain("better-sqlite3");
  });

  test("rejects numeric-only token", () => {
    const obs = [mkObs({ summary: "npm install 1.2.3" })];
    const decisions = extractDecisionsFromObservations(obs, "/p");
    expect(decisions.length).toBe(0);
  });
});

describe("decision dedup at DB level", () => {
  test("does not insert duplicate decision across sessions", () => {
    // Use a project_path unique to this test so we don't collide with
    // anything seeded by other tests in the same DB.
    const project = `/test/dedup-${Date.now()}-${Math.random()}`;

    const obs1 = [mkObs({ summary: "Ran: bun add zod" })];
    const decisions1 = extractDecisionsFromObservations(obs1, project);
    expect(decisions1.length).toBe(1);
    for (const d of decisions1) insertDecision(d);

    // Second session re-discovers the same dep — extractor still returns it
    // (it doesn't query the DB), but insertDecision must de-dup at write.
    const obs2 = [mkObs({ summary: "Ran: bun add zod" })];
    const decisions2 = extractDecisionsFromObservations(obs2, project);
    expect(decisions2.length).toBe(1);
    for (const d of decisions2) insertDecision(d);

    const all = getDecisionsByProject(project);
    expect(all.length).toBe(1);
  });

  test("different titles for same project still both persisted", () => {
    const project = `/test/multi-${Date.now()}-${Math.random()}`;

    insertDecision({ project_path: project, title: "Added bun dep: zod", decision_text: "x" });
    insertDecision({ project_path: project, title: "Added bun dep: hono", decision_text: "x" });

    const all = getDecisionsByProject(project);
    expect(all.length).toBe(2);
  });
});

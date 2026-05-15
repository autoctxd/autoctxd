import { describe, test, expect, beforeEach } from "bun:test";
import { getDb, closeDb } from "../src/db/sqlite/schema";
import { insertDecision } from "../src/db/sqlite/decisions";
import { detectDecisionChains } from "../src/ai/decision-chains";

describe("decision-chains", () => {
  beforeEach(() => {
    const db = getDb();
    db.exec("DELETE FROM decisions");
    db.exec("DELETE FROM patterns");
  });

  test("detects A→B→C chain across decisions", () => {
    insertDecision({
      project_path: "/proj",
      title: "MySQL to Postgres",
      decision_text: "migrated from mysql to postgres for jsonb support",
    });
    insertDecision({
      project_path: "/proj",
      title: "Postgres to SQLite",
      decision_text: "switched from postgres to sqlite for local-first",
    });

    detectDecisionChains("/proj");

    const db = getDb();
    const chains = db.prepare(
      "SELECT * FROM patterns WHERE project_path = ? AND pattern_type = 'decision_chain'"
    ).all("/proj") as any[];

    expect(chains.length).toBeGreaterThan(0);
    expect(chains[0].description).toContain("mysql");
    expect(chains[0].description).toContain("postgres");
    expect(chains[0].description).toContain("sqlite");
  });

  test("no chain when only one decision", () => {
    insertDecision({
      project_path: "/p",
      title: "single",
      decision_text: "chose redis over memcached",
    });

    detectDecisionChains("/p");

    const db = getDb();
    const chains = db.prepare(
      "SELECT * FROM patterns WHERE pattern_type = 'decision_chain'"
    ).all() as any[];

    expect(chains.length).toBe(0);
  });
});

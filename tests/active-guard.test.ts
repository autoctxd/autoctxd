import { describe, test, expect, beforeEach } from "bun:test";
import { getDb } from "../src/db/sqlite/schema";
import { insertDecision } from "../src/db/sqlite/decisions";
import { checkIntent } from "../src/ai/active-guard";

describe("active-guard", () => {
  beforeEach(() => {
    const db = getDb();
    db.exec("DELETE FROM decisions");
  });

  test("warns when intent mentions rejected alternative", () => {
    insertDecision({
      project_path: "/p",
      title: "Chose Redis over Memcached",
      decision_text: "Chose redis for caching",
      alternatives: "memcached",
    });

    const warnings = checkIntent("/p", "Let's add memcached for session storage");
    expect(warnings.length).toBeGreaterThanOrEqual(1);
    expect(warnings[0].decision.title).toContain("Redis");
  });

  test("warns when migrating back to old tech", () => {
    insertDecision({
      project_path: "/p",
      title: "Migrated to iron-session",
      decision_text: "migrated from JWT to iron-session for cookie-based auth",
    });

    const warnings = checkIntent("/p", "Let me switch this to JWT authentication");
    expect(warnings.length).toBeGreaterThanOrEqual(1);
  });

  test("warns when installing competing dep in same category", () => {
    insertDecision({
      project_path: "/p",
      title: "Added bun dep: hono",
      decision_text: "Ran: bun add hono",
    });

    const warnings = checkIntent("/p", "Ran: bun add express");
    expect(warnings.length).toBeGreaterThanOrEqual(1);
  });

  test("does not warn on unrelated actions", () => {
    insertDecision({
      project_path: "/p",
      title: "Chose Redis over Memcached",
      decision_text: "chose redis for caching",
      alternatives: "memcached",
    });

    const warnings = checkIntent("/p", "Add error logging to user service");
    expect(warnings.length).toBe(0);
  });
});

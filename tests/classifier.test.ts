import { describe, test, expect } from "bun:test";
import { classifyObservation, extractFilePaths } from "../src/ai/classifier";

describe("classifier: keyword patterns", () => {
  test("detects bug_fix from summary", () => {
    const r = classifyObservation("Edit", "Fixed null reference crash in auth handler", ["src/auth.ts"]);
    expect(r.type).toBe("bug_fix");
    expect(r.importance).toBeGreaterThanOrEqual(8); // boosted by auth file
  });

  test("detects new_feature", () => {
    const r = classifyObservation("Write", "Implement new payment endpoint", ["src/api/payment.ts"]);
    expect(r.type).toBe("new_feature");
  });

  test("detects decision with high importance", () => {
    const r = classifyObservation("Edit", "Chose Redis over Memcached for caching", []);
    expect(r.type).toBe("decision");
    expect(r.importance).toBeGreaterThanOrEqual(8);
  });

  test("detects refactor", () => {
    const r = classifyObservation("Edit", "Refactored auth middleware to extract session logic", ["src/auth.ts"]);
    expect(r.type).toBe("refactor");
  });

  test("detects test", () => {
    const r = classifyObservation("Write", "Added test coverage for the login flow", ["src/auth.test.ts"]);
    expect(r.type).toBe("test");
  });

  test("detects blocked", () => {
    const r = classifyObservation("Bash", "Blocked on CORS config, added TODO", []);
    expect(r.type).toBe("blocked");
  });
});

describe("classifier: fallback heuristics", () => {
  test("test file path triggers test type when no keyword", () => {
    const r = classifyObservation("Edit", "Edited file", ["src/user.test.ts"]);
    expect(r.type).toBe("test");
  });

  test("package.json triggers config", () => {
    const r = classifyObservation("Edit", "Edited file", ["/my-app/package.json"]);
    expect(r.type).toBe("config");
  });

  test("bun add triggers stack decision", () => {
    const r = classifyObservation("Bash", "Ran: bun add zod", []);
    expect(r.type).toBe("decision");
    expect(r.importance).toBeGreaterThanOrEqual(8);
  });

  test("Write of new .ts file is new_feature", () => {
    const r = classifyObservation("Write", "Wrote /app/src/user.ts (1024 chars)", ["/app/src/user.ts"]);
    expect(r.type).toBe("new_feature");
  });

  test("Edit of .ts file defaults to refactor", () => {
    const r = classifyObservation("Edit", "Edited some stuff", ["/app/src/user.ts"]);
    expect(r.type).toBe("refactor");
  });

  test("WebSearch classified as research", () => {
    const r = classifyObservation("WebSearch", "WebSearch: rust borrow checker", []);
    expect(r.type).toBe("research");
  });

  test("unknown falls back to other", () => {
    const r = classifyObservation("Unknown", "qwerty", []);
    expect(r.type).toBe("other");
  });

  test("Agent tool is never classified as decision, even when prompt contains decision keywords", () => {
    // Real-world bug: Agent prompts like "explore architectural decisions made over time"
    // were leaking into the architectural-decisions feed. Spawning an agent is research.
    const r = classifyObservation(
      "Agent",
      "Spawned agent: Explore autoctxd repo — Look at architectural decisions made over time, what was chosen and migrated to",
      []
    );
    expect(r.type).toBe("research");
  });
});

describe("classifier: meta-tool filtering", () => {
  test("Monitor tool calls are marked low importance", () => {
    const r = classifyObservation("Monitor", '{"command":"tail -f run.log"}', []);
    expect(r.importance).toBe(1);
    expect(r.type).toBe("other");
  });

  test("ToolSearch is marked low importance", () => {
    const r = classifyObservation("ToolSearch", "select:Read,Edit", []);
    expect(r.importance).toBe(1);
  });

  test("TodoWrite is marked low importance", () => {
    const r = classifyObservation("TodoWrite", "Updated todos", []);
    expect(r.importance).toBe(1);
  });

  test("Bash summary that wraps Monitor payload is also low importance", () => {
    const r = classifyObservation("Bash", 'Monitor: {"command":"tail -f"}', []);
    expect(r.importance).toBe(1);
  });

  test("real Bash command is NOT swept up by the meta filter", () => {
    const r = classifyObservation("Bash", "Fixed null reference crash in auth handler", []);
    expect(r.type).toBe("bug_fix");
    expect(r.importance).toBeGreaterThan(1);
  });
});

describe("classifier: Bash exploration heuristics", () => {
  test("Bash 'List src directory' is classified as research, low importance", () => {
    const r = classifyObservation("Bash", "List src directory", []);
    expect(r.type).toBe("research");
    expect(r.importance).toBeLessThanOrEqual(3);
  });

  test("Bash 'Check task output' is research", () => {
    const r = classifyObservation("Bash", "Check task output", []);
    expect(r.type).toBe("research");
  });

  test("Bash 'git status' is research, not config or deploy", () => {
    const r = classifyObservation("Bash", "git status", []);
    expect(r.type).toBe("research");
  });

  test("Bash 'git log' is research", () => {
    const r = classifyObservation("Bash", "git log --oneline -20", []);
    expect(r.type).toBe("research");
  });

  test("Bash 'git push' stays as deploy", () => {
    const r = classifyObservation("Bash", "git push origin main", []);
    expect(r.type).toBe("deploy");
  });

  test("PowerShell list commands are research too", () => {
    const r = classifyObservation("PowerShell", "List directory contents", []);
    expect(r.type).toBe("research");
  });
});

describe("classifier: importance adjustments", () => {
  test("critical files boost importance", () => {
    const normal = classifyObservation("Edit", "Fixed bug", ["src/util.ts"]);
    const critical = classifyObservation("Edit", "Fixed bug", ["src/auth/session.ts"]);
    expect(critical.importance).toBeGreaterThan(normal.importance);
  });

  test("markdown-only demotes importance", () => {
    const mdOnly = classifyObservation("Edit", "Implement new feature", ["README.md"]);
    expect(mdOnly.importance).toBeLessThanOrEqual(7);
  });
});

describe("extractFilePaths", () => {
  test("extracts Unix paths", () => {
    const paths = extractFilePaths("Modified /src/api/users.ts and /tests/auth.test.ts");
    expect(paths.length).toBeGreaterThanOrEqual(2);
  });

  test("extracts Windows paths", () => {
    const paths = extractFilePaths("Modified C:\\app\\src\\user.ts");
    expect(paths.length).toBeGreaterThanOrEqual(1);
  });

  test("returns empty when no paths", () => {
    const paths = extractFilePaths("Just some text with no file references");
    expect(paths.length).toBe(0);
  });
});

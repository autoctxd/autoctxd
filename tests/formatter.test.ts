import { describe, test, expect } from "bun:test";
import { formatContextBlock } from "../src/context/formatter";

describe("formatContextBlock: session banner branding", () => {
  test("banner contains AUTOCTXD (not legacy CLAUDE-CTX placeholder)", () => {
    const out = formatContextBlock({
      projectPath: "/tmp/example",
      recentSessions: [],
      recentSummaries: [],
      decisions: [],
    });

    expect(out).toContain("AUTOCTXD: SESSION CONTEXT");
    expect(out).not.toContain("CLAUDE-CTX: SESSION CONTEXT");
  });
});

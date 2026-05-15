import { describe, test, expect } from "bun:test";
import { normalizePath, normalizePaths } from "../src/util/path";

describe("normalizePath", () => {
  test("Windows backslash absolute → forward-slash, lowercase drive", () => {
    expect(normalizePath("C:\\Users\\Eliel\\.claude\\autoctxd\\README.md"))
      .toBe("c:/Users/Eliel/.claude/autoctxd/README.md");
  });

  test("Windows forward-slash absolute is normalized identically", () => {
    expect(normalizePath("C:/Users/Eliel/foo.ts"))
      .toBe("c:/Users/Eliel/foo.ts");
  });

  test("MSYS / Git Bash style /c/ → c:/", () => {
    expect(normalizePath("/c/Users/Eliel/.claude"))
      .toBe("c:/Users/Eliel/.claude");
  });

  test("Cygwin /cygdrive/c/ → c:/", () => {
    expect(normalizePath("/cygdrive/c/Users/Eliel/foo"))
      .toBe("c:/Users/Eliel/foo");
  });

  test("POSIX absolute path is left in forward-slash form", () => {
    expect(normalizePath("/home/eliel/project/src/index.ts"))
      .toBe("/home/eliel/project/src/index.ts");
  });

  test("strips surrounding quotes", () => {
    expect(normalizePath('"C:\\Program Files\\foo.exe"'))
      .toBe("c:/Program Files/foo.exe");
  });

  test("the same Windows file in three styles dedupes to one entry", () => {
    const out = normalizePaths([
      "C:\\Users\\Eliel\\.claude\\autoctxd\\README.md",
      "/c/Users/Eliel/.claude/autoctxd/README.md",
      "C:/Users/Eliel/.claude/autoctxd/README.md",
    ]);
    expect(out.length).toBe(1);
    expect(out[0]).toBe("c:/Users/Eliel/.claude/autoctxd/README.md");
  });
});

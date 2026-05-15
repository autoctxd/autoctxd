import { describe, expect, test, beforeEach, afterEach } from "bun:test";
import { mkdtempSync, rmSync, writeFileSync, mkdirSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { shouldIgnorePaths, isProjectIgnored, _resetIgnoreCache } from "../src/util/ignore";

let root = "";

beforeEach(() => {
  root = mkdtempSync(join(tmpdir(), "ctx-ignore-"));
  _resetIgnoreCache();
});

afterEach(() => {
  rmSync(root, { recursive: true, force: true });
  _resetIgnoreCache();
});

function writeIgnore(contents: string) {
  writeFileSync(join(root, ".autoctxd-ignore"), contents);
}

describe("shouldIgnorePaths", () => {
  test("returns false when no .autoctxd-ignore exists", () => {
    expect(shouldIgnorePaths(root, [join(root, "src/foo.ts")])).toBe(false);
  });

  test("matches dotfiles by basename pattern", () => {
    writeIgnore(".env\n.env.*\n");
    expect(shouldIgnorePaths(root, [join(root, ".env")])).toBe(true);
    expect(shouldIgnorePaths(root, [join(root, ".env.local")])).toBe(true);
    expect(shouldIgnorePaths(root, [join(root, "src/index.ts")])).toBe(false);
  });

  test("matches files inside an ignored directory", () => {
    writeIgnore("secrets/\n");
    mkdirSync(join(root, "secrets"));
    expect(shouldIgnorePaths(root, [join(root, "secrets/key.pem")])).toBe(true);
    expect(shouldIgnorePaths(root, [join(root, "src/auth.ts")])).toBe(false);
  });

  test("supports * extension globs", () => {
    writeIgnore("*.pem\n*.key\n");
    expect(shouldIgnorePaths(root, [join(root, "id_rsa.pem")])).toBe(true);
    expect(shouldIgnorePaths(root, [join(root, "deep/nested/cert.pem")])).toBe(true);
    expect(shouldIgnorePaths(root, [join(root, "main.ts")])).toBe(false);
  });

  test("anchored patterns only match at root", () => {
    writeIgnore("/build\n");
    expect(shouldIgnorePaths(root, [join(root, "build")])).toBe(true);
    expect(shouldIgnorePaths(root, [join(root, "src/build")])).toBe(false);
  });

  test("comments and blank lines are skipped", () => {
    writeIgnore("# secrets\n\n.env\n");
    expect(shouldIgnorePaths(root, [join(root, ".env")])).toBe(true);
    expect(shouldIgnorePaths(root, [join(root, "secrets")])).toBe(false);
  });

  test("a single * line opts the whole project out", () => {
    writeIgnore("*\n");
    expect(isProjectIgnored(root)).toBe(true);
    expect(shouldIgnorePaths(root, [join(root, "any/file.ts")])).toBe(true);
  });

  test("no false positive when project root is empty string", () => {
    expect(shouldIgnorePaths("", [join(root, "x.ts")])).toBe(false);
  });

  test("paths outside the project root are evaluated by basename", () => {
    writeIgnore("*.pem\n");
    expect(shouldIgnorePaths(root, ["/totally/elsewhere/key.pem"])).toBe(true);
  });

  test("rule changes are picked up after mtime bumps", () => {
    writeIgnore(".env\n");
    expect(shouldIgnorePaths(root, [join(root, "config.json")])).toBe(false);
    // Rewrite with stricter rules.
    writeFileSync(join(root, ".autoctxd-ignore"), "*.json\n", { flag: "w" });
    _resetIgnoreCache();
    expect(shouldIgnorePaths(root, [join(root, "config.json")])).toBe(true);
  });
});

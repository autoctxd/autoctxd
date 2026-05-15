// .autoctxd-ignore — opt-out mechanism for sensitive projects.
//
// If a project root contains a .autoctxd-ignore file, observations whose
// project path or any captured file path matches a pattern in that file are
// dropped before being written to the database.
//
// Pattern syntax is a strict subset of .gitignore — enough to be useful, simple
// enough to keep zero-dependency:
//   - blank lines and lines starting with # are ignored
//   - leading "/" anchors to the project root
//   - trailing "/" matches directories (and everything inside them)
//   - "*" matches any run of characters except "/"
//   - "**" matches any run of characters including "/"
//   - "?" matches a single character except "/"
//   - patterns without a "/" match any segment of the path (basename match)
//
// Negation ("!pattern") is intentionally not supported — keep the model simple.

import { existsSync, readFileSync, statSync } from "node:fs";
import { join, relative, sep } from "node:path";

interface CompiledRule {
  pattern: string;
  regex: RegExp;
  dirOnly: boolean;
  anchored: boolean;
}

interface CachedIgnore {
  mtimeMs: number;
  rules: CompiledRule[];
}

const cache = new Map<string, CachedIgnore | null>();

function patternToRegex(pattern: string): RegExp {
  let re = "";
  for (let i = 0; i < pattern.length; i++) {
    const c = pattern[i];
    if (c === "*") {
      if (pattern[i + 1] === "*") {
        re += ".*";
        i++;
      } else {
        re += "[^/]*";
      }
    } else if (c === "?") {
      re += "[^/]";
    } else if (/[.+^$(){}|[\]\\]/.test(c)) {
      re += "\\" + c;
    } else {
      re += c;
    }
  }
  return new RegExp("^" + re + "$");
}

function compile(raw: string): CompiledRule[] {
  const rules: CompiledRule[] = [];
  for (let line of raw.split(/\r?\n/)) {
    line = line.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;

    const anchored = line.startsWith("/");
    if (anchored) line = line.slice(1);

    const dirOnly = line.endsWith("/");
    if (dirOnly) line = line.slice(0, -1);

    rules.push({
      pattern: line,
      regex: patternToRegex(line),
      dirOnly,
      anchored,
    });
  }
  return rules;
}

function loadRules(projectRoot: string): CompiledRule[] | null {
  const file = join(projectRoot, ".autoctxd-ignore");
  let mtimeMs = 0;
  try {
    mtimeMs = statSync(file).mtimeMs;
  } catch {
    cache.set(projectRoot, null);
    return null;
  }

  const cached = cache.get(projectRoot);
  if (cached && cached.mtimeMs === mtimeMs) return cached.rules;

  try {
    const rules = compile(readFileSync(file, "utf8"));
    cache.set(projectRoot, { mtimeMs, rules });
    return rules;
  } catch {
    cache.set(projectRoot, null);
    return null;
  }
}

function matchOne(rule: CompiledRule, relPath: string, isDir: boolean): boolean {
  if (rule.dirOnly && !isDir) {
    // dir-only rules also match files inside that directory
    const segments = relPath.split("/");
    for (let i = 1; i <= segments.length; i++) {
      const prefix = segments.slice(0, i).join("/");
      if (rule.regex.test(prefix)) return true;
      if (!rule.anchored && rule.regex.test(segments[i - 1])) return true;
    }
    return false;
  }

  if (rule.anchored) {
    return rule.regex.test(relPath);
  }

  // unanchored: match against full path or any single segment (basename-style)
  if (rule.regex.test(relPath)) return true;
  for (const seg of relPath.split("/")) {
    if (rule.regex.test(seg)) return true;
  }
  return false;
}

function toRelative(projectRoot: string, target: string): string {
  // Normalize to forward slashes so patterns are platform-agnostic.
  const rel = relative(projectRoot, target).split(sep).join("/");
  // If target is outside projectRoot, relative() gives "../..." — treat as not ignorable.
  if (rel.startsWith("..")) return "";
  return rel;
}

function isDirectorySafe(p: string): boolean {
  try {
    return statSync(p).isDirectory();
  } catch {
    return false;
  }
}

/** Returns true if the project root itself is fully ignored (e.g. user added "*" or "/" to opt out the whole project). */
export function isProjectIgnored(projectRoot: string): boolean {
  const rules = loadRules(projectRoot);
  if (!rules) return false;
  return rules.some((r) => r.pattern === "*" || r.pattern === "**" || r.pattern === "");
}

/** Returns true if any of the given paths matches an ignore rule for the project. */
export function shouldIgnorePaths(projectRoot: string, paths: string[]): boolean {
  if (!projectRoot || paths.length === 0) return false;
  const rules = loadRules(projectRoot);
  if (!rules || rules.length === 0) return false;
  if (isProjectIgnored(projectRoot)) return true;

  for (const p of paths) {
    if (!p) continue;
    const rel = toRelative(projectRoot, p) || p; // fall back to raw path for basename match
    const isDir = isDirectorySafe(p);
    for (const rule of rules) {
      if (matchOne(rule, rel, isDir)) return true;
    }
  }
  return false;
}

/** For tests: clear the in-memory cache. */
export function _resetIgnoreCache(): void {
  cache.clear();
}

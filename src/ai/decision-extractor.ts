// Extracts architectural decisions from observation summaries

import type { Observation } from "../db/sqlite/observations";
import type { Decision } from "../db/sqlite/decisions";

const DECISION_PATTERNS = [
  /chose\s+(.+?)\s+(?:over|instead\s+of|rather\s+than)\s+(.+)/i,
  /decided\s+(?:to\s+)?(?:use|go\s+with|switch\s+to)\s+(.+?)(?:\s+because|\s+since|\.|$)/i,
  /switched\s+(?:from\s+(.+?)\s+)?to\s+(.+?)(?:\s+because|\s+since|\.|$)/i,
  /replaced\s+(.+?)\s+with\s+(.+)/i,
  /migrated?\s+(?:from\s+(.+?)\s+)?to\s+(.+)/i,
  /picked\s+(.+?)\s+(?:over|for)/i,
];

export function extractDecisionsFromObservations(
  observations: Observation[],
  projectPath?: string
): Decision[] {
  const decisions: Decision[] = [];
  const seen = new Set<string>();

  for (const obs of observations) {
    const dep = detectDependencyDecision(obs.summary);
    if (dep) {
      const key = `dep:${dep.pkg}`;
      if (seen.has(key)) continue;
      seen.add(key);
      decisions.push({
        project_path: projectPath,
        title: `Added ${dep.manager} dep: ${dep.pkg}`,
        decision_text: obs.summary,
        alternatives: undefined,
        rationale: `Installed via ${dep.manager}`,
        files_affected: obs.file_paths || undefined,
      });
      continue;
    }

    if (obs.type !== "decision") continue;

    // Promote to architectural decision ONLY when the summary actually matches
    // one of our decision patterns (chose/switched/migrated/replaced/...).
    // Without this, anything the classifier scored as `decision` due to a stray
    // keyword (e.g. an Agent prompt mentioning "architecture") leaks in.
    if (!matchesDecisionPattern(obs.summary)) continue;

    // Belt-and-suspenders: never let tool-prefixed noise through. The list
    // grew over time as new shapes of fake decisions surfaced in real DBs:
    // raw Bash/PowerShell outputs, Edit summaries, Monitor JSON, etc.
    if (/^(Wrote |mcp__|Created |Spawned agent:|WebFetch |WebSearch:|Notebook |Bash:|PowerShell:|Edit:|Edited |Monitor:|ToolSearch:|TodoWrite|TaskStop:|TaskOutput:)/.test(obs.summary)) continue;

    const title = extractTitle(obs.summary);
    const key = `title:${title.toLowerCase()}`;
    if (seen.has(key)) continue;
    seen.add(key);

    const { alternatives, rationale } = parseDecisionDetails(obs.summary);

    decisions.push({
      project_path: projectPath,
      title,
      decision_text: obs.summary,
      alternatives: alternatives || undefined,
      rationale: rationale || undefined,
      files_affected: obs.file_paths || undefined,
    });
  }

  return decisions;
}

function matchesDecisionPattern(summary: string): boolean {
  return DECISION_PATTERNS.some(p => p.test(summary));
}

// Generic words that appear in logs/monitors/task descriptions and were being
// captured as if they were package names. None of these are real npm/pip/cargo
// packages — they're metadata leaking from surrounding text.
const PACKAGE_REJECT_LIST = new Set([
  "output", "progress", "tsx", "tests", "test", "dev", "prod", "build",
  "start", "all", "true", "false", "yes", "no", "latest", "beta", "alpha",
  "rc", "stable", "debug", "verbose", "help", "version", "init", "run",
  "fix", "lint", "format", "check", "watch", "serve", "clean",
  // v0.4.4: words observed leaking from Spanish/English sentences that wrap
  // the phrase "npm install" (e.g. "Check if npm install completed",
  // "verificar que el npm install termine bien"). The segment-based detection
  // below should catch these on its own; the reject list is belt-and-suspenders.
  "termine", "termina", "state", "log", "background", "completed",
  "and", "or", "the", "que", "el", "la", "los", "las",
]);

function detectDependencyDecision(summary: string): { manager: string; pkg: string } | null {
  // Skip obvious meta-tool payloads — these are watcher metadata, not real
  // command invocations.
  if (/^(Monitor:|ToolSearch:|TaskStop:|TaskOutput:|TodoWrite)/.test(summary)) {
    return null;
  }

  // A real package-manager invocation appears at the START of a command
  // segment. We split the summary on:
  //   - tool prefixes (Bash:, Ran:, PowerShell:, shell:, cmd:)
  //   - shell separators (&&, ||, ;, |, newline, $(  , backticks)
  // and require that one resulting segment begins with `<manager> <verb>`.
  // This rejects descriptive text like "Check npm install state and log tail"
  // or "verificar que el npm install termine bien" because there "npm install"
  // doesn't start a segment.
  const segments = summary
    .replace(/\b(?:Bash|Ran|PowerShell|shell|cmd):\s*/gi, "\n")
    // Shell separators (`&&` `||` `;` `|`), command substitution (`` ` ``, `$(`),
    // newlines, plus string delimiters (`"`, `'`) so the matcher reaches into
    // JSON-wrapped tool args like `PowerShell: {"command":"npm install foo"}`.
    .split(/&&|\|\||;|\||`|\$\(|\n|"|'/);

  for (const raw of segments) {
    const seg = raw.trim();
    const m = seg.match(
      /^(npm|bun|pnpm|yarn|pip|cargo|go)\s+(?:install|add|i)\s+([@\w\-/\.]+)/i
    );
    if (!m) continue;

    const pkg = m[2];
    if (/^(-|--)/.test(pkg)) continue;
    if (!isLikelyPackageName(pkg)) continue;

    return { manager: m[1].toLowerCase(), pkg };
  }
  return null;
}

function isLikelyPackageName(pkg: string): boolean {
  // Scoped packages are always valid (@scope/name)
  if (pkg.startsWith("@") && pkg.includes("/")) return true;

  // Reject known noise words that appear in log streams
  if (PACKAGE_REJECT_LIST.has(pkg.toLowerCase())) return false;

  // Reject very short bare words unless they contain @, -, _ or /
  if (pkg.length < 3 && !/[@\-_/]/.test(pkg)) return false;

  // Reject numeric-only tokens (versions, etc.)
  if (/^[\d.]+$/.test(pkg)) return false;

  // Reject tokens with no letters at all
  if (!/[a-z]/i.test(pkg)) return false;

  return true;
}

function extractTitle(summary: string): string {
  // Try to find a concise title from the decision
  for (const pattern of DECISION_PATTERNS) {
    const match = summary.match(pattern);
    if (match) {
      const relevant = match.slice(1).filter(Boolean).join(" → ");
      return relevant.slice(0, 80);
    }
  }
  // Fallback: first sentence, truncated
  const firstSentence = summary.split(/[.!?\n]/)[0];
  return firstSentence.slice(0, 80);
}

function parseDecisionDetails(summary: string): { alternatives: string | null; rationale: string | null } {
  let alternatives: string | null = null;
  let rationale: string | null = null;

  // Extract "instead of X" / "over X"
  const altMatch = summary.match(/(?:instead\s+of|over|rather\s+than|rejected?)\s+(.+?)(?:\.|,|because|since|$)/i);
  if (altMatch) {
    alternatives = altMatch[1].trim();
  }

  // Extract "because X" / "since X"
  const reasonMatch = summary.match(/(?:because|since|reason:|rationale:)\s+(.+?)(?:\.|$)/i);
  if (reasonMatch) {
    rationale = reasonMatch[1].trim();
  }

  return { alternatives, rationale };
}

// Heuristic classifier for observations - no API calls needed

export type ObservationType =
  | "bug_fix"
  | "refactor"
  | "new_feature"
  | "config"
  | "research"
  | "test"
  | "decision"
  | "blocked"
  | "deploy"
  | "other";

interface ClassificationResult {
  type: ObservationType;
  importance: number; // 0-10
}

const PATTERNS: Array<{ type: ObservationType; keywords: RegExp; baseImportance: number }> = [
  {
    type: "bug_fix",
    keywords: /\b(fix|bug|error|issue|crash|broken|patch|hotfix|resolve|regression|exception|throw|catch|undefined|null\s+ref|NaN|infinite\s+loop)\b/i,
    baseImportance: 7,
  },
  {
    type: "decision",
    keywords: /\b(chose|decided|picked|selected|switched\s+to|migrated?\s+to|replaced|instead\s+of|over|vs|versus|trade-?off|architecture|design\s+decision|went\s+with)\b/i,
    baseImportance: 9,
  },
  {
    type: "refactor",
    keywords: /\b(refactor|rename|extract|inline|move|restructure|reorganize|clean\s*up|simplif|deduplicate|DRY|split|merge|consolidat)\b/i,
    baseImportance: 5,
  },
  {
    type: "new_feature",
    keywords: /\b(add|implement|create|new\s+(feature|component|endpoint|page|route|module|service|function|class|hook)|introduce|build|scaffold)\b/i,
    baseImportance: 7,
  },
  {
    type: "test",
    keywords: /\b(test|spec|assert|expect|mock|stub|coverage|jest|vitest|mocha|pytest|describe\(|it\(|should)\b/i,
    baseImportance: 4,
  },
  {
    type: "config",
    keywords: /\b(config|setting|env|\.env|docker|compose|nginx|webpack|vite|tsconfig|package\.json|eslint|prettier|ci|cd|pipeline|yaml|yml|toml)\b/i,
    baseImportance: 4,
  },
  {
    type: "deploy",
    keywords: /\b(deploy|release|publish|ship|production|staging|build|bundle|dist|push\s+to|merge\s+to\s+main|tag\s+v)\b/i,
    baseImportance: 8,
  },
  {
    type: "blocked",
    keywords: /\b(blocked|stuck|can'?t|cannot|impossible|workaround|hack|TODO|FIXME|HACK|skip|disable|comment\s*out)\b/i,
    baseImportance: 6,
  },
  {
    type: "research",
    keywords: /\b(research|investigat|explor|read|review|understand|learn|docs|documentation|stack\s*overflow|github\s+issue|RFC)\b/i,
    baseImportance: 3,
  },
];

// Tool calls that are internal harness/agent plumbing, not user-driven work.
// These were leaking into the activity timeline as the dominant share of
// "other" observations. They still get persisted so the DB stays complete,
// but at importance 1 they fall out of top-observations and context injection.
const META_TOOLS = new Set([
  "Monitor",
  "ToolSearch",
  "TaskStop",
  "TaskOutput",
  "TodoWrite",
]);

// Same idea, but for cases where the hook captured the tool as Bash/PowerShell
// while the summary clearly carries the metadata payload of another tool.
const META_SUMMARY_PATTERNS: RegExp[] = [
  /^Monitor:\s*\{/,
  /^ToolSearch:\s*\{/,
  /^TaskStop:\s*\{/,
  /^TodoWrite/,
];

export function classifyObservation(
  toolName: string,
  summary: string,
  filePaths?: string[]
): ClassificationResult {
  // MCP external tools are never architectural decisions
  if (toolName.startsWith("mcp__")) {
    return { type: "other", importance: 2 };
  }

  // Internal tool metadata — keep the record but mark it low-importance so it
  // doesn't pollute "top observations" or get injected as recovered context.
  if (META_TOOLS.has(toolName) || META_SUMMARY_PATTERNS.some(p => p.test(summary))) {
    return { type: "other", importance: 1 };
  }

  // Hard overrides that always win over keyword scoring
  const override = hardOverride(toolName, summary);
  if (override) {
    let result = { ...override };
    if (toolName === "Edit" || toolName === "Write") {
      result.importance = Math.min(10, result.importance + 1);
    }
    return result;
  }

  let bestMatch: ClassificationResult = { type: "other", importance: 3 };
  let highestScore = 0;

  for (const pattern of PATTERNS) {
    const matches = summary.match(pattern.keywords);
    if (matches) {
      const score = matches.length * pattern.baseImportance;
      if (score > highestScore) {
        highestScore = score;
        bestMatch = { type: pattern.type, importance: pattern.baseImportance };
      }
    }
  }

  // Fallback heuristics by tool + file path when keywords miss
  if (bestMatch.type === "other") {
    const inferred = inferFromToolAndFiles(toolName, summary, filePaths);
    if (inferred) bestMatch = inferred;
  }

  // Boost importance for certain tool types
  if (toolName === "Edit" || toolName === "Write") {
    bestMatch.importance = Math.min(10, bestMatch.importance + 1);
  }

  // Boost for critical files
  if (filePaths?.some(f => /(auth|payment|security|migration|schema)/i.test(f))) {
    bestMatch.importance = Math.min(10, bestMatch.importance + 2);
  }

  // Reduce for common/trivial files
  if (filePaths?.every(f => /(readme|changelog|license|\.md$)/i.test(f))) {
    bestMatch.importance = Math.max(1, bestMatch.importance - 2);
  }

  return bestMatch;
}

function hardOverride(toolName: string, summary: string): ClassificationResult | null {
  // Package manager installs are always stack decisions — higher signal than
  // generic "add" keyword that would otherwise classify as new_feature.
  if (toolName === "Bash" && /\b(npm|bun|pnpm|yarn|pip|cargo|go)\s+(?:install|add|i)\b/i.test(summary)) {
    return { type: "decision", importance: 8 };
  }
  // Spawning an Agent is exploration/research, never an architectural decision —
  // even when the agent's prompt happens to contain words like "architecture"
  // or "decision" that would otherwise trigger keyword scoring.
  if (toolName === "Agent") {
    return { type: "research", importance: 4 };
  }
  return null;
}

function inferFromToolAndFiles(
  toolName: string,
  summary: string,
  filePaths?: string[]
): ClassificationResult | null {
  const files = filePaths || [];
  const anyMatch = (rx: RegExp) => files.some(f => rx.test(f));

  // Test files
  if (anyMatch(/(\.test\.|\.spec\.|__tests__|\/tests?\/)/i)) {
    return { type: "test", importance: 5 };
  }

  // Config files
  if (anyMatch(/(package\.json|tsconfig|\.env|webpack|vite\.config|eslint|prettier|docker|compose|\.ya?ml$|\.toml$|Cargo\.toml|pyproject|go\.mod)/i)) {
    return { type: "config", importance: 5 };
  }

  // Bash / PowerShell: detect flavor by command. (PowerShell is captured under
  // the same heuristics — they all show up in the same activity stream and
  // were the bulk of the legacy "other" share.)
  if (toolName === "Bash" || toolName === "PowerShell") {
    if (/\b(npm|bun|pip|cargo|go)\s+(install|add|i)\b/i.test(summary)) {
      return { type: "decision", importance: 8 }; // dependency choice = stack decision
    }
    if (/\b(test|vitest|jest|pytest|go\s+test|cargo\s+test)\b/i.test(summary)) {
      return { type: "test", importance: 5 };
    }
    if (/\b(build|bundle|compile|tsc|webpack)\b/i.test(summary)) {
      return { type: "deploy", importance: 6 };
    }
    if (/\b(git\s+(push|tag)|deploy|publish|release)\b/i.test(summary)) {
      return { type: "deploy", importance: 8 };
    }
    // Read-only git commands are exploration, not config or deploy
    if (/\bgit\s+(status|log|diff|show|blame|branch|remote|fetch)\b/i.test(summary)) {
      return { type: "research", importance: 2 };
    }
    // Filesystem / process inspection
    if (/^(?:Bash:\s*|PowerShell:\s*)?(?:List|Check|Find|Show|View|Read|Cat|Look|Verify|Inspect)\b/i.test(summary)) {
      return { type: "research", importance: 2 };
    }
    if (/\b(kill|pkill|ps\b|netstat|lsof|top|tasklist|taskkill)\b/i.test(summary)) {
      return { type: "other", importance: 2 };
    }
    if (/\b(rm|del|delete|drop\s+table)\b/i.test(summary)) {
      return { type: "refactor", importance: 5 };
    }
  }

  // Write of new source file → new_feature
  if (toolName === "Write" && anyMatch(/\.(ts|tsx|js|jsx|py|go|rs|java|rb|php|vue|svelte)$/i)) {
    return { type: "new_feature", importance: 7 };
  }

  // Edit of source file → refactor by default
  if (toolName === "Edit" && anyMatch(/\.(ts|tsx|js|jsx|py|go|rs|java|rb|php|vue|svelte)$/i)) {
    return { type: "refactor", importance: 5 };
  }

  // Web research
  if (toolName === "WebFetch" || toolName === "WebSearch") {
    return { type: "research", importance: 3 };
  }

  // Agent spawn → usually exploration
  if (toolName === "Agent") {
    return { type: "research", importance: 4 };
  }

  return null;
}

export function extractFilePaths(text: string): string[] {
  const patterns = [
    /(?:^|\s)([a-zA-Z]:\\[\w\\.-]+)/g,         // Windows absolute
    /(?:^|\s)(\/[\w/.-]+\.\w+)/g,               // Unix absolute
    /(?:^|\s)((?:src|lib|app|pages|components|test|spec)\/[\w/.-]+)/g, // Relative common
  ];

  const paths = new Set<string>();
  for (const pattern of patterns) {
    let match;
    while ((match = pattern.exec(text)) !== null) {
      paths.add(match[1].trim());
    }
  }
  return [...paths];
}

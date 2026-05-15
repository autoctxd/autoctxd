// Active Guard: the revolutionary piece. Detects when Claude's about to do
// something that contradicts a past architectural decision and surfaces a
// warning that MCP serves into Claude's context on-demand.

import { getDb } from "../db/sqlite/schema";
import { getDecisionsByProject, type Decision } from "../db/sqlite/decisions";

export interface GuardWarning {
  decision: Decision;
  reason: string;
  confidence: number; // 0..1
}

// Given a proposed action (tool call or code snippet), return any decisions
// that the action might contradict. Used by MCP's check_intent tool.
export function checkIntent(
  projectPath: string,
  intent: string
): GuardWarning[] {
  const decisions = getDecisionsByProject(projectPath);
  if (decisions.length === 0) return [];

  const warnings: GuardWarning[] = [];
  const intentLower = intent.toLowerCase();

  for (const d of decisions) {
    const warning = analyzeDecision(d, intent, intentLower);
    if (warning) warnings.push(warning);
  }

  warnings.sort((a, b) => b.confidence - a.confidence);
  return warnings.slice(0, 3);
}

function analyzeDecision(d: Decision, intent: string, intentLower: string): GuardWarning | null {
  // Extract the rejected alternative(s)
  if (d.alternatives) {
    const alternatives = d.alternatives.toLowerCase().split(/[,;]/).map(s => s.trim());
    for (const alt of alternatives) {
      if (alt.length >= 3 && intentLower.includes(alt)) {
        return {
          decision: d,
          reason: `Intent mentions "${alt}", which was rejected in favor of the original decision.`,
          confidence: 0.85,
        };
      }
    }
  }

  // Dependency decisions: if a new install matches a different package than the one chosen
  const depMatch = intent.match(/\b(?:npm|bun|pnpm|yarn|pip|cargo)\s+(?:install|add|i)\s+([@\w\-/\.]+)/i);
  if (depMatch && /Added .+ dep: (\S+)/i.test(d.title)) {
    const chosenDep = d.title.match(/Added .+ dep: (\S+)/i)?.[1]?.toLowerCase();
    const proposedDep = depMatch[1].toLowerCase();
    if (chosenDep && proposedDep !== chosenDep && isSameCategory(chosenDep, proposedDep)) {
      return {
        decision: d,
        reason: `You installed "${chosenDep}" for this role previously. Installing "${proposedDep}" may duplicate or conflict.`,
        confidence: 0.7,
      };
    }
  }

  // Migration pattern: if decision said "migrated from A to B", warn on references to A
  const migrMatch = d.decision_text.match(/(?:migrated|switched|moved)\s+(?:from\s+)?([\w\-/@.]+?)\s+to\s+[\w\-/@.]+/i);
  if (migrMatch) {
    const oldTech = migrMatch[1].toLowerCase();
    if (oldTech.length >= 3 && intentLower.includes(oldTech)) {
      return {
        decision: d,
        reason: `You migrated away from "${oldTech}" in this project. Intent mentions it — likely regression.`,
        confidence: 0.75,
      };
    }
  }

  return null;
}

// Very rough category heuristic so we don't warn "redis vs sqlite" (different categories)
// but do warn "express vs hono" (both web frameworks)
const CATEGORIES: Record<string, string[]> = {
  web_framework: ["express", "hono", "fastify", "koa", "oak", "flask", "fastapi", "gin", "axum"],
  orm: ["drizzle-orm", "prisma", "typeorm", "sequelize", "sqlalchemy", "mongoose"],
  validation: ["zod", "yup", "joi", "ajv", "valibot"],
  testing: ["jest", "vitest", "mocha", "pytest"],
  state_mgmt: ["redux", "zustand", "jotai", "valtio", "pinia", "vuex"],
  db_driver: ["better-sqlite3", "pg", "mysql2", "mongodb", "redis"],
};

function isSameCategory(a: string, b: string): boolean {
  for (const group of Object.values(CATEGORIES)) {
    if (group.includes(a) && group.includes(b)) return true;
  }
  return false;
}

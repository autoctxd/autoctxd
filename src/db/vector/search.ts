// High-level semantic search combining LanceDB and SQLite FTS

import { generateEmbedding, cosineSimilarity } from "./embeddings";
import { searchSimilar, type VectorRecord } from "./client";
import { searchObservations } from "../sqlite/observations";
import { searchDecisions } from "../sqlite/decisions";

export interface SearchResult {
  source: "vector" | "fts_observations" | "fts_decisions";
  text: string;
  score: number;
  metadata: Record<string, any>;
}

export async function hybridSearch(
  query: string,
  options: {
    limit?: number;
    projectPath?: string;
    includeObservations?: boolean;
    includeDecisions?: boolean;
  } = {}
): Promise<SearchResult[]> {
  const {
    limit = 10,
    projectPath,
    includeObservations = true,
    includeDecisions = true,
  } = options;

  const results: SearchResult[] = [];

  // 1. Vector/semantic search
  try {
    const queryEmbedding = await generateEmbedding(query);
    const vectorResults = await searchSimilar(
      Array.from(queryEmbedding),
      limit,
      projectPath
    );

    for (const vr of vectorResults) {
      results.push({
        source: "vector",
        text: vr.text,
        score: (vr as any)._distance !== undefined ? 1 / (1 + (vr as any)._distance) : 0.5,
        metadata: {
          session_id: vr.session_id,
          project_path: vr.project_path,
          level: vr.level,
          created_at: vr.created_at,
        },
      });
    }
  } catch {
    // Vector search failed, continue with FTS
  }

  // 2. FTS search on observations
  if (includeObservations) {
    try {
      const ftsQuery = sanitizeFtsQuery(query);
      const obsResults = searchObservations(ftsQuery, limit);
      for (const obs of obsResults) {
        results.push({
          source: "fts_observations",
          text: obs.summary,
          score: 0.6, // FTS results get moderate score
          metadata: {
            type: obs.type,
            tool_name: obs.tool_name,
            session_id: obs.session_id,
            importance: obs.importance_score,
            timestamp: obs.timestamp,
          },
        });
      }
    } catch {
      // FTS search failed
    }
  }

  // 3. FTS search on decisions
  if (includeDecisions) {
    try {
      const ftsQuery = sanitizeFtsQuery(query);
      const decResults = searchDecisions(ftsQuery, limit);
      for (const dec of decResults) {
        results.push({
          source: "fts_decisions",
          text: `${dec.title}: ${dec.decision_text}`,
          score: 0.8, // Decisions are high value
          metadata: {
            project_path: dec.project_path,
            alternatives: dec.alternatives,
            rationale: dec.rationale,
            created_at: dec.created_at,
          },
        });
      }
    } catch {
      // FTS search failed
    }
  }

  // Sort by score descending and deduplicate
  results.sort((a, b) => b.score - a.score);

  // Simple dedup by text similarity
  const seen = new Set<string>();
  const deduped: SearchResult[] = [];
  for (const r of results) {
    const key = r.text.slice(0, 80).toLowerCase();
    if (!seen.has(key)) {
      seen.add(key);
      deduped.push(r);
    }
  }

  return deduped.slice(0, limit);
}

function sanitizeFtsQuery(query: string): string {
  // FTS5 query syntax: wrap each word in quotes to avoid syntax errors
  return query
    .replace(/[^\w\s]/g, " ")
    .split(/\s+/)
    .filter(w => w.length > 1)
    .map(w => `"${w}"`)
    .join(" OR ");
}

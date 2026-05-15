// Public embedding API. Delegates to the configured provider (see providers/factory.ts).
//
// Vectors are L2-normalized by every provider, so cosineSimilarity reduces to a
// dot product. The cache table is partitioned by provider name — switching
// providers does not invalidate cached vectors of the previous one, but
// queries only see the rows that match the active provider.

import { getDb } from "../sqlite/schema";
import { createHash } from "crypto";
import { getProvider } from "./providers/factory";
import type { EmbeddingProvider, EmbeddingProviderName } from "./providers/types";

export type { EmbeddingProvider, EmbeddingProviderName };

/** Dim of the active provider's vectors. Use this instead of a constant. */
export function getActiveDim(): number {
  return getProvider().dim;
}

export function getActiveProviderName(): EmbeddingProviderName {
  return getProvider().name;
}

export async function generateEmbedding(text: string): Promise<Float32Array> {
  const provider = getProvider();
  const hash = hashText(text);
  const cached = getCachedEmbedding(hash, provider.name, provider.dim);
  if (cached) return cached;

  const embedding = await provider.embed(text);
  cacheEmbedding(hash, provider.name, embedding);
  return embedding;
}

export async function generateEmbeddingsBatch(texts: string[]): Promise<Float32Array[]> {
  const provider = getProvider();
  const out: Float32Array[] = new Array(texts.length);
  const missingIdx: number[] = [];
  const missingTexts: string[] = [];

  for (let i = 0; i < texts.length; i++) {
    const cached = getCachedEmbedding(hashText(texts[i]), provider.name, provider.dim);
    if (cached) {
      out[i] = cached;
    } else {
      missingIdx.push(i);
      missingTexts.push(texts[i]);
    }
  }

  if (missingTexts.length > 0) {
    const fresh = provider.embedBatch
      ? await provider.embedBatch(missingTexts)
      : await Promise.all(missingTexts.map((t) => provider.embed(t)));
    for (let k = 0; k < missingIdx.length; k++) {
      const i = missingIdx[k];
      out[i] = fresh[k];
      cacheEmbedding(hashText(texts[i]), provider.name, fresh[k]);
    }
  }

  return out;
}

function hashText(text: string): string {
  return createHash("sha256").update(text).digest("hex").slice(0, 16);
}

function getCachedEmbedding(textHash: string, provider: string, expectedDim: number): Float32Array | null {
  try {
    const db = getDb();
    const row = db
      .prepare("SELECT embedding FROM embeddings_cache WHERE text_hash = ? AND provider = ?")
      .get(textHash, provider) as { embedding?: Buffer } | undefined;
    if (row?.embedding) {
      const buffer = row.embedding;
      const vec = new Float32Array(buffer.buffer, buffer.byteOffset, buffer.byteLength / 4);
      if (vec.length !== expectedDim) return null; // stale cache from a different model variant
      return vec;
    }
  } catch {
    // cache miss
  }
  return null;
}

function cacheEmbedding(textHash: string, provider: string, embedding: Float32Array): void {
  try {
    const db = getDb();
    const buffer = Buffer.from(embedding.buffer, embedding.byteOffset, embedding.byteLength);
    db.prepare(
      "INSERT OR IGNORE INTO embeddings_cache (text_hash, provider, embedding) VALUES (?, ?, ?)"
    ).run(textHash, provider, buffer);
  } catch {
    // ignore cache write errors
  }
}

export function clearEmbeddingCache(provider?: EmbeddingProviderName): void {
  try {
    const db = getDb();
    if (provider) {
      db.prepare("DELETE FROM embeddings_cache WHERE provider = ?").run(provider);
    } else {
      db.prepare("DELETE FROM embeddings_cache").run();
    }
  } catch {
    // ignore
  }
}

export function cosineSimilarity(a: Float32Array, b: Float32Array): number {
  let dot = 0;
  for (let i = 0; i < a.length; i++) dot += a[i] * b[i];
  return dot; // vectors are L2-normalized
}

/** @deprecated Kept for backwards compatibility with old callers. Use getActiveDim(). */
export const VECTOR_DIM = 128;

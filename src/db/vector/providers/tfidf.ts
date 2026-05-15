// TF-IDF feature-hashing provider — the zero-dep default.
//
// 128-dim vectors built from token + bigram hashing with log-scaled TF and a
// sign hash. Fast, deterministic, no network, no model download. Quality is
// adequate for keyword/semantic overlap on developer text — for richer
// retrieval, switch to MiniLM or Ollama.

import type { EmbeddingProvider } from "./types";

const VECTOR_DIM = 128;

const STOP_WORDS = new Set([
  "the", "is", "at", "of", "on", "and", "or", "to", "in", "for",
  "it", "an", "be", "as", "by", "was", "are", "do", "if", "so",
  "no", "not", "but", "from", "this", "that", "with", "have", "has",
  "had", "will", "would", "could", "should", "been", "being", "which",
  "their", "there", "then", "than", "them", "they", "what", "when",
  "where", "who", "how", "all", "each", "every", "both", "few",
  "more", "most", "other", "some", "such", "only", "own", "same",
  "also", "can", "just", "any", "now", "new", "one", "two",
]);

function murmurhash(key: string, seed: number): number {
  let h = seed;
  for (let i = 0; i < key.length; i++) {
    h = Math.imul(h ^ key.charCodeAt(i), 0x5bd1e995);
    h ^= h >>> 13;
  }
  return Math.abs(h);
}

function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/[^\w\s/._-]/g, " ")
    .split(/\s+/)
    .filter((t) => t.length > 1 && t.length < 50)
    .map((t) =>
      t
        .replace(/([a-z])([A-Z])/g, "$1 $2")
        .replace(/_/g, " ")
        .toLowerCase()
        .split(/\s+/)
    )
    .flat()
    .filter((t) => t.length > 1 && !STOP_WORDS.has(t));
}

export function tfidfEmbed(text: string): Float32Array {
  const vec = new Float32Array(VECTOR_DIM);
  const tokens = tokenize(text);
  const tokenFreq = new Map<string, number>();

  for (const token of tokens) {
    tokenFreq.set(token, (tokenFreq.get(token) || 0) + 1);
  }

  for (const [token, freq] of tokenFreq) {
    const h1 = murmurhash(token, 0) % VECTOR_DIM;
    const h2 = murmurhash(token, 1) % 2 === 0 ? 1 : -1;
    const tf = Math.log(1 + freq);
    vec[h1] += h2 * tf;
  }

  for (let i = 0; i < tokens.length - 1; i++) {
    const bigram = tokens[i] + " " + tokens[i + 1];
    const h1 = murmurhash(bigram, 2) % VECTOR_DIM;
    const h2 = murmurhash(bigram, 3) % 2 === 0 ? 1 : -1;
    vec[h1] += h2 * 0.5;
  }

  let norm = 0;
  for (let i = 0; i < VECTOR_DIM; i++) norm += vec[i] * vec[i];
  norm = Math.sqrt(norm);
  if (norm > 0) {
    for (let i = 0; i < VECTOR_DIM; i++) vec[i] /= norm;
  }

  return vec;
}

export class TfidfProvider implements EmbeddingProvider {
  readonly name = "tfidf" as const;
  readonly dim = VECTOR_DIM;
  readonly label = "TF-IDF feature hashing (128-dim, zero deps)";

  async check() {
    return { ok: true } as const;
  }

  async embed(text: string): Promise<Float32Array> {
    return tfidfEmbed(text);
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    return texts.map(tfidfEmbed);
  }
}

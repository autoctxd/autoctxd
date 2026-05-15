// Pluggable embedding providers.
//
// Adding a provider:
//   1. Implement EmbeddingProvider in a new file.
//   2. Register it in factory.ts under PROVIDERS.
//   3. Add a row to the docs table in README and the `embeddings list` output.
//
// Vectors must be L2-normalized so cosine similarity reduces to a dot product
// downstream. Providers that don't normalize natively must do it themselves.

export type EmbeddingProviderName = "tfidf" | "minilm" | "ollama";

export interface EmbeddingProvider {
  /** Stable identifier persisted to disk and the cache table. */
  readonly name: EmbeddingProviderName;

  /** Vector dimension. Must be stable for the lifetime of the provider instance. */
  readonly dim: number;

  /** Human label for `embeddings list` / status output. */
  readonly label: string;

  /**
   * Returns `{ ok: true }` if the provider can run on this machine right now,
   * otherwise `{ ok: false, reason }` with an actionable message
   * (e.g. "run `autoctxd embeddings install minilm`").
   * Should be cheap — no network calls beyond a localhost ping.
   */
  check(): Promise<{ ok: true } | { ok: false; reason: string }>;

  /** Compute one embedding. Must return a Float32Array of length `dim`, L2-normalized. */
  embed(text: string): Promise<Float32Array>;

  /** Optional: compute many in one go. Default impl serializes via embed(). */
  embedBatch?(texts: string[]): Promise<Float32Array[]>;

  /** Optional: free model resources. Called by the CLI when switching providers. */
  dispose?(): Promise<void>;
}

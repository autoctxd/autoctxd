// Ollama provider — speaks to a local Ollama daemon at $AUTOCTXD_OLLAMA_URL
// (default http://localhost:11434) using the embedding model in
// $AUTOCTXD_OLLAMA_MODEL (default nomic-embed-text, 768-dim).
//
// Zero install on our side: we just call /api/embeddings. The user is expected
// to have Ollama installed and the model pulled (`ollama pull nomic-embed-text`).
// The dim is read from the first response and cached.

import type { EmbeddingProvider } from "./types";

const DEFAULT_URL = "http://localhost:11434";
const DEFAULT_MODEL = "nomic-embed-text";

function ollamaUrl(): string {
  return process.env.AUTOCTXD_OLLAMA_URL || DEFAULT_URL;
}

function ollamaModel(): string {
  return process.env.AUTOCTXD_OLLAMA_MODEL || DEFAULT_MODEL;
}

let _dim: number | null = null;

async function fetchEmbedding(text: string): Promise<Float32Array> {
  const res = await fetch(`${ollamaUrl()}/api/embeddings`, {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ model: ollamaModel(), prompt: text }),
  });
  if (!res.ok) {
    throw new Error(`Ollama returned ${res.status}: ${await res.text().catch(() => "")}`);
  }
  const data = (await res.json()) as { embedding?: number[] };
  if (!data.embedding || !Array.isArray(data.embedding)) {
    throw new Error("Ollama response missing 'embedding' array");
  }

  // L2-normalize so cosine === dot product downstream
  const raw = data.embedding;
  let norm = 0;
  for (let i = 0; i < raw.length; i++) norm += raw[i] * raw[i];
  norm = Math.sqrt(norm);
  const out = new Float32Array(raw.length);
  if (norm > 0) {
    for (let i = 0; i < raw.length; i++) out[i] = raw[i] / norm;
  } else {
    for (let i = 0; i < raw.length; i++) out[i] = raw[i];
  }
  return out;
}

export class OllamaProvider implements EmbeddingProvider {
  readonly name = "ollama" as const;
  readonly label = `Ollama (${ollamaModel()} at ${ollamaUrl()})`;

  get dim(): number {
    // Default to nomic-embed-text's known dim; updated after first successful embed.
    return _dim ?? 768;
  }

  async check() {
    try {
      const res = await fetch(`${ollamaUrl()}/api/tags`, {
        signal: AbortSignal.timeout(2000),
      });
      if (!res.ok) {
        return { ok: false as const, reason: `Ollama responded ${res.status} at ${ollamaUrl()}` };
      }
      const data = (await res.json()) as { models?: Array<{ name: string }> };
      const want = ollamaModel();
      const found = data.models?.some((m) => m.name === want || m.name.startsWith(want + ":"));
      if (!found) {
        return {
          ok: false as const,
          reason: `Ollama is up but model '${want}' isn't pulled — run \`ollama pull ${want}\``,
        };
      }
      return { ok: true } as const;
    } catch (e) {
      return {
        ok: false as const,
        reason: `Ollama not reachable at ${ollamaUrl()} — install from https://ollama.com and start the daemon`,
      };
    }
  }

  async embed(text: string): Promise<Float32Array> {
    const v = await fetchEmbedding(text);
    if (_dim === null) _dim = v.length;
    return v;
  }
}

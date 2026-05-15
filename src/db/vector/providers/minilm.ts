// MiniLM (sentence-transformers/all-MiniLM-L6-v2) provider via @xenova/transformers.
//
// 384-dim, mean-pooled, L2-normalized. Runs on CPU via onnxruntime-web bundled
// with transformers.js. First use downloads the quantized model (~25MB) into
// AUTOCTXD_MODEL_DIR (default: ~/.claude/autoctxd/models).
//
// @xenova/transformers is an *optional* dependency — if it isn't installed,
// `check()` returns a friendly error pointing at `autoctxd embeddings install minilm`.

import { join } from "path";
import { homedir } from "os";
import type { EmbeddingProvider } from "./types";

const MODEL_ID = "Xenova/all-MiniLM-L6-v2";
const VECTOR_DIM = 384;

function modelDir(): string {
  return process.env.AUTOCTXD_MODEL_DIR || join(homedir(), ".claude", "autoctxd", "models");
}

let _extractor: any = null;
let _loadPromise: Promise<any> | null = null;

async function loadExtractor(): Promise<any> {
  if (_extractor) return _extractor;
  if (_loadPromise) return _loadPromise;

  _loadPromise = (async () => {
    let mod: any;
    try {
      mod = await import("@xenova/transformers");
    } catch (e) {
      throw new Error(
        "@xenova/transformers is not installed. Run `autoctxd embeddings install minilm` to add it."
      );
    }

    mod.env.allowLocalModels = false;
    mod.env.cacheDir = modelDir();

    _extractor = await mod.pipeline("feature-extraction", MODEL_ID, {
      quantized: true,
    });
    return _extractor;
  })();

  try {
    return await _loadPromise;
  } finally {
    _loadPromise = null;
  }
}

export class MiniLMProvider implements EmbeddingProvider {
  readonly name = "minilm" as const;
  readonly dim = VECTOR_DIM;
  readonly label = "MiniLM-L6-v2 via transformers.js (384-dim, ~25MB local model)";

  async check() {
    try {
      await import("@xenova/transformers");
      return { ok: true } as const;
    } catch {
      return {
        ok: false as const,
        reason: "@xenova/transformers not installed — run `autoctxd embeddings install minilm`",
      };
    }
  }

  async embed(text: string): Promise<Float32Array> {
    const extractor = await loadExtractor();
    const out = await extractor(text, { pooling: "mean", normalize: true });
    return new Float32Array(out.data as Float32Array);
  }

  async embedBatch(texts: string[]): Promise<Float32Array[]> {
    const extractor = await loadExtractor();
    const results: Float32Array[] = [];
    for (const t of texts) {
      const out = await extractor(t, { pooling: "mean", normalize: true });
      results.push(new Float32Array(out.data as Float32Array));
    }
    return results;
  }

  async dispose() {
    _extractor = null;
  }
}

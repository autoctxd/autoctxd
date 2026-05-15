// Provider selection and config persistence.
//
// Resolution order (highest priority first):
//   1. AUTOCTXD_EMBEDDING env var
//   2. data/config.json -> embeddingProvider
//   3. Default: "tfidf"
//
// Switching providers means subsequent embeddings live in a different vector
// space — re-embed existing summaries via `autoctxd embeddings switch <name>`
// (handled in the CLI).

import { join } from "path";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "fs";
import type { EmbeddingProvider, EmbeddingProviderName } from "./types";
import { TfidfProvider } from "./tfidf";
import { MiniLMProvider } from "./minilm";
import { OllamaProvider } from "./ollama";

interface Config {
  embeddingProvider?: EmbeddingProviderName;
}

function dataDir(): string {
  return process.env.AUTOCTXD_DATA_DIR || join(import.meta.dir, "..", "..", "..", "..", "data");
}

function configPath(): string {
  return process.env.AUTOCTXD_CONFIG_PATH || join(dataDir(), "config.json");
}

function readConfig(): Config {
  const path = configPath();
  if (!existsSync(path)) return {};
  try {
    return JSON.parse(readFileSync(path, "utf8")) as Config;
  } catch {
    return {};
  }
}

function writeConfig(cfg: Config): void {
  const path = configPath();
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, JSON.stringify(cfg, null, 2) + "\n");
}

export const ALL_PROVIDER_NAMES: readonly EmbeddingProviderName[] = ["tfidf", "minilm", "ollama"] as const;

function instantiate(name: EmbeddingProviderName): EmbeddingProvider {
  switch (name) {
    case "tfidf":
      return new TfidfProvider();
    case "minilm":
      return new MiniLMProvider();
    case "ollama":
      return new OllamaProvider();
  }
}

export function resolveProviderName(): EmbeddingProviderName {
  const env = process.env.AUTOCTXD_EMBEDDING?.toLowerCase();
  if (env === "tfidf" || env === "minilm" || env === "ollama") return env;

  const cfg = readConfig();
  if (cfg.embeddingProvider && ALL_PROVIDER_NAMES.includes(cfg.embeddingProvider)) {
    return cfg.embeddingProvider;
  }

  return "tfidf";
}

let _cached: EmbeddingProvider | null = null;
let _cachedName: EmbeddingProviderName | null = null;

export function getProvider(): EmbeddingProvider {
  const name = resolveProviderName();
  if (_cached && _cachedName === name) return _cached;
  _cached = instantiate(name);
  _cachedName = name;
  return _cached;
}

/** Build a fresh provider instance without affecting the singleton. For benchmarks. */
export function buildProvider(name: EmbeddingProviderName): EmbeddingProvider {
  return instantiate(name);
}

export async function setProvider(name: EmbeddingProviderName): Promise<void> {
  const cfg = readConfig();
  cfg.embeddingProvider = name;
  writeConfig(cfg);
  if (_cached?.dispose) await _cached.dispose().catch(() => {});
  _cached = null;
  _cachedName = null;
}

export function getConfiguredProviderName(): EmbeddingProviderName {
  return resolveProviderName();
}

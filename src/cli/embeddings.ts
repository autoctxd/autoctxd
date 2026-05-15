// `autoctxd embeddings` subcommands.
//
//   embeddings list                   show all providers and their availability
//   embeddings status                 show the active provider + diagnostics
//   embeddings switch <name> [--yes]  change the active provider; rebuilds the
//                                     vector table by re-embedding every summary
//                                     and decision in SQLite
//   embeddings reembed [--yes]        force-rebuild the vector table without
//                                     changing the provider (use after upgrading
//                                     the underlying model)

import {
  ALL_PROVIDER_NAMES,
  buildProvider,
  getConfiguredProviderName,
  setProvider,
} from "../db/vector/providers/factory";
import type { EmbeddingProviderName } from "../db/vector/providers/types";
import { getDb } from "../db/sqlite/schema";
import { addVector, dropTable } from "../db/vector/client";
import { generateEmbedding, clearEmbeddingCache } from "../db/vector/embeddings";

export async function runEmbeddingsCommand(args: string[]): Promise<number> {
  const sub = args[0];
  switch (sub) {
    case "list":
      return await listProviders();
    case "status":
      return await showStatus();
    case "switch":
      return await switchProvider(args[1], args.includes("--yes"));
    case "reembed":
      return await reembedAll(args.includes("--yes"));
    default:
      printHelp();
      return sub ? 1 : 0;
  }
}

function printHelp() {
  console.log(`
autoctxd embeddings — manage the embedding provider

  list                       list all providers with availability checks
  status                     show the active provider and diagnostics
  switch <name> [--yes]      change provider (tfidf | minilm | ollama)
                             re-embeds all stored summaries automatically
  reembed [--yes]            re-embed everything without changing provider
                             (run after upgrading the underlying model)

Environment overrides:
  AUTOCTXD_EMBEDDING       provider name (overrides config file)
  AUTOCTXD_OLLAMA_URL      default http://localhost:11434
  AUTOCTXD_OLLAMA_MODEL    default nomic-embed-text
  AUTOCTXD_MODEL_DIR       where transformers.js caches MiniLM (default ~/.claude/autoctxd/models)
`);
}

async function listProviders(): Promise<number> {
  const active = getConfiguredProviderName();
  console.log("");
  for (const name of ALL_PROVIDER_NAMES) {
    const p = buildProvider(name);
    const check = await p.check();
    const marker = name === active ? "→" : " ";
    const status = check.ok ? "ready" : "unavailable";
    console.log(`  ${marker} ${name.padEnd(8)} ${status.padEnd(12)} ${p.label}`);
    if (!check.ok) {
      console.log(`    └── ${check.reason}`);
    }
    if (p.dispose) await p.dispose().catch(() => {});
  }
  console.log("");
  return 0;
}

async function showStatus(): Promise<number> {
  const active = getConfiguredProviderName();
  const p = buildProvider(active);
  const check = await p.check();

  console.log("");
  console.log(`  Active provider: ${active}`);
  console.log(`  Label:           ${p.label}`);
  console.log(`  Dim:             ${p.dim}`);
  console.log(`  Status:          ${check.ok ? "ready" : "unavailable — " + check.reason}`);

  // Cache stats
  try {
    const db = getDb();
    const rows = db
      .prepare("SELECT provider, COUNT(*) as c FROM embeddings_cache GROUP BY provider")
      .all() as Array<{ provider: string; c: number }>;
    if (rows.length > 0) {
      console.log(`  Cache rows by provider:`);
      for (const r of rows) console.log(`    ${r.provider.padEnd(8)} ${r.c}`);
    }
  } catch {
    // ignore
  }

  console.log("");
  if (p.dispose) await p.dispose().catch(() => {});
  return check.ok ? 0 : 1;
}

async function switchProvider(target: string | undefined, yes: boolean): Promise<number> {
  if (!target || !ALL_PROVIDER_NAMES.includes(target as EmbeddingProviderName)) {
    console.error(`error: provider name required (one of: ${ALL_PROVIDER_NAMES.join(", ")})`);
    return 2;
  }
  const name = target as EmbeddingProviderName;

  // Verify the target provider is actually usable before we clear data
  const candidate = buildProvider(name);
  const check = await candidate.check();
  if (!check.ok) {
    console.error(`error: provider '${name}' is not available — ${check.reason}`);
    if (candidate.dispose) await candidate.dispose().catch(() => {});
    return 1;
  }
  if (candidate.dispose) await candidate.dispose().catch(() => {});

  const current = getConfiguredProviderName();
  if (current === name) {
    console.log(`Already using ${name}.`);
    return 0;
  }

  if (!yes) {
    console.log("");
    console.log(`This will switch from '${current}' to '${name}' and rebuild the vector index.`);
    console.log("Existing summaries are preserved; only the embeddings are recomputed.");
    console.log("Re-run with --yes to confirm.");
    console.log("");
    return 0;
  }

  console.log(`Switching ${current} → ${name} ...`);
  await setProvider(name);
  return await reembedAll(true);
}

async function reembedAll(yes: boolean): Promise<number> {
  const active = getConfiguredProviderName();
  const provider = buildProvider(active);
  const check = await provider.check();
  if (!check.ok) {
    console.error(`error: active provider '${active}' is not available — ${check.reason}`);
    if (provider.dispose) await provider.dispose().catch(() => {});
    return 1;
  }
  if (provider.dispose) await provider.dispose().catch(() => {});

  if (!yes) {
    console.log("");
    console.log(`This will rebuild the vector index using provider '${active}'.`);
    console.log("Re-run with --yes to confirm.");
    console.log("");
    return 0;
  }

  const db = getDb();
  const summaries = db
    .prepare("SELECT id, session_id, level, text, project_path, created_at FROM summaries ORDER BY id ASC")
    .all() as Array<{ id: number; session_id: string | null; level: number; text: string; project_path: string | null; created_at: string }>;
  const decisions = db
    .prepare("SELECT id, project_path, title, decision_text, created_at FROM decisions ORDER BY id ASC")
    .all() as Array<{ id: number; project_path: string | null; title: string; decision_text: string; created_at: string }>;

  console.log(`Dropping vector table and re-embedding ${summaries.length} summaries + ${decisions.length} decisions...`);
  await dropTable();
  clearEmbeddingCache();

  let n = 0;
  for (const s of summaries) {
    const v = await generateEmbedding(s.text);
    await addVector({
      id: `summary-${s.id}`,
      session_id: s.session_id || "",
      project_path: s.project_path || "",
      text: s.text,
      level: s.level,
      created_at: s.created_at,
      vector: Array.from(v),
    });
    n++;
    if (n % 25 === 0) process.stdout.write(`  ${n}/${summaries.length + decisions.length}\r`);
  }

  for (const d of decisions) {
    const v = await generateEmbedding(`${d.title} ${d.decision_text}`);
    await addVector({
      id: `decision-${d.id}`,
      session_id: "",
      project_path: d.project_path || "",
      text: `DECISION: ${d.title} — ${d.decision_text}`,
      level: 9,
      created_at: d.created_at,
      vector: Array.from(v),
    });
    n++;
    if (n % 25 === 0) process.stdout.write(`  ${n}/${summaries.length + decisions.length}\r`);
  }

  console.log(`  ${n}/${summaries.length + decisions.length}`);
  console.log(`Done. Provider '${active}' is now active with ${n} re-embedded items.`);
  return 0;
}

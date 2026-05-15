// Cross-provider benchmark: latency, vector dim, semantic discrimination.
//
// Run: bun run scripts/benchmark-embeddings.ts
//
// Skips Ollama if the daemon isn't reachable. MiniLM downloads ~25MB the first
// time. The output is the table that lives in the README under "Embedding
// providers — benchmark".

import { TfidfProvider } from "../src/db/vector/providers/tfidf";
import { MiniLMProvider } from "../src/db/vector/providers/minilm";
import { OllamaProvider } from "../src/db/vector/providers/ollama";
import type { EmbeddingProvider } from "../src/db/vector/providers/types";

// 12 dev-text pairs: one "anchor" plus a paraphrase ("positive") and an
// unrelated text ("negative"). We measure cos(anchor, positive) - cos(anchor,
// negative); larger gap = better semantic separation.
const PAIRS: Array<{ anchor: string; positive: string; negative: string }> = [
  {
    anchor: "Switched from JWT to iron-session for cookie-based auth",
    positive: "Replaced JWT with iron-session because we needed httpOnly cookies",
    negative: "Backfilled the user.tier column via SQL migration",
  },
  {
    anchor: "Refactored useState into useReducer for the cart flow",
    positive: "Moved cart state from multiple useState hooks into a reducer",
    negative: "Configured nginx reverse proxy and SSL termination",
  },
  {
    anchor: "Race condition in async event handler dropping clicks",
    positive: "Async handler is racing — clicks get lost when state updates overlap",
    negative: "Wrote markdown docs for the new CLI flag",
  },
  {
    anchor: "Implemented row-level security on documents in postgres",
    positive: "Added RLS policies so users only see their own documents",
    negative: "Bumped tailwind to v4 and removed config file",
  },
  {
    anchor: "Migrated from MySQL to PostgreSQL for JSONB support",
    positive: "Moved DB to postgres because we need native JSONB queries",
    negative: "Created Storybook stories for the new design system buttons",
  },
  {
    anchor: "Memory leak in WebSocket reconnect loop",
    positive: "Reconnect logic in the websocket client leaks listeners",
    negative: "Added GitHub Actions workflow to run bun test on push",
  },
  {
    anchor: "Choosing Hono over Express for edge runtime compatibility",
    positive: "Picked Hono because Express doesn't run on Cloudflare Workers",
    negative: "Renamed all snake_case props to camelCase across the codebase",
  },
  {
    anchor: "FTS5 query parser failing on punctuation in user input",
    positive: "SQLite full-text search throws on quotes and dashes from the form",
    negative: "Generated typescript types from OpenAPI spec",
  },
  {
    anchor: "Rate limiting per user on the /search endpoint",
    positive: "Added per-user rate limit middleware to the search route",
    negative: "Wrote a script to seed dev data with 1000 fake users",
  },
  {
    anchor: "Stripe webhook signature verification failing in production",
    positive: "Webhook from Stripe rejects with bad signature when deployed",
    negative: "Refactored the README and added the install one-liner",
  },
  {
    anchor: "Optimistic UI update with rollback on server reject",
    positive: "UI shows the change immediately and reverts if the API errors",
    negative: "Set up Lefthook for pre-commit lint and typecheck",
  },
  {
    anchor: "Bundle size regression after upgrading react-router",
    positive: "react-router v7 added 80KB to our production bundle",
    negative: "Patched the docker-compose file to mount a named volume",
  },
];

interface Result {
  name: string;
  dim: number;
  available: boolean;
  reason?: string;
  meanLatencyMs: number;
  meanGap: number; // mean of [cos(a,p) - cos(a,n)]
  meanCosPositive: number;
  meanCosNegative: number;
  discrimination: number; // % of pairs where cos(a,p) > cos(a,n)
}

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

async function bench(p: EmbeddingProvider): Promise<Result> {
  const check = await p.check();
  if (!check.ok) {
    return {
      name: p.name,
      dim: p.dim,
      available: false,
      reason: check.reason,
      meanLatencyMs: 0,
      meanGap: 0,
      meanCosPositive: 0,
      meanCosNegative: 0,
      discrimination: 0,
    };
  }

  // Warm-up
  await p.embed(PAIRS[0].anchor);

  const latencies: number[] = [];
  const cosPos: number[] = [];
  const cosNeg: number[] = [];
  let wins = 0;

  for (const pair of PAIRS) {
    const t0 = performance.now();
    const a = await p.embed(pair.anchor);
    const pos = await p.embed(pair.positive);
    const neg = await p.embed(pair.negative);
    latencies.push((performance.now() - t0) / 3);

    const cp = dot(a, pos);
    const cn = dot(a, neg);
    cosPos.push(cp);
    cosNeg.push(cn);
    if (cp > cn) wins++;
  }

  const mean = (xs: number[]) => xs.reduce((a, b) => a + b, 0) / xs.length;

  return {
    name: p.name,
    dim: p.dim,
    available: true,
    meanLatencyMs: mean(latencies),
    meanCosPositive: mean(cosPos),
    meanCosNegative: mean(cosNeg),
    meanGap: mean(cosPos) - mean(cosNeg),
    discrimination: (wins / PAIRS.length) * 100,
  };
}

async function main() {
  const providers: EmbeddingProvider[] = [
    new TfidfProvider(),
    new MiniLMProvider(),
    new OllamaProvider(),
  ];

  console.log(`\nBenchmarking ${providers.length} providers on ${PAIRS.length} dev-text pairs...\n`);

  const results: Result[] = [];
  for (const p of providers) {
    process.stdout.write(`  ${p.name.padEnd(8)} ... `);
    const r = await bench(p);
    if (r.available) {
      console.log(`${r.meanLatencyMs.toFixed(1)} ms/embed, gap ${r.meanGap.toFixed(3)}`);
    } else {
      console.log(`unavailable (${r.reason})`);
    }
    results.push(r);
    if (p.dispose) await p.dispose().catch(() => {});
  }

  console.log("");
  console.log("| Provider | Dim | Latency (ms/embed) | cos(a,positive) | cos(a,negative) | Gap | Wins |");
  console.log("|---|---:|---:|---:|---:|---:|---:|");
  for (const r of results) {
    if (!r.available) {
      console.log(`| ${r.name} | ${r.dim} | _unavailable_ | — | — | — | — |`);
      continue;
    }
    console.log(
      `| ${r.name} | ${r.dim} | ${r.meanLatencyMs.toFixed(1)} | ${r.meanCosPositive.toFixed(3)} | ${r.meanCosNegative.toFixed(3)} | ${r.meanGap.toFixed(3)} | ${r.discrimination.toFixed(0)}% |`
    );
  }
  console.log("");
  console.log(`Wins = % of pairs where cos(anchor, positive) > cos(anchor, negative). Higher is better.`);
  console.log(`Gap = mean cos(positive) - mean cos(negative). Higher is better.`);
}

await main();

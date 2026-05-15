// Spike: validate that @xenova/transformers loads and runs MiniLM in Bun.
// Measures: import time, model load time (cold + warm), single-text embed latency,
// batch latency, vector dim, and rough memory usage.
//
// Run: bun run scripts/spike-minilm.ts

const t0 = performance.now();

// @ts-expect-error — optional dep, may be absent
const { pipeline, env } = await import("@xenova/transformers");

const tImport = performance.now() - t0;

env.allowLocalModels = false;
env.cacheDir = `${process.env.HOME || process.env.USERPROFILE}/.claude/autoctxd/models`;

console.log("Loading model Xenova/all-MiniLM-L6-v2 (first run downloads ~25MB)...");

const tLoadStart = performance.now();
const extractor = await pipeline("feature-extraction", "Xenova/all-MiniLM-L6-v2", {
  quantized: true,
});
const tLoad = performance.now() - tLoadStart;

const samples = [
  "Switched from JWT to iron-session for cookie-based auth",
  "Refactored useState into useReducer for the cart flow",
  "Added migration 0042 to backfill user.tier",
  "Investigating race condition in async handler",
  "Implemented PostgreSQL row-level security on documents table",
];

// Warm-up
await extractor(samples[0], { pooling: "mean", normalize: true });

// Single-text latency
const tSingleStart = performance.now();
const out = await extractor(samples[0], { pooling: "mean", normalize: true });
const tSingle = performance.now() - tSingleStart;

const vec = Array.from(out.data as Float32Array);
const dim = vec.length;

// Batch latency
const tBatchStart = performance.now();
for (const s of samples) {
  await extractor(s, { pooling: "mean", normalize: true });
}
const tBatch = performance.now() - tBatchStart;

const mem = process.memoryUsage();

console.log("\n=== SPIKE RESULTS ===");
console.log(`Import @xenova/transformers: ${tImport.toFixed(0)} ms`);
console.log(`Model load (cold or cached):  ${tLoad.toFixed(0)} ms`);
console.log(`Single embed latency:         ${tSingle.toFixed(1)} ms`);
console.log(`Batch of ${samples.length} sequential:        ${tBatch.toFixed(1)} ms (avg ${(tBatch / samples.length).toFixed(1)} ms)`);
console.log(`Vector dim:                   ${dim}`);
console.log(`Vector L2 norm:               ${Math.sqrt(vec.reduce((a, b) => a + b * b, 0)).toFixed(4)}`);
console.log(`RSS memory:                   ${(mem.rss / 1024 / 1024).toFixed(0)} MB`);
console.log(`Heap used:                    ${(mem.heapUsed / 1024 / 1024).toFixed(0)} MB`);
console.log(`First 8 dims:                 [${vec.slice(0, 8).map((x) => x.toFixed(3)).join(", ")}]`);

// Quality smoke test: similar texts should be more similar
const a = Array.from(((await extractor("user authentication with JWT", { pooling: "mean", normalize: true })).data as Float32Array));
const b = Array.from(((await extractor("login flow using JSON web tokens", { pooling: "mean", normalize: true })).data as Float32Array));
const c = Array.from(((await extractor("postgres migration for documents table", { pooling: "mean", normalize: true })).data as Float32Array));

const cos = (x: number[], y: number[]) => x.reduce((s, xi, i) => s + xi * y[i], 0);
console.log(`\nSemantic check (should be high):  cos("auth JWT", "login JSON web tokens") = ${cos(a, b).toFixed(3)}`);
console.log(`Semantic check (should be lower): cos("auth JWT", "postgres migration")     = ${cos(a, c).toFixed(3)}`);

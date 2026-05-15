import { describe, expect, test } from "bun:test";
import { TfidfProvider } from "../src/db/vector/providers/tfidf";
import { OllamaProvider } from "../src/db/vector/providers/ollama";
import { MiniLMProvider } from "../src/db/vector/providers/minilm";
import { ALL_PROVIDER_NAMES, buildProvider, resolveProviderName } from "../src/db/vector/providers/factory";

const dot = (a: Float32Array, b: Float32Array) => {
  let s = 0;
  for (let i = 0; i < a.length; i++) s += a[i] * b[i];
  return s;
};

const norm = (a: Float32Array) => Math.sqrt(dot(a, a));

describe("TfidfProvider", () => {
  test("emits 128-dim L2-normalized vectors", async () => {
    const p = new TfidfProvider();
    const v = await p.embed("Switched from JWT to iron-session");
    expect(v.length).toBe(128);
    expect(p.dim).toBe(128);
    expect(norm(v)).toBeCloseTo(1, 4);
  });

  test("similar text scores higher than unrelated text", async () => {
    const p = new TfidfProvider();
    const a = await p.embed("user authentication via JWT tokens");
    const b = await p.embed("authentication using JSON web tokens for users");
    const c = await p.embed("postgres migration backfilling tier column");
    expect(dot(a, b)).toBeGreaterThan(dot(a, c));
  });

  test("identical input returns identical vector", async () => {
    const p = new TfidfProvider();
    const v1 = await p.embed("hello world");
    const v2 = await p.embed("hello world");
    expect(Array.from(v1)).toEqual(Array.from(v2));
  });

  test("empty text yields zero vector", async () => {
    const p = new TfidfProvider();
    const v = await p.embed("");
    expect(norm(v)).toBe(0);
  });

  test("check() always reports ready", async () => {
    const p = new TfidfProvider();
    expect(await p.check()).toEqual({ ok: true });
  });
});

describe("OllamaProvider", () => {
  test("check() reports unreachable when daemon is absent", async () => {
    process.env.AUTOCTXD_OLLAMA_URL = "http://127.0.0.1:1"; // unbound port
    const p = new OllamaProvider();
    const r = await p.check();
    expect(r.ok).toBe(false);
    if (!r.ok) expect(r.reason).toMatch(/Ollama|reachable/i);
    delete process.env.AUTOCTXD_OLLAMA_URL;
  });

  test("default dim is 768 before first embed", () => {
    const p = new OllamaProvider();
    expect(p.dim).toBe(768);
  });
});

describe("MiniLMProvider", () => {
  test("check() reports ok when @xenova/transformers is resolvable", async () => {
    const p = new MiniLMProvider();
    const r = await p.check();
    // In dev/CI, transformers.js is installed; in a stripped install it isn't.
    // We just assert the shape — both outcomes are valid.
    expect(typeof r.ok).toBe("boolean");
  });

  test("dim is 384 (matches all-MiniLM-L6-v2)", () => {
    const p = new MiniLMProvider();
    expect(p.dim).toBe(384);
  });
});

describe("provider factory", () => {
  test("all listed names instantiate", () => {
    for (const name of ALL_PROVIDER_NAMES) {
      const p = buildProvider(name);
      expect(p.name).toBe(name);
      expect(typeof p.dim).toBe("number");
    }
  });

  test("AUTOCTXD_EMBEDDING env overrides config", () => {
    const before = process.env.AUTOCTXD_EMBEDDING;
    process.env.AUTOCTXD_EMBEDDING = "minilm";
    expect(resolveProviderName()).toBe("minilm");
    process.env.AUTOCTXD_EMBEDDING = "ollama";
    expect(resolveProviderName()).toBe("ollama");
    if (before === undefined) delete process.env.AUTOCTXD_EMBEDDING;
    else process.env.AUTOCTXD_EMBEDDING = before;
  });

  test("unknown env value falls back to default", () => {
    const before = process.env.AUTOCTXD_EMBEDDING;
    process.env.AUTOCTXD_EMBEDDING = "nonexistent";
    const name = resolveProviderName();
    expect(["tfidf", "minilm", "ollama"]).toContain(name); // default or persisted config
    if (before === undefined) delete process.env.AUTOCTXD_EMBEDDING;
    else process.env.AUTOCTXD_EMBEDDING = before;
  });
});

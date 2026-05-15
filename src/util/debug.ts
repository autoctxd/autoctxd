// Debug logger - writes to data/debug.log when AUTOCTXD_DEBUG=1

import { appendFileSync, mkdirSync } from "fs";
import { join } from "path";

const DATA_DIR = join(import.meta.dir, "..", "..", "data");
const DEBUG_LOG = join(DATA_DIR, "debug.log");

export const isDebug = process.env.AUTOCTXD_DEBUG === "1" || process.env.AUTOCTXD_DEBUG === "true";

export function debug(scope: string, message: string, data?: unknown): void {
  if (!isDebug) return;
  try {
    mkdirSync(DATA_DIR, { recursive: true });
    const ts = new Date().toISOString();
    const extra = data !== undefined ? ` :: ${safeStringify(data)}` : "";
    appendFileSync(DEBUG_LOG, `[${ts}] [${scope}] ${message}${extra}\n`);
  } catch {
    // never crash Claude from debug
  }
}

export function timed<T>(scope: string, label: string, fn: () => T): T {
  if (!isDebug) return fn();
  const start = performance.now();
  try {
    const result = fn();
    debug(scope, `${label} took ${(performance.now() - start).toFixed(1)}ms`);
    return result;
  } catch (e) {
    debug(scope, `${label} FAILED after ${(performance.now() - start).toFixed(1)}ms: ${e}`);
    throw e;
  }
}

export async function timedAsync<T>(scope: string, label: string, fn: () => Promise<T>): Promise<T> {
  if (!isDebug) return fn();
  const start = performance.now();
  try {
    const result = await fn();
    debug(scope, `${label} took ${(performance.now() - start).toFixed(1)}ms`);
    return result;
  } catch (e) {
    debug(scope, `${label} FAILED after ${(performance.now() - start).toFixed(1)}ms: ${e}`);
    throw e;
  }
}

function safeStringify(data: unknown): string {
  try {
    const s = typeof data === "string" ? data : JSON.stringify(data);
    return s.length > 500 ? s.slice(0, 500) + "..." : s;
  } catch {
    return String(data);
  }
}

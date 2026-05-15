// Test setup: route DB to a temp file so tests never touch real user data.
// Imported by tests via preload to ensure env vars are set before schema loads.

import { tmpdir } from "os";
import { join } from "path";
import { mkdirSync, rmSync, existsSync } from "fs";

const TEST_DIR = join(tmpdir(), `autoctxd-test-${process.pid}`);
const TEST_VECTOR_DIR = join(TEST_DIR, "vector");

// Clean any leftover from a previous aborted run
if (existsSync(TEST_DIR)) {
  try { rmSync(TEST_DIR, { recursive: true, force: true }); } catch {}
}
mkdirSync(TEST_DIR, { recursive: true });
mkdirSync(TEST_VECTOR_DIR, { recursive: true });

process.env.AUTOCTXD_DATA_DIR = TEST_DIR;
process.env.AUTOCTXD_DB_PATH = join(TEST_DIR, "test.db");
process.env.AUTOCTXD_VECTOR_DIR = TEST_VECTOR_DIR;

// Best-effort cleanup when the test process exits
process.on("exit", () => {
  try { rmSync(TEST_DIR, { recursive: true, force: true }); } catch {}
});

// LanceDB vector database client for semantic search.
//
// The table holds vectors at whatever dimension the active embedding provider
// emits. If a query vector arrives with a mismatched dim (e.g. user just
// switched providers without re-embedding), searchSimilar returns [] rather
// than throwing — the CLI's `embeddings switch` command rebuilds the table.

import * as lancedb from "@lancedb/lancedb";
import { join } from "path";
import { mkdirSync } from "fs";
import { getActiveDim } from "./embeddings";

const DATA_DIR = process.env.AUTOCTXD_VECTOR_DIR
  || (process.env.AUTOCTXD_DATA_DIR ? join(process.env.AUTOCTXD_DATA_DIR, "vector") : join(import.meta.dir, "..", "..", "..", "data", "vector"));
const TABLE_NAME = "summaries";

let _db: any = null;
let _table: any = null;
let _tableDim: number | null = null;

export async function getVectorDb() {
  if (_db) return _db;
  mkdirSync(DATA_DIR, { recursive: true });
  _db = await lancedb.connect(DATA_DIR);
  return _db;
}

async function detectTableDim(table: any): Promise<number | null> {
  try {
    const sample = await table.query().limit(1).toArray();
    const v = sample?.[0]?.vector;
    if (Array.isArray(v)) return v.length;
    if (v && typeof v.length === "number") return v.length;
  } catch {
    // ignore
  }
  return null;
}

export async function getOrCreateTable() {
  const expectedDim = getActiveDim();
  if (_table && _tableDim === expectedDim) return _table;

  const db = await getVectorDb();

  try {
    _table = await db.openTable(TABLE_NAME);
    _tableDim = await detectTableDim(_table);
    // If existing table was built for a different dim, signal to caller via
    // _tableDim so dropTable() can be invoked from the CLI migration path.
  } catch {
    _table = await db.createTable(TABLE_NAME, [
      {
        id: "__init__",
        session_id: "",
        project_path: "",
        text: "",
        level: 0,
        created_at: "",
        vector: new Array(expectedDim).fill(0),
      },
    ]);
    _tableDim = expectedDim;
  }

  return _table;
}

export async function dropTable(): Promise<void> {
  const db = await getVectorDb();
  try {
    await db.dropTable(TABLE_NAME);
  } catch {
    // table may not exist
  }
  _table = null;
  _tableDim = null;
}

export function getCurrentTableDim(): number | null {
  return _tableDim;
}

export interface VectorRecord {
  id: string;
  session_id: string;
  project_path: string;
  text: string;
  level: number;
  created_at: string;
  vector: number[];
}

export async function addVector(record: VectorRecord): Promise<void> {
  const table = await getOrCreateTable();
  await table.add([record]);
}

export async function searchSimilar(
  queryVector: number[],
  limit = 5,
  projectFilter?: string
): Promise<VectorRecord[]> {
  const table = await getOrCreateTable();

  let query = table.search(queryVector).limit(limit);

  if (projectFilter) {
    query = query.where(`project_path = '${projectFilter.replace(/'/g, "''")}'`);
  }

  try {
    const results = await query.toArray();
    return results
      .filter((r: any) => r.id !== "__init__")
      .map((r: any) => ({
        id: r.id,
        session_id: r.session_id,
        project_path: r.project_path,
        text: r.text,
        level: r.level,
        created_at: r.created_at,
        vector: r.vector,
        _distance: r._distance,
      }));
  } catch {
    return [];
  }
}

export async function closeVectorDb(): Promise<void> {
  _table = null;
  _db = null;
}

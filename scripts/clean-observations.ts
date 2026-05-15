#!/usr/bin/env bun
import { getDb, closeDb } from "../src/db/sqlite/schema";
import { compressSession } from "../src/ai/compressor";

const db = getDb();
const sep = /[/\\]/;

// 1. Clean verbose Bash summaries: "Ran [desc]: command..." → "Bash: desc"
const bashObs = db.prepare("SELECT id, summary FROM observations WHERE summary LIKE 'Ran [%'").all() as any[];
let bu = 0;
for (const o of bashObs) {
  const m = o.summary.match(/^Ran \[(.+?)\]:/);
  if (m) {
    db.prepare("UPDATE observations SET summary = ? WHERE id = ?").run("Bash: " + m[1], o.id);
    bu++;
  }
}
console.log(`Cleaned ${bu} Bash summaries`);

// 2. Clean verbose Write summaries: "Wrote /path/file.ts (N chars): content" → "Created file.ts"
const writeObs = db.prepare("SELECT id, summary FROM observations WHERE summary LIKE 'Wrote %'").all() as any[];
let wu = 0;
for (const w of writeObs) {
  const m = w.summary.match(/^Wrote\s+(.+?)\s+\(/);
  if (m) {
    const parts = m[1].split(sep);
    db.prepare("UPDATE observations SET summary = ? WHERE id = ?").run("Created " + parts[parts.length - 1], w.id);
    wu++;
  }
}
console.log(`Cleaned ${wu} Write summaries`);

// 3. Clean verbose Edit summaries: "Edited /path/file.ts: old → new" → "Edited file.ts"
const editObs = db.prepare("SELECT id, summary FROM observations WHERE summary LIKE 'Edited %:%'").all() as any[];
let eu = 0;
for (const e of editObs) {
  const m = e.summary.match(/^Edited\s+(.+?):/);
  if (m) {
    const parts = m[1].split(sep);
    db.prepare("UPDATE observations SET summary = ? WHERE id = ?").run("Edited " + parts[parts.length - 1], e.id);
    eu++;
  }
}
console.log(`Cleaned ${eu} Edit summaries`);

// 4. Regenerate all summaries with new compressor
db.prepare("DELETE FROM summaries").run();
const sessions = db.prepare(`
  SELECT DISTINCT s.session_id, s.project_path
  FROM sessions s
  JOIN observations o ON s.session_id = o.session_id
`).all() as any[];

for (const sess of sessions) {
  const obs = db.prepare("SELECT * FROM observations WHERE session_id = ? ORDER BY timestamp").all(sess.session_id) as any[];
  if (obs.length === 0) continue;
  const summary = compressSession(obs, sess.project_path);
  db.prepare("INSERT INTO summaries (session_id, level, text, project_path) VALUES (?, 1, ?, ?)").run(
    sess.session_id, summary.text, sess.project_path
  );
  console.log(`  ${sess.session_id.slice(0, 8)}: ${summary.text.split("\n")[0]}`);
}

// 5. Fix "Edited C" entries where the regex broke on Windows paths
const broken = db.prepare("SELECT id, file_paths FROM observations WHERE summary LIKE 'Edited C'").all() as any[];
for (const b of broken) {
  if (b.file_paths) {
    const parts = b.file_paths.split(sep);
    const fname = parts[parts.length - 1] || b.file_paths;
    db.prepare("UPDATE observations SET summary = ? WHERE id = ?").run("Edited " + fname, b.id);
  }
}
if (broken.length > 0) console.log(`Fixed ${broken.length} broken Edit summaries`);

closeDb();
console.log("\nDone. All summaries regenerated with clean format.");

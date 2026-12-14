/**
 * Consistent online snapshot of the live SQLite database.
 * Uses `VACUUM INTO` — safe against a WAL-mode database while the server is
 * running (no torn copies, no need to stop the app). Keeps the 14 newest
 * snapshots in ./backups.
 *
 * Usage: npm run backup
 * Restore: stop the server, copy a snapshot over data/office-crm.sqlite, start again.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';

// Resolve against the repo root regardless of where npm invoked us from.
const REPO_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
const SRC = process.env.DB_FILE || path.join(REPO_ROOT, 'data', 'office-crm.sqlite');
const DEST_DIR = path.join(REPO_ROOT, 'backups');

if (!fs.existsSync(SRC)) {
  console.error(`Database not found at ${SRC} — nothing to back up.`);
  process.exit(1);
}

fs.mkdirSync(DEST_DIR, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
const dest = path.join(DEST_DIR, `office-crm-${stamp}.sqlite`);

const src = new DatabaseSync(SRC, { readOnly: true });
try {
  src.exec(`VACUUM INTO '${dest.replace(/'/g, "''")}'`);
} finally {
  src.close();
}

// Prune to the 14 newest snapshots.
const snapshots = fs
  .readdirSync(DEST_DIR)
  .filter((f) => f.startsWith('office-crm-') && f.endsWith('.sqlite'))
  .sort()
  .reverse();
for (const old of snapshots.slice(14)) {
  fs.unlinkSync(path.join(DEST_DIR, old));
}
console.log(`Backup written: ${dest} (${Math.min(snapshots.length, 14)} snapshot(s) kept)`);

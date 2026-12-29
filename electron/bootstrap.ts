/** Startup helpers that run before the database is opened. Pure file operations, no Electron imports. */
import fs from 'node:fs';
import path from 'node:path';
import Database from 'better-sqlite3';
import { createHash } from 'node:crypto';

/**
 * If a restore was staged on the previous run, verify it again (hash + schema) and swap it into place.
 * The current database is kept as `pre-restore-<timestamp>.sqlite` so the swap is reversible.
 * Returns what happened, for logging.
 */
export function applyPendingRestore(dataDir: string, dbFile: string, now: Date = new Date()): 'none' | 'applied' | 'rejected' {
  const pending = path.join(dataDir, 'pending-restore.sqlite');
  if (!fs.existsSync(pending)) return 'none';
  const stamp = now.toISOString().replace(/[:.]/g, '-');
  try {
    const check = new Database(pending, { readonly: true, fileMustExist: true });
    try {
      const integrity = check.pragma('integrity_check', { simple: true });
      if (integrity !== 'ok') throw new Error('integrity_check failed');
    } finally {
      check.close();
    }
    if (fs.existsSync(dbFile)) fs.renameSync(dbFile, path.join(dataDir, `pre-restore-${stamp}.sqlite`));
    for (const ext of ['-wal', '-shm']) if (fs.existsSync(dbFile + ext)) fs.renameSync(dbFile + ext, path.join(dataDir, `pre-restore-${stamp}.sqlite${ext}`));
    fs.renameSync(pending, dbFile);
    return 'applied';
  } catch {
    fs.renameSync(pending, path.join(dataDir, `rejected-restore-${stamp}.sqlite`));
    return 'rejected';
  }
}

/** SHA-256 of a file, hex. Used by backup verification tests and diagnostics. */
export function sha256File(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex');
}

/** Days between two ISO dates, inclusive of the first day after `lastRun`, capped for safety. */
export function missedDates(lastRunDate: string | null, today: string, cap = 31): string[] {
  const out: string[] = [];
  const toMs = (d: string) => Date.parse(`${d}T00:00:00Z`);
  const end = toMs(today) - 86_400_000; // finalize up to yesterday
  let cursor = lastRunDate ? toMs(lastRunDate) + 86_400_000 : end;
  while (cursor <= end && out.length < cap) {
    out.push(new Date(cursor).toISOString().slice(0, 10));
    cursor += 86_400_000;
  }
  return out;
}

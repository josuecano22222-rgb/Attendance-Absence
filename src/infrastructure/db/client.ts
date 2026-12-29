/** Opens the SQLite database, applies pragmas, and runs versioned migrations. */
import path from 'node:path';
import fs from 'node:fs';
import Database from 'better-sqlite3';
import { drizzle, type BetterSQLite3Database } from 'drizzle-orm/better-sqlite3';
import { migrate } from 'drizzle-orm/better-sqlite3/migrator';
import * as schema from './schema';

export type Db = BetterSQLite3Database<typeof schema>;

export interface OpenedDatabase {
  sqlite: Database.Database;
  db: Db;
  file: string;
}

export function openDatabase(file: string): OpenedDatabase {
  if (file !== ':memory:') fs.mkdirSync(path.dirname(file), { recursive: true });
  const sqlite = new Database(file);
  sqlite.pragma('journal_mode = WAL');
  sqlite.pragma('foreign_keys = ON');
  sqlite.pragma('busy_timeout = 5000');
  sqlite.pragma('synchronous = NORMAL');
  const db = drizzle(sqlite, { schema });
  return { sqlite, db, file };
}

export function migrationsFolder(): string {
  // Works from source (vitest) and from the bundled main process (resources/migrations is copied at build).
  const candidates = [
    path.join(__dirname, 'migrations'),
    path.resolve(process.cwd(), 'src/infrastructure/db/migrations'),
    path.resolve(__dirname, '../../src/infrastructure/db/migrations'),
  ];
  const found = candidates.find((c) => fs.existsSync(path.join(c, 'meta', '_journal.json')));
  if (!found) throw new Error('Migrations folder not found');
  return found;
}

/** Applies all pending migrations in order. Returns the number of migration files in the journal. */
export function runMigrations(opened: OpenedDatabase, folder = migrationsFolder()): number {
  migrate(opened.db, { migrationsFolder: folder });
  const journal = JSON.parse(fs.readFileSync(path.join(folder, 'meta', '_journal.json'), 'utf8')) as {
    entries: unknown[];
  };
  return journal.entries.length;
}

/** Number of migrations already applied (drizzle tracks them in __drizzle_migrations). */
export function appliedMigrationCount(sqlite: Database.Database): number {
  const exists = sqlite
    .prepare("SELECT name FROM sqlite_master WHERE type='table' AND name='__drizzle_migrations'")
    .get();
  if (!exists) return 0;
  return (sqlite.prepare('SELECT COUNT(*) AS n FROM __drizzle_migrations').get() as { n: number }).n;
}

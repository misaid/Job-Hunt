import fs from 'node:fs';
import path from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { DatabaseSync } from 'node:sqlite';
import type { Config } from '../config.js';
import { AppError } from '../errors.js';
import { SqliteStateStore } from './sqlite-state.js';
import { StateFile, acquireFileLock, type StateDoc, type StateStore } from './state.js';

const COLLECTIONS = ['campaigns', 'jobs', 'people', 'targets', 'interactions', 'approvals', 'variants', 'media'] as const;
const SIDECARS = ['-wal', '-shm', '-journal'];

/**
 * The state store for this data dir, migrating a legacy state.json into SQLite on first use.
 *
 * - state.db exists: use it (a state.json beside it is ignored).
 * - only state.json exists: build state.db.tmp from it, reopen and check it against the source,
 *   make it one self-contained file, rename it to state.db, then rename state.json to
 *   state.json.migrated. A crash at any point leaves either no state.db (the next start migrates
 *   again from the untouched state.json, discarding the leftover tmp) or a complete one.
 * - neither: an empty database.
 *
 * A state.json that is not valid JSON throws the store's INVALID_INPUT error before anything is
 * created. The migration holds state.json's lock, so two servers starting at once (or a legacy
 * writer) cannot interleave with it.
 */
export function openStateStore(config: Config, now: () => Date = () => new Date()): StateStore {
  const { dbPath, statePath } = config;
  if (fs.existsSync(dbPath)) return new SqliteStateStore(dbPath, now);
  if (!fs.existsSync(statePath)) return new SqliteStateStore(dbPath, now);

  const release = acquireFileLock(`${statePath}.lock`, statePath);
  try {
    // Another process may have finished the migration while we waited for the lock.
    if (fs.existsSync(dbPath) || !fs.existsSync(statePath)) return new SqliteStateStore(dbPath, now);
    // Parse first: a corrupt file throws here, before any file is created or removed.
    const source = new StateFile(statePath).doc();
    buildDatabase(dbPath, source, now);
    fs.renameSync(statePath, migratedName(statePath));
    syncDirectory(path.dirname(dbPath));
  } finally {
    release();
  }
  return new SqliteStateStore(dbPath, now);
}

/** Write `source` into a fresh state.db.tmp, verify it, and rename it into place. */
function buildDatabase(dbPath: string, source: StateDoc, now: () => Date): void {
  const tmp = `${dbPath}.tmp`;
  removeDatabaseFiles(tmp); // whatever a crashed run left behind
  try {
    const builder = new SqliteStateStore(tmp, now);
    try {
      builder.update((doc) => { Object.assign(doc, structuredClone(source)); });
    } finally {
      builder.close();
    }

    const check = new SqliteStateStore(tmp, now);
    try {
      verify(check.doc(), source, tmp);
    } finally {
      check.close();
    }

    // Fold the WAL into the main file so the rename moves one complete database.
    const raw = new DatabaseSync(tmp);
    try {
      raw.exec('PRAGMA wal_checkpoint(TRUNCATE)');
      raw.exec('PRAGMA journal_mode = DELETE');
    } finally {
      raw.close();
    }
    for (const suffix of SIDECARS) fs.rmSync(`${tmp}${suffix}`, { force: true });
    const fd = fs.openSync(tmp, 'r+');
    try { fs.fsyncSync(fd); } finally { fs.closeSync(fd); }
    fs.chmodSync(tmp, 0o600);
    fs.renameSync(tmp, dbPath);
    // Make the new directory entry durable before state.json is renamed away: a power cut must never
    // leave state.json.migrated with no state.db.
    syncDirectory(path.dirname(dbPath));
  } catch (err) {
    removeDatabaseFiles(tmp);
    throw err;
  }
}

function verify(built: StateDoc, source: StateDoc, file: string): void {
  const mismatches: string[] = [];
  for (const name of COLLECTIONS) {
    if (built[name].length !== source[name].length) mismatches.push(`${name}: ${built[name].length} of ${source[name].length}`);
  }
  if (!isDeepStrictEqual(built.settings, source.settings)) mismatches.push('settings');
  if (!isDeepStrictEqual(built.profile, source.profile)) mismatches.push('profile');
  if (mismatches.length > 0) {
    throw new AppError(
      'STATE_VERSION',
      `Migrating state.json to SQLite produced a database that does not match it (${mismatches.join(', ')}).`,
      'Nothing was changed: state.json is untouched and still in use. Report this with a copy of state.json.',
      { file, mismatches },
    );
  }
}

function removeDatabaseFiles(file: string): void {
  fs.rmSync(file, { force: true });
  for (const suffix of SIDECARS) fs.rmSync(`${file}${suffix}`, { force: true });
}

/** state.json.migrated, or a timestamped name if an older migration already holds that one. */
function migratedName(statePath: string): string {
  const plain = `${statePath}.migrated`;
  if (!fs.existsSync(plain)) return plain;
  return `${plain}-${new Date().toISOString().replace(/[:.]/g, '-')}`;
}

function syncDirectory(dir: string): void {
  let fd: number | undefined;
  try {
    fd = fs.openSync(dir, 'r');
    fs.fsyncSync(fd);
  } catch {
    // unsupported (Windows) or not permitted
  } finally {
    if (fd !== undefined) { try { fs.closeSync(fd); } catch { /* ignore */ } }
  }
}

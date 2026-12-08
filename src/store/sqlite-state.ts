import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { pathToFileURL } from 'node:url';
import { AppError } from '../errors.js';
import { CURRENT_STATE_VERSION, defaultState, migrateState } from './migrate.js';
import type { StateDoc, StateStore } from './state.js';

/** The StateDoc fields that are arrays of records, each stored as its own table. */
type CollectionName = { [K in keyof StateDoc]: StateDoc[K] extends unknown[] ? K : never }[keyof StateDoc];
type KeyOf<K extends CollectionName> = (element: StateDoc[K][number]) => string;

const byId = (element: { id: string }): string => element.id;

/**
 * One line per collection: the table name is the field name, the function gives the row key.
 * The mapped type makes a new StateDoc array field a compile error until it is listed here.
 */
const COLLECTION_KEYS: { [K in CollectionName]: KeyOf<K> } = {
  campaigns: byId,
  jobs: byId,
  people: byId,
  targets: (target) => `${target.campaignId}:${target.personId}`,
  interactions: byId,
  approvals: byId,
  variants: byId,
  media: byId,
  scheduledTasks: byId,
  taskRuns: byId,
  notifications: byId,
  draftContexts: byId,
  applyProfiles: byId,
  applyApplications: byId,
  applyDraftRequests: byId,
};
const COLLECTIONS = Object.keys(COLLECTION_KEYS) as CollectionName[];

/** Scalar StateDoc fields kept as JSON in the meta table. */
const META_KEYS = ['version', 'profile', 'settings'] as const;

const BACKUPS_KEPT = 5;
/** Hourly snapshots to keep (two days). */
const SNAPSHOTS_KEPT = 48;
const DEFAULT_BUSY_TIMEOUT_MS = 10_000;

// SQLite primary result codes (extended codes carry these in their low byte).
const SQLITE_CORRUPT = 11;
const SQLITE_BUSY = 5;
const SQLITE_LOCKED = 6;
const SQLITE_NOTADB = 26;

interface Row { key: string; json: string }
/** What a load saw in storage, so a write can touch only what changed. */
interface Stored { rows: Map<CollectionName, Row[]>; meta: Map<string, string> }

/** Read every table into a StateDoc, plus the raw rows so a write can diff against them. */
function loadState(db: DatabaseSync): { doc: StateDoc; stored: Stored } {
  const meta = new Map<string, string>();
  for (const row of db.prepare('SELECT key, value FROM meta').all()) {
    meta.set(String(row.key), String(row.value));
  }
  const rows = new Map<CollectionName, Row[]>();
  const raw: Record<string, unknown> = {};
  for (const name of COLLECTIONS) {
    const list = db.prepare(`SELECT id, json FROM ${name} ORDER BY pos`).all()
      .map((row) => ({ key: String(row.id), json: String(row.json) }));
    rows.set(name, list);
    raw[name] = list.map((row) => JSON.parse(row.json) as unknown);
  }
  const stored = { rows, meta };
  if (!meta.has('version')) return { doc: defaultState(), stored };
  for (const key of META_KEYS) {
    const value = meta.get(key);
    if (value !== undefined) raw[key] = JSON.parse(value) as unknown;
  }
  return { doc: migrateState(raw), stored };
}

function fileStamp(file: string): string {
  try {
    const stat = fs.statSync(file);
    return `${stat.ino}:${stat.mtimeMs}:${stat.size}`;
  } catch {
    return '-';
  }
}

/**
 * Load the state from `dbPath` without writing anything: no DDL, no pragmas that persist, and no
 * new files. For the dashboard, which must never take the write lock the MCP depends on.
 *
 * While a writer is connected its -wal and -shm files exist and a plain read-only connection
 * shares them. With no -wal file every commit is already in the main file, and a read-only
 * connection would create -wal/-shm and leave them behind, so the file is opened `immutable`
 * instead; if the main file changes during that read (a writer arrived and checkpointed) the read
 * is retried, and a read that cannot get a stable view throws.
 */
export function readStateReadOnly(dbPath: string): StateDoc {
  if (!fs.existsSync(dbPath)) throw new AppError('INVALID_INPUT', `No state database at ${dbPath}.`, 'Start the MCP once to create it.', { statePath: dbPath });
  for (let attempt = 0; attempt < 3; attempt++) {
    const live = fs.existsSync(`${dbPath}-wal`);
    const before = fileStamp(dbPath);
    let target: string | URL = dbPath;
    if (!live) {
      target = pathToFileURL(path.resolve(dbPath));
      target.searchParams.set('immutable', '1');
    }
    const db = new DatabaseSync(target, { readOnly: true });
    let doc: StateDoc;
    try {
      db.exec('BEGIN');
      try {
        const hasMeta = db.prepare("SELECT 1 AS present FROM sqlite_master WHERE type = 'table' AND name = 'meta'").get();
        doc = hasMeta ? loadState(db).doc : defaultState();
      } finally {
        db.exec('COMMIT');
      }
    } finally {
      db.close();
    }
    // A writer that only appended to a new -wal left the main file as read: stale but whole.
    if (live || fileStamp(dbPath) === before) return doc;
  }
  throw new AppError('STATE_BUSY', `${dbPath} kept changing while it was read.`, 'Retry in a moment.', { statePath: dbPath });
}

export interface SqliteStateStoreOptions {
  /** How long a writer waits for another connection's transaction. Tests shorten it. */
  busyTimeoutMs?: number;
}

/**
 * StateStore on a SQLite database (node:sqlite, WAL mode).
 *
 * Each collection is a table of JSON rows ordered by an autoincrement `pos`, so array order
 * round-trips exactly. `update` runs inside `BEGIN IMMEDIATE`, which serialises writers across
 * connections and processes the same way StateFile's lock file does, and writes back only the
 * rows that changed.
 */
export class SqliteStateStore implements StateStore {
  private db: DatabaseSync | null = null;
  private cached: StateDoc | null = null;
  private cachedVersion: number | null = null;
  private working: StateDoc | null = null;
  private readonly busyTimeoutMs: number;

  constructor(
    private readonly dbPath: string,
    private readonly now: () => Date = () => new Date(),
    options: SqliteStateStoreOptions = {},
  ) {
    this.busyTimeoutMs = options.busyTimeoutMs ?? DEFAULT_BUSY_TIMEOUT_MS;
  }

  doc(): StateDoc {
    if (this.working) return this.working;
    const db = this.open();
    return this.guard(() => {
      const version = this.dataVersion(db);
      if (this.cached && version === this.cachedVersion) return this.cached;
      db.exec('BEGIN');
      try {
        this.cached = loadState(db).doc;
        this.cachedVersion = version;
      } finally {
        db.exec('COMMIT');
      }
      return this.cached;
    });
  }

  update<T>(fn: (doc: StateDoc) => T): T {
    if (this.working) return fn(this.working);
    const db = this.open();
    this.keepPreUpgradeCopy(db);
    const pre = this.preMutationBackup(db);
    try {
      this.guard(() => db.exec('BEGIN IMMEDIATE'));
      try {
        // We hold the write lock, so no other connection can commit before we do: this version
        // is exactly the one our committed state will have from this connection's point of view.
        const version = this.dataVersion(db);
        const { doc, stored } = this.guard(() => loadState(db));
        this.working = doc;
        const result = fn(doc);
        this.guard(() => this.write(db, doc, stored));
        this.rotateBackups(pre);
        this.takeHourlySnapshot();
        this.guard(() => db.exec('COMMIT'));
        this.cached = doc;
        this.cachedVersion = version;
        return result;
      } catch (err) {
        // Storage is still the truth; drop the partial mutation and anything cached.
        try { db.exec('ROLLBACK'); } catch { /* no transaction left to roll back */ }
        this.cached = null;
        this.cachedVersion = null;
        throw err;
      } finally {
        this.working = null;
      }
    } finally {
      if (pre) fs.rmSync(pre, { force: true });
    }
  }

  /** Write the current document. Inside an update the commit writes it, so this is a no-op. */
  persist(): void {
    if (this.working) return;
    const doc = this.doc();
    const db = this.open();
    this.guard(() => {
      db.exec('BEGIN IMMEDIATE');
      try {
        const version = this.dataVersion(db);
        this.write(db, doc, loadState(db).stored);
        db.exec('COMMIT');
        this.cached = doc;
        this.cachedVersion = version;
      } catch (err) {
        try { db.exec('ROLLBACK'); } catch { /* ignore */ }
        throw err;
      }
    });
  }

  /** Snapshot the database beside itself. Returns the path, or null when no database exists yet. */
  backup(label: string): string | null {
    if (!fs.existsSync(this.dbPath)) return null;
    const target = `${this.dbPath}.${label}`;
    this.vacuumInto(this.open(), target);
    return target;
  }

  /** The connection settings in effect; for tests and diagnostics. */
  pragmas(): { journal_mode: string; synchronous: number; busy_timeout: number } {
    const db = this.open();
    const get = (sql: string): unknown => Object.values(db.prepare(sql).get() ?? {})[0];
    return {
      journal_mode: String(get('PRAGMA journal_mode')),
      synchronous: Number(get('PRAGMA synchronous')),
      busy_timeout: Number(get('PRAGMA busy_timeout')),
    };
  }

  close(): void {
    this.db?.close();
    this.db = null;
    this.cached = null;
    this.cachedVersion = null;
  }

  private open(): DatabaseSync {
    if (this.db) return this.db;
    fs.mkdirSync(path.dirname(this.dbPath), { recursive: true, mode: 0o700 });
    // Create the file ourselves so it is 0600 from the start; SQLite gives -wal/-shm the same mode.
    if (!fs.existsSync(this.dbPath)) fs.closeSync(fs.openSync(this.dbPath, 'a', 0o600));
    const db = new DatabaseSync(this.dbPath);
    try {
      this.guard(() => {
        db.exec(`PRAGMA busy_timeout = ${Math.max(0, Math.floor(this.busyTimeoutMs))}`);
        // Reading the header first means a non-SQLite file fails here, before anything is written.
        db.prepare('PRAGMA schema_version').get();
        db.exec('PRAGMA journal_mode = WAL');
        db.exec('PRAGMA synchronous = FULL');
        db.exec('BEGIN IMMEDIATE');
        try {
          db.exec('CREATE TABLE IF NOT EXISTS meta (key TEXT PRIMARY KEY, value TEXT)');
          for (const name of COLLECTIONS) {
            db.exec(`CREATE TABLE IF NOT EXISTS ${name} (
              pos INTEGER PRIMARY KEY AUTOINCREMENT, id TEXT NOT NULL UNIQUE, json TEXT NOT NULL)`);
          }
          db.exec('COMMIT');
        } catch (err) {
          try { db.exec('ROLLBACK'); } catch { /* ignore */ }
          throw err;
        }
      });
    } catch (err) {
      db.close();
      throw err;
    }
    this.db = db;
    return db;
  }

  /** Write `doc` over what `stored` says is in the database, touching only what changed. */
  private write(db: DatabaseSync, doc: StateDoc, stored: Stored): void {
    const upsertMeta = db.prepare('INSERT INTO meta (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value');
    for (const key of META_KEYS) {
      const json = JSON.stringify(doc[key]);
      if (stored.meta.get(key) !== json) upsertMeta.run(key, json);
    }

    for (const name of COLLECTIONS) {
      const old = stored.rows.get(name) ?? [];
      const next = this.rowsFor(name, doc[name]);
      const oldJson = new Map(old.map((row) => [row.key, row.json]));
      const nextKeys = new Set(next.map((row) => row.key));
      const survivors = old.filter((row) => nextKeys.has(row.key));
      // Positions can be kept when the new order is the old order, minus deletions, plus appends.
      const orderKept = survivors.every((row, i) => next[i]?.key === row.key);

      const insert = db.prepare(`INSERT INTO ${name} (id, json) VALUES (?, ?)`);
      if (!orderKept) {
        db.prepare(`DELETE FROM ${name}`).run();
        for (const row of next) insert.run(row.key, row.json);
        continue;
      }
      const remove = db.prepare(`DELETE FROM ${name} WHERE id = ?`);
      for (const row of old) if (!nextKeys.has(row.key)) remove.run(row.key);
      const change = db.prepare(`UPDATE ${name} SET json = ? WHERE id = ?`);
      for (const row of next.slice(0, survivors.length)) {
        if (oldJson.get(row.key) !== row.json) change.run(row.json, row.key);
      }
      for (const row of next.slice(survivors.length)) insert.run(row.key, row.json);
    }
  }

  /** Serialise a collection. A repeated key (bad import, old bug) gets a suffix rather than failing the write. */
  private rowsFor<K extends CollectionName>(name: K, elements: StateDoc[K]): Row[] {
    const keyOf = COLLECTION_KEYS[name] as (element: unknown) => string;
    const seen = new Map<string, number>();
    return (elements as unknown[]).map((element) => {
      const base = keyOf(element);
      const count = seen.get(base) ?? 0;
      seen.set(base, count + 1);
      return { key: count === 0 ? base : `${base}#${count}`, json: JSON.stringify(element) };
    });
  }

  /** A connection's data_version changes whenever another connection commits. */
  private dataVersion(db: DatabaseSync): number {
    return Number(db.prepare('PRAGMA data_version').get()?.data_version);
  }

  /**
   * Copy the state as it is before this mutation, to a file private to this call (VACUUM INTO
   * cannot run inside the transaction, so another writer may be doing the same at once). Skipped
   * for a database nothing has been written to. Best-effort.
   */
  private preMutationBackup(db: DatabaseSync): string | null {
    try {
      if (!db.prepare("SELECT 1 AS present FROM meta WHERE key = 'version'").get()) return null;
      const target = `${this.dbPath}.bak-pre-${process.pid}-${randomUUID().slice(0, 8)}`;
      this.vacuumInto(db, target);
      return target;
    } catch {
      return null;
    }
  }

  /**
   * Like StateFile's `state.json.v<N>.bak`: before the first write to a database whose schema version is
   * older than the current one, keep a copy of it as `<db>.v<N>.bak`, once. The rolling backups and hourly
   * snapshots age out within days; this one is how a bad upgrade is undone later. Best effort: failing to
   * write the copy never blocks the update.
   */
  private keepPreUpgradeCopy(db: DatabaseSync): void {
    let tmp: string | null = null;
    try {
      const row = db.prepare("SELECT value FROM meta WHERE key = 'version'").get();
      if (!row) return;
      const version: unknown = JSON.parse(String(row.value));
      if (typeof version !== 'number' || !Number.isInteger(version) || version < 1 || version >= CURRENT_STATE_VERSION) return;
      const copy = `${this.dbPath}.v${version}.bak`;
      if (fs.existsSync(copy)) return;
      // Written under a private name and renamed, so a half-written copy never looks like the real one.
      tmp = `${copy}.tmp-${process.pid}`;
      this.vacuumInto(db, tmp);
      fs.renameSync(tmp, copy);
      tmp = null;
    } catch {
      if (tmp) { try { fs.rmSync(tmp, { force: true }); } catch { /* best effort */ } }
    }
  }

  private vacuumInto(db: DatabaseSync, target: string): void {
    fs.rmSync(target, { force: true });
    this.guard(() => db.prepare('VACUUM INTO ?').run(target));
    fs.chmodSync(target, 0o600);
  }

  /** Same scheme as StateFile: the pre-mutation copy becomes .bak-1, older ones shift up to .bak-5. */
  private rotateBackups(pre: string | null): void {
    if (!pre) return;
    try {
      fs.rmSync(`${this.dbPath}.bak-${BACKUPS_KEPT}`, { force: true });
      for (let i = BACKUPS_KEPT - 1; i >= 1; i--) {
        const from = `${this.dbPath}.bak-${i}`;
        if (fs.existsSync(from)) fs.renameSync(from, `${this.dbPath}.bak-${i + 1}`);
      }
      fs.renameSync(pre, `${this.dbPath}.bak-1`);
    } catch {
      // Backups are a safety net; never fail a write because of them.
    }
  }

  /** The state as it was before the first write of each hour, pruned to the newest SNAPSHOTS_KEPT. */
  private takeHourlySnapshot(): void {
    try {
      const bucket = this.now().toISOString().slice(0, 13).replace(/[-:T]/g, '');
      const snap = `${this.dbPath}.snap-${bucket}`;
      const source = `${this.dbPath}.bak-1`;
      if (!fs.existsSync(snap) && fs.existsSync(source)) {
        fs.copyFileSync(source, snap);
        fs.chmodSync(snap, 0o600);
      }
      const dir = path.dirname(this.dbPath);
      const prefix = `${path.basename(this.dbPath)}.snap-`;
      // Exact names only: a snapshot opened with SQLite grows -wal/-shm sidecars that are not snapshots.
      const snaps = fs.readdirSync(dir)
        .filter((name) => name.startsWith(prefix) && /^\d{10}$/.test(name.slice(prefix.length)))
        .sort();
      for (const old of snaps.slice(0, Math.max(0, snaps.length - SNAPSHOTS_KEPT))) {
        fs.rmSync(path.join(dir, old), { force: true });
      }
    } catch {
      // A snapshot is a convenience; never let it fail a write.
    }
  }

  /** Run a SQLite call, turning lock timeouts and unreadable files into the store's AppErrors. */
  private guard<T>(fn: () => T): T {
    try {
      return fn();
    } catch (err) {
      const errcode = (err as { errcode?: unknown }).errcode;
      if (typeof errcode !== 'number' || err instanceof AppError) throw err;
      const primary = errcode & 0xff;
      if (primary === SQLITE_BUSY || primary === SQLITE_LOCKED) {
        throw new AppError(
          'STATE_BUSY',
          `Another process is still writing ${this.dbPath}.`,
          'Close duplicate jobhunt servers (or wait a moment) and retry. No data was changed.',
          { statePath: this.dbPath },
        );
      }
      if (primary === SQLITE_NOTADB || primary === SQLITE_CORRUPT) {
        throw new AppError(
          'INVALID_INPUT',
          `State database at ${this.dbPath} is not a readable SQLite database.`,
          `Inspect or move ${this.dbPath} aside, or restore it from a backup, then retry. The file has been left untouched.`,
          { statePath: this.dbPath },
        );
      }
      throw err;
    }
  }
}

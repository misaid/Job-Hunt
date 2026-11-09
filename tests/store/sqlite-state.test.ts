import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import type { Interaction, Target } from '../../src/types.js';

let dir: string;
let dbPath: string;

const interaction = (id: string): Interaction => ({
  id, type: 'invite_sent', personId: `per_${id}`, at: '2026-11-04T00:00:00.000Z', outcome: 'ok',
});

const target = (campaignId: string, personId: string, score = 1): Target => ({
  campaignId, personId, score,
  scoreBreakdown: {} as Target['scoreBreakdown'],
  status: 'discovered' as Target['status'],
  updatedAt: '2026-11-04T00:00:00.000Z',
});

const ids = (store: SqliteStateStore): string[] => store.doc().interactions.map((i) => i.id);

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-sqlite-'));
  dbPath = path.join(dir, 'state.db');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('SqliteStateStore', () => {
  it('creates the db file 0600 and sets WAL, synchronous FULL and busy_timeout', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => { doc.interactions.push(interaction('int_1')); });
    expect(fs.statSync(dbPath).mode & 0o777).toBe(0o600);
    const pragmas = store.pragmas();
    expect(pragmas.journal_mode).toBe('wal');
    expect(pragmas.synchronous).toBe(2);
    expect(pragmas.busy_timeout).toBe(10_000);
  });

  it('round-trips array order exactly, including reorders, removals and inserts', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => { for (const id of ['a', 'b', 'c', 'd']) doc.interactions.push(interaction(id)); });
    expect(ids(new SqliteStateStore(dbPath))).toEqual(['a', 'b', 'c', 'd']);

    // removal + append keeps relative order
    store.update((doc) => {
      doc.interactions.splice(1, 1);
      doc.interactions.push(interaction('e'));
    });
    expect(ids(new SqliteStateStore(dbPath))).toEqual(['a', 'c', 'd', 'e']);

    // reorder and insert in the middle
    store.update((doc) => {
      doc.interactions.reverse();
      doc.interactions.splice(2, 0, interaction('x'));
    });
    expect(ids(new SqliteStateStore(dbPath))).toEqual(['e', 'd', 'x', 'c', 'a']);

    // in-place edit keeps position
    store.update((doc) => { doc.interactions[1]!.text = 'edited'; });
    const reloaded = new SqliteStateStore(dbPath).doc().interactions;
    expect(reloaded.map((i) => i.id)).toEqual(['e', 'd', 'x', 'c', 'a']);
    expect(reloaded[1]!.text).toBe('edited');
  });

  it('keys targets by campaignId:personId', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => {
      doc.targets.push(target('cmp_1', 'per_1'), target('cmp_2', 'per_1'), target('cmp_1', 'per_2'));
    });
    store.update((doc) => { doc.targets[1]!.score = 9; });
    const raw = new DatabaseSync(dbPath, { readOnly: true });
    const rows = raw.prepare('SELECT id FROM targets ORDER BY pos').all().map((row) => row.id);
    raw.close();
    expect(rows).toEqual(['cmp_1:per_1', 'cmp_2:per_1', 'cmp_1:per_2']);
    expect(new SqliteStateStore(dbPath).doc().targets.map((t) => t.score)).toEqual([1, 9, 1]);
  });

  it('keeps duplicate keys instead of failing the write', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => { doc.targets.push(target('cmp_1', 'per_1', 1), target('cmp_1', 'per_1', 2)); });
    expect(new SqliteStateStore(dbPath).doc().targets.map((t) => t.score)).toEqual([1, 2]);
  });

  it('rolls back a throwing update and does not leave mutated objects in the cache', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => { doc.interactions.push(interaction('a')); });
    const before = store.doc();
    expect(() => store.update((doc) => {
      doc.interactions[0]!.text = 'mutated';
      doc.interactions.push(interaction('b'));
      doc.profile = { name: 'X' } as never;
      throw new Error('nope');
    })).toThrowError('nope');
    const after = store.doc();
    expect(after.interactions).toHaveLength(1);
    expect(after.interactions[0]!.text).toBeUndefined();
    expect(after.profile).toBeNull();
    expect(before.interactions[0]!.text).toBeUndefined();
  });

  it('runs nested updates on the same working document', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => {
      doc.interactions.push(interaction('outer'));
      store.update((inner) => {
        expect(inner).toBe(doc);
        inner.interactions.push(interaction('inner'));
      });
      expect(store.doc()).toBe(doc);
    });
    expect(ids(new SqliteStateStore(dbPath))).toEqual(['outer', 'inner']);
  });

  it('persist() writes changes made to the current document', () => {
    const store = new SqliteStateStore(dbPath);
    store.doc().interactions.push(interaction('p'));
    store.doc().settings.invitesPerDay = 2;
    store.persist();
    const fresh = new SqliteStateStore(dbPath).doc();
    expect(fresh.interactions.map((i) => i.id)).toEqual(['p']);
    expect(fresh.settings.invitesPerDay).toBe(2);
  });

  it('refuses a corrupt file with INVALID_INPUT and leaves it untouched', () => {
    const junk = 'this is not a sqlite database '.repeat(40);
    fs.writeFileSync(dbPath, junk);
    let caught: unknown;
    try { new SqliteStateStore(dbPath).doc(); } catch (err) { caught = err; }
    expect(caught).toBeInstanceOf(AppError);
    expect((caught as AppError).code).toBe('INVALID_INPUT');
    expect((caught as AppError).message).toContain(dbPath);
    expect(fs.readFileSync(dbPath, 'utf8')).toBe(junk);
    expect(fs.existsSync(`${dbPath}-wal`)).toBe(false);
  });

  it('throws STATE_BUSY when another connection holds the write lock past busy_timeout', () => {
    const store = new SqliteStateStore(dbPath, undefined, { busyTimeoutMs: 50 });
    store.update((doc) => { doc.interactions.push(interaction('a')); });
    const holder = new DatabaseSync(dbPath);
    holder.exec('BEGIN IMMEDIATE');
    try {
      let caught: unknown;
      try { store.update((doc) => { doc.interactions.push(interaction('b')); }); } catch (err) { caught = err; }
      expect((caught as AppError).code).toBe('STATE_BUSY');
    } finally {
      holder.exec('ROLLBACK');
      holder.close();
    }
    expect(ids(store)).toEqual(['a']);
  });

  it('rotates pre-mutation backups: .bak-1 appears after two updates, at most 5 kept', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => { doc.interactions.push(interaction('1')); });
    expect(fs.existsSync(`${dbPath}.bak-1`)).toBe(false);
    store.update((doc) => { doc.interactions.push(interaction('2')); });
    expect(fs.existsSync(`${dbPath}.bak-1`)).toBe(true);
    expect(fs.statSync(`${dbPath}.bak-1`).mode & 0o777).toBe(0o600);
    expect(ids(new SqliteStateStore(`${dbPath}.bak-1`))).toEqual(['1']);

    for (let i = 3; i <= 9; i++) store.update((doc) => { doc.interactions.push(interaction(String(i))); });
    const baks = fs.readdirSync(dir).filter((name) => /\.bak-\d+$/.test(name)).sort();
    expect(baks).toEqual(['state.db.bak-1', 'state.db.bak-2', 'state.db.bak-3', 'state.db.bak-4', 'state.db.bak-5']);
    expect(ids(new SqliteStateStore(`${dbPath}.bak-1`))).toHaveLength(8);
    expect(fs.readdirSync(dir).filter((name) => name.includes('bak-pre'))).toEqual([]);
  });

  it('takes an hourly snapshot and prunes to the newest 48', () => {
    for (let h = 0; h < 50; h++) {
      const day = String(1 + Math.floor(h / 24)).padStart(2, '0');
      fs.writeFileSync(`${dbPath}.snap-202611${day}${String(h % 24).padStart(2, '0')}`, 'old');
    }
    const store = new SqliteStateStore(dbPath, () => new Date('2026-11-05T13:20:00.000Z'));
    store.update((doc) => { doc.interactions.push(interaction('1')); });
    store.update((doc) => { doc.interactions.push(interaction('2')); });
    const snap = `${dbPath}.snap-2026110513`;
    expect(fs.existsSync(snap)).toBe(true);
    expect(ids(new SqliteStateStore(snap))).toEqual(['1']);
    const snaps = fs.readdirSync(dir).filter((name) => /\.snap-\d{10}$/.test(name)).sort();
    expect(snaps).toHaveLength(48);
    expect(snaps.at(-1)).toBe('state.db.snap-2026110513');
    expect(snaps[0]).toBe('state.db.snap-2026110103');
  });

  it('sees writes from another process immediately and loses none of them', async () => {
    const store = new SqliteStateStore(dbPath);
    store.doc();
    const modulePath = fileURLToPath(new URL('../../src/store/sqlite-state.ts', import.meta.url));
    const script = path.join(dir, 'child.mts');
    fs.writeFileSync(script, `
      import { SqliteStateStore } from ${JSON.stringify(modulePath)};
      const store = new SqliteStateStore(process.argv[2]);
      for (let i = 0; i < 25; i++) {
        store.update((doc) => { doc.interactions.push({ id: 'child_' + i, type: 'invite_sent', at: 'x', outcome: 'ok' }); });
      }
    `);
    const child = spawn(process.execPath, ['--import', 'tsx', script, dbPath], { stdio: ['ignore', 'ignore', 'pipe'] });
    let stderr = '';
    child.stderr.on('data', (chunk) => { stderr += String(chunk); });
    const exited = new Promise<number | null>((resolve) => child.on('exit', resolve));
    for (let i = 0; i < 25; i++) {
      store.update((doc) => { doc.interactions.push(interaction(`parent_${i}`)); });
    }
    expect(await exited, stderr).toBe(0);
    const all = ids(store);
    expect(all).toHaveLength(50);
    const childOrder = all.filter((id) => id.startsWith('child_'));
    const parentOrder = all.filter((id) => id.startsWith('parent_'));
    expect(childOrder).toEqual(Array.from({ length: 25 }, (_, i) => `child_${i}`));
    expect(parentOrder).toEqual(Array.from({ length: 25 }, (_, i) => `parent_${i}`));
  }, 30_000);
});

describe('SqliteStateStore pre-upgrade copy', () => {
  /** A database whose stored schema version is `version`, holding one interaction. */
  function dbAtVersion(version: number): void {
    const seed = new SqliteStateStore(dbPath);
    seed.update((doc) => { doc.interactions.push(interaction('old_1')); });
    seed.close();
    const db = new DatabaseSync(dbPath);
    db.prepare("UPDATE meta SET value = ? WHERE key = 'version'").run(String(version));
    db.close();
    for (const name of fs.readdirSync(dir)) if (name !== 'state.db') fs.rmSync(path.join(dir, name), { force: true });
  }
  const readBakVersion = (file: string): string => {
    const db = new DatabaseSync(file, { readOnly: true });
    try { return String(db.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value); } finally { db.close(); }
  };

  it('migrates a version 3 database to 4 and leaves a permanent .v3.bak holding the version 3 data', () => {
    dbAtVersion(3);
    const store = new SqliteStateStore(dbPath);
    expect(store.doc().version).toBe(4);
    store.update((doc) => { doc.interactions.push(interaction('new_1')); });
    const bak = `${dbPath}.v3.bak`;
    expect(fs.existsSync(bak)).toBe(true);
    expect(fs.statSync(bak).mode & 0o777).toBe(0o600);
    expect(readBakVersion(bak)).toBe('3');
    expect(ids(new SqliteStateStore(bak))).toEqual(['old_1']);
    expect(readBakVersion(dbPath)).toBe('4');
    expect(ids(store)).toEqual(['old_1', 'new_1']);
  });

  it('still has the .v3.bak, unchanged, after ten more writes (the rolling backups have moved on)', () => {
    dbAtVersion(3);
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => { doc.interactions.push(interaction('first')); });
    const bak = `${dbPath}.v3.bak`;
    const before = fs.readFileSync(bak);
    for (let i = 0; i < 10; i++) store.update((doc) => { doc.interactions.push(interaction(`more_${i}`)); });
    expect(fs.readFileSync(bak).equals(before)).toBe(true);
    expect(readBakVersion(bak)).toBe('3');
    expect(ids(new SqliteStateStore(bak))).toEqual(['old_1']);
    expect(fs.readdirSync(dir).filter((name) => /\.v\d+\.bak$/.test(name))).toEqual(['state.db.v3.bak']);
  });

  it('does not create a .v bak for a current-version database or a new one', () => {
    const store = new SqliteStateStore(dbPath);
    store.update((doc) => { doc.interactions.push(interaction('a')); });
    store.update((doc) => { doc.interactions.push(interaction('b')); });
    expect(fs.readdirSync(dir).filter((name) => /\.v\d+\.bak/.test(name))).toEqual([]);
  });

  it('does not overwrite an existing .v3.bak', () => {
    dbAtVersion(3);
    fs.writeFileSync(`${dbPath}.v3.bak`, 'earlier copy');
    new SqliteStateStore(dbPath).update((doc) => { doc.interactions.push(interaction('x')); });
    expect(fs.readFileSync(`${dbPath}.v3.bak`, 'utf8')).toBe('earlier copy');
  });

  it('a failure to write the copy does not block the update', () => {
    dbAtVersion(3);
    // A directory where the copy's temporary file would go makes writing the copy fail.
    fs.mkdirSync(`${dbPath}.v3.bak.tmp-${process.pid}`);
    const store = new SqliteStateStore(dbPath);
    expect(() => store.update((doc) => { doc.interactions.push(interaction('x')); })).not.toThrow();
    expect(ids(store)).toEqual(['old_1', 'x']);
    expect(readBakVersion(dbPath)).toBe('4');
    expect(fs.existsSync(`${dbPath}.v3.bak`)).toBe(false);
  });
});

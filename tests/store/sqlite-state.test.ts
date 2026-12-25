import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { fileURLToPath } from 'node:url';
import { beforeEach, describe, expect, it } from 'vitest';
import { AppError } from '../../src/errors.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import type { Interaction, Target } from '../../src/types.js';
import { useTempDir } from '../helpers/temp.js';

const tmp = useTempDir();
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
  dbPath = path.join(tmp.dir, 'state.db');
});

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
    const baks = fs.readdirSync(tmp.dir).filter((name) => /\.bak-\d+$/.test(name)).sort();
    expect(baks).toEqual(['state.db.bak-1', 'state.db.bak-2', 'state.db.bak-3', 'state.db.bak-4', 'state.db.bak-5']);
    expect(ids(new SqliteStateStore(`${dbPath}.bak-1`))).toHaveLength(8);
    expect(fs.readdirSync(tmp.dir).filter((name) => name.includes('bak-pre'))).toEqual([]);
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
    const snaps = fs.readdirSync(tmp.dir).filter((name) => /\.snap-\d{10}$/.test(name)).sort();
    expect(snaps).toHaveLength(48);
    expect(snaps.at(-1)).toBe('state.db.snap-2026110513');
    expect(snaps[0]).toBe('state.db.snap-2026110103');
  });

  it('sees writes from another process immediately and loses none of them', async () => {
    const store = new SqliteStateStore(dbPath);
    store.doc();
    const modulePath = fileURLToPath(new URL('../../src/store/sqlite-state.ts', import.meta.url));
    const script = path.join(tmp.dir, 'child.mts');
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

describe('SqliteStateStore schema version', () => {
  it('refuses a database from another schema version and leaves it untouched', () => {
    const seed = new SqliteStateStore(dbPath);
    seed.update((doc) => { doc.interactions.push(interaction('old_1')); });
    seed.close();
    for (const version of [3, 5]) {
      const db = new DatabaseSync(dbPath);
      db.prepare("UPDATE meta SET value = ? WHERE key = 'version'").run(String(version));
      db.close();
      const store = new SqliteStateStore(dbPath);
      expect(() => store.doc()).toThrow(expect.objectContaining({ code: 'STATE_VERSION' }));
      expect(() => store.update(() => undefined)).toThrow(expect.objectContaining({ code: 'STATE_VERSION' }));
      store.close();
      const check = new DatabaseSync(dbPath, { readOnly: true });
      expect(check.prepare("SELECT value FROM meta WHERE key = 'version'").get()?.value).toBe(String(version));
      check.close();
    }
  });

  it('refuses to start an empty database next to a leftover state.json', () => {
    const orphan = path.join(tmp.dir, 'orphan', 'state.db');
    fs.mkdirSync(path.dirname(orphan), { recursive: true });
    fs.writeFileSync(path.join(path.dirname(orphan), 'state.json'), '{}');
    expect(() => new SqliteStateStore(orphan).doc()).toThrow(expect.objectContaining({ code: 'STATE_VERSION' }));
    expect(fs.existsSync(orphan)).toBe(false);
  });
});

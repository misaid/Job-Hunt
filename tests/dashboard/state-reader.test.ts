import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { createStateReader } from '../../src/dashboard/state-reader.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import { useTempDir } from '../helpers/temp.js';

const tmp = useTempDir();

describe('createStateReader', () => {
  let dbPath: string;
  const interaction = (id: string) => ({ id, type: 'invite_sent' as const, personId: `per_${id}`, at: '2026-11-04T00:00:00.000Z', outcome: 'ok' as const });
  const listing = () => fs.readdirSync(tmp.dir).sort();

  beforeEach(() => { dbPath = path.join(tmp.dir, 'state.db'); });

  it('reads state.db through a read-only connection and never creates or modifies files', () => {
    const writer = new SqliteStateStore(dbPath);
    writer.update((doc) => { doc.interactions.push(interaction('a')); });
    writer.close();
    const files = listing();
    const mtime = fs.statSync(dbPath).mtimeMs;

    const reader = createStateReader(dbPath);
    expect(reader.read().interactions.map((i) => i.id)).toEqual(['a']);
    expect(reader.read().interactions.map((i) => i.id)).toEqual(['a']);
    expect(fs.statSync(dbPath).mtimeMs).toBe(mtime);
    expect(listing()).toEqual(files);
  });

  it('reads a SQLite db while another connection writes, without touching the db file', () => {
    const writer = new SqliteStateStore(dbPath);
    writer.update((doc) => { doc.interactions.push(interaction('a')); });
    const reader = createStateReader(dbPath);
    expect(reader.read().interactions.map((i) => i.id)).toEqual(['a']);

    // The writer's connection stays open (WAL present): every commit is picked up on the next read.
    writer.update((doc) => { doc.interactions.push(interaction('b')); });
    const files = listing();
    const mtime = fs.statSync(dbPath).mtimeMs;
    expect(reader.read().interactions.map((i) => i.id)).toEqual(['a', 'b']);
    expect(fs.statSync(dbPath).mtimeMs).toBe(mtime);
    expect(listing()).toEqual(files);

    writer.update((doc) => { doc.interactions.push(interaction('c')); });
    expect(reader.read().interactions.map((i) => i.id)).toEqual(['a', 'b', 'c']);
    writer.close();
  });

  it('keeps the last good document when state.db becomes unreadable', () => {
    const writer = new SqliteStateStore(dbPath);
    writer.update((doc) => { doc.interactions.push(interaction('a')); });
    writer.close();
    const reader = createStateReader(dbPath);
    expect(reader.read().interactions).toHaveLength(1);

    fs.writeFileSync(dbPath, 'this is not a sqlite database at all, just text');
    expect(reader.read().interactions).toHaveLength(1);
  });

  it('serves an empty document when there is no database yet', () => {
    const doc = createStateReader(dbPath).read();
    expect(doc.version).toBe(4);
    expect(doc.interactions).toEqual([]);
    expect(listing()).toEqual([]);
  });
});

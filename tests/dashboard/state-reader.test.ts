import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStateReader } from '../../src/dashboard/state-reader.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';

let dir: string;
let statePath: string;

const write = (body: unknown) => fs.writeFileSync(statePath, JSON.stringify(body), { mode: 0o600 });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  statePath = path.join(dir, 'state.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('createStateReader', () => {
  it('returns an empty document when no state file exists yet', () => {
    const doc = createStateReader(statePath).read();
    expect(doc.version).toBe(2);
    expect(doc.campaigns).toEqual([]);
    expect(doc.media).toEqual([]);
  });

  it('picks up a rewrite between two reads', () => {
    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }] });
    const reader = createStateReader(statePath);
    expect(reader.read().campaigns).toHaveLength(1);

    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }, { id: 'cmp_2', company: 'Globex' }] });
    expect(reader.read().campaigns).toHaveLength(2);
  });

  it('serves the last good parse when the file is mid-write garbage', () => {
    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }] });
    const reader = createStateReader(statePath);
    expect(reader.read().campaigns).toHaveLength(1);

    fs.writeFileSync(statePath, '{"version":1,"campaigns"[', { mode: 0o600 });
    expect(reader.read().campaigns).toHaveLength(1);
  });

  it('falls back to an empty document when the file appears after a missing read', () => {
    const reader = createStateReader(statePath);
    expect(reader.read().campaigns).toEqual([]);
    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }] });
    expect(reader.read().campaigns).toHaveLength(1);
  });
});

describe('createStateReader on SQLite', () => {
  let dbPath: string;
  const interaction = (id: string) => ({ id, type: 'invite_sent' as const, personId: `per_${id}`, at: '2026-11-04T00:00:00.000Z', outcome: 'ok' as const });
  const listing = () => fs.readdirSync(dir).sort();

  beforeEach(() => { dbPath = path.join(dir, 'state.db'); });

  it('reads state.db through a read-only connection and never creates or modifies files', () => {
    const writer = new SqliteStateStore(dbPath);
    writer.update((doc) => { doc.interactions.push(interaction('a')); });
    writer.close();
    const files = listing();
    const mtime = fs.statSync(dbPath).mtimeMs;

    const reader = createStateReader(statePath, dbPath);
    expect(reader.read().interactions.map((i) => i.id)).toEqual(['a']);
    expect(reader.read().interactions.map((i) => i.id)).toEqual(['a']);
    expect(fs.statSync(dbPath).mtimeMs).toBe(mtime);
    expect(listing()).toEqual(files);
  });

  it('reads a SQLite db while another connection writes, without touching the db file', () => {
    const writer = new SqliteStateStore(dbPath);
    writer.update((doc) => { doc.interactions.push(interaction('a')); });
    const reader = createStateReader(statePath, dbPath);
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

  it('prefers state.db over a legacy state.json', () => {
    write({ version: 1, campaigns: [{ id: 'cmp_json', company: 'Json' }] });
    const writer = new SqliteStateStore(dbPath);
    writer.update((doc) => { doc.interactions.push(interaction('db')); });
    writer.close();
    const doc = createStateReader(statePath, dbPath).read();
    expect(doc.campaigns).toEqual([]);
    expect(doc.interactions.map((i) => i.id)).toEqual(['db']);
  });

  it('keeps the last good document when state.db becomes unreadable', () => {
    const writer = new SqliteStateStore(dbPath);
    writer.update((doc) => { doc.interactions.push(interaction('a')); });
    writer.close();
    const reader = createStateReader(statePath, dbPath);
    expect(reader.read().interactions).toHaveLength(1);

    fs.writeFileSync(dbPath, 'this is not a sqlite database at all, just text');
    expect(reader.read().interactions).toHaveLength(1);
  });

  it('serves an empty document when neither file exists', () => {
    expect(createStateReader(statePath, dbPath).read().interactions).toEqual([]);
    expect(listing()).toEqual([]);
  });
});

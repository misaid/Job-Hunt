import fs from 'node:fs';
import path from 'node:path';
import { beforeEach, describe, expect, it } from 'vitest';
import { defaultState } from '../../src/store/state.js';
import { SqliteStateStore } from '../../src/store/sqlite-state.js';
import type { Interaction } from '../../src/types.js';
import { useTempDir } from '../helpers/temp.js';

const make = (filePath: string): SqliteStateStore => new SqliteStateStore(filePath);

const interaction = (id: string): Interaction => ({
  id, type: 'invite_sent', personId: `per_${id}`, at: '2026-11-04T00:00:00.000Z', outcome: 'ok',
});

describe('StateStore contract', () => {
  const tmp = useTempDir();
  let filePath: string;

  beforeEach(() => {
    filePath = path.join(tmp.dir, 'state.db');
  });

  it('empty store returns defaultState', () => {
    expect(make(filePath).doc()).toEqual(defaultState());
  });

  it('update persists and doc() reflects it', () => {
    const store = make(filePath);
    const result = store.update((doc) => {
      doc.interactions.push(interaction('int_1'));
      doc.settings.invitesPerDay = 3;
      return 'done';
    });
    expect(result).toBe('done');
    expect(store.doc().interactions.map((i) => i.id)).toEqual(['int_1']);
    const fresh = make(filePath).doc();
    expect(fresh.interactions.map((i) => i.id)).toEqual(['int_1']);
    expect(fresh.settings.invitesPerDay).toBe(3);
  });

  it('thrown update leaves no partial change', () => {
    const store = make(filePath);
    store.update((doc) => { doc.interactions.push(interaction('int_1')); });
    expect(() => store.update((doc) => {
      doc.interactions.push(interaction('int_2'));
      doc.settings.invitesPerDay = 99;
      throw new Error('boom');
    })).toThrowError('boom');
    expect(store.doc().interactions.map((i) => i.id)).toEqual(['int_1']);
    expect(store.doc().settings.invitesPerDay).toBe(defaultState().settings.invitesPerDay);
    expect(make(filePath).doc().interactions.map((i) => i.id)).toEqual(['int_1']);
  });

  it("two stores on one path see each other's writes", () => {
    const a = make(filePath);
    const b = make(filePath);
    expect(b.doc().interactions).toEqual([]);
    a.update((doc) => { doc.interactions.push(interaction('int_a')); });
    expect(b.doc().interactions.map((i) => i.id)).toEqual(['int_a']);
    b.update((doc) => { doc.interactions.push(interaction('int_b')); });
    expect(a.doc().interactions.map((i) => i.id)).toEqual(['int_a', 'int_b']);
  });

  it('concurrent updates from two instances lose nothing', () => {
    const a = make(filePath);
    const b = make(filePath);
    a.doc();
    b.doc(); // both caches warm and about to go stale
    const expected: string[] = [];
    for (let i = 0; i < 10; i++) {
      const store = i % 2 === 0 ? a : b;
      const id = `int_${i}`;
      store.update((doc) => { doc.interactions.push(interaction(id)); });
      expected.push(id);
    }
    expect(a.doc().interactions.map((i) => i.id)).toEqual(expected);
    expect(b.doc().interactions.map((i) => i.id)).toEqual(expected);
    expect(make(filePath).doc().interactions.map((i) => i.id)).toEqual(expected);
  });

  it('backup copies readable data', () => {
    const store = make(filePath);
    expect(store.backup('manual')).toBeNull();
    store.update((doc) => {
      doc.interactions.push(interaction('int_1'));
      doc.settings.invitesPerDay = 4;
    });
    const target = store.backup('manual');
    expect(target).toBe(`${filePath}.manual`);
    expect(fs.statSync(target!).mode & 0o777).toBe(0o600);
    const copy = make(target!).doc();
    expect(copy.interactions.map((i) => i.id)).toEqual(['int_1']);
    expect(copy.settings.invitesPerDay).toBe(4);
  });
});

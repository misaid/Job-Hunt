import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';

let dir: string;
let store: Store;

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-27T20:00:00Z') });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

const person = () => store.upsertPerson({ profileSlug: 'dana', name: 'Dana Reed', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1 });

describe('saveThread', () => {
  it('keeps the whole conversation that was read, with when it was read', () => {
    const p = person();
    const saved = store.saveThread(p.id, [{ direction: 'in', text: 'Hello', atText: '1:47 PM' }, { direction: 'out', text: 'Hi Dana' }]);
    expect(saved.thread).toEqual({ readAt: '2026-10-27T20:00:00.000Z', messages: [{ direction: 'in', text: 'Hello', atText: '1:47 PM' }, { direction: 'out', text: 'Hi Dana' }] });
    expect(store.getPerson(p.id).thread?.messages).toHaveLength(2);
  });

  it('replaces the earlier snapshot rather than appending to it', () => {
    const p = person();
    store.saveThread(p.id, [{ direction: 'in', text: 'one' }]);
    store.saveThread(p.id, [{ direction: 'in', text: 'one' }, { direction: 'in', text: 'two' }]);
    expect(store.getPerson(p.id).thread?.messages.map((m) => m.text)).toEqual(['one', 'two']);
  });

  it('writes no interactions and touches nobody else', () => {
    const p = person();
    const other = store.upsertPerson({ profileSlug: 'bo', name: 'Bo Low', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/bo/', degree: 1 });
    store.saveThread(p.id, [{ direction: 'in', text: 'x' }]);
    expect(store.raw().interactions).toHaveLength(0);
    expect(store.getPerson(other.id).thread).toBeUndefined();
  });

  it('reports an unknown person', () => {
    expect(() => store.saveThread('per_missing', [])).toThrowError(/No person/);
  });
});

describe('markThreadChecked', () => {
  it('notes the check on the person without touching the thread or writing an interaction', () => {
    const p = person();
    store.saveThread(p.id, [{ direction: 'in', text: 'Hello' }]);
    store.setThreadSentiment(p.id, 'positive');
    const before = JSON.stringify(store.getPerson(p.id).thread);
    const marked = store.markThreadChecked(p.id);
    expect(marked.threadCheckedAt).toBe('2026-10-27T20:00:00.000Z');
    expect(JSON.stringify(store.getPerson(p.id).thread)).toBe(before);
    expect(store.raw().interactions).toHaveLength(0);
  });

  it('survives an import round trip', async () => {
    const { sanitizeImport } = await import('../../src/store/import.js');
    const p = person();
    store.markThreadChecked(p.id);
    const { state } = sanitizeImport(JSON.parse(JSON.stringify(store.raw())), new Date('2026-10-28T00:00:00Z'));
    expect(state.people.find((x) => x.id === p.id)?.threadCheckedAt).toBe('2026-10-27T20:00:00.000Z');
  });
});

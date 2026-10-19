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
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date() });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('variants', () => {
  it('creates and updates variants by id', () => {
    const created = store.saveVariant({ name: 'advice-first', stage: 'first_message', template: 'Hi {{first_name}}' });
    expect(created.id.startsWith('var_')).toBe(true);
    const updated = store.saveVariant({ id: created.id, name: 'advice-first', stage: 'first_message', template: 'Hey {{first_name}}' });
    expect(updated.template).toBe('Hey {{first_name}}');
    expect(store.raw().variants).toHaveLength(1);
    expect(store.listVariants()).toHaveLength(1);
  });

  it('rejects an unknown variant id and an empty name', () => {
    expect(() => store.saveVariant({ id: 'var_missing', name: 'x', stage: 'first_message', template: 't' }))
      .toThrowError(/No variant/);
    expect(() => store.saveVariant({ name: '  ', stage: 'first_message', template: 't' }))
      .toThrowError(/name is required/);
  });
});

describe('settings', () => {
  it('returns spec defaults and applies partial updates', () => {
    expect(store.getSettings().invitesPerDay).toBe(10);
    expect(store.getSettings().invitesPerWeek).toBe(40);
    expect(store.getSettings().messagesPerDay).toBe(25);
    expect(store.getSettings().minDelayMs).toBe(3000);
    expect(store.getSettings().maxDelayMs).toBe(9000);
    const updated = store.updateSettings({ invitesPerDay: 3 });
    expect(updated.invitesPerDay).toBe(3);
    expect(updated.invitesPerWeek).toBe(40);
    expect(store.getSettings().invitesPerDay).toBe(3);
  });

  it('rejects negative caps and a min delay above the max', () => {
    expect(() => store.updateSettings({ invitesPerDay: -1 })).toThrowError(/invitesPerDay/);
    expect(() => store.updateSettings({ minDelayMs: 5000, maxDelayMs: 1000 })).toThrowError(/minDelayMs/);
  });

  it('accepts zero caps, which means "refuse everything"', () => {
    expect(store.updateSettings({ invitesPerDay: 0 }).invitesPerDay).toBe(0);
  });
});

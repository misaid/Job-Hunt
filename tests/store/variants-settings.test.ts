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

  it('assigns M1, M2 for first messages, F1 for follow-ups and N1 for connection notes', () => {
    expect(store.saveVariant({ name: 'a', stage: 'first_message', template: '' }).code).toBe('M1');
    expect(store.saveVariant({ name: 'b', stage: 'first_message', template: '' }).code).toBe('M2');
    expect(store.saveVariant({ name: 'c', stage: 'follow_up', template: '' }).code).toBe('F1');
    expect(store.saveVariant({ name: 'd', stage: 'connection_note', template: '' }).code).toBe('N1');
  });

  it('keeps the code when a variant is updated, even if its stage changes', () => {
    const created = store.saveVariant({ name: 'a', stage: 'first_message', template: '' });
    const moved = store.saveVariant({ id: created.id, name: 'a', stage: 'follow_up', template: '' });
    expect(moved.code).toBe('M1');
    expect(store.saveVariant({ name: 'b', stage: 'follow_up', template: '' }).code).toBe('F1');
    // M1 is still held by the moved variant, so a new first message is M2.
    expect(store.saveVariant({ name: 'c', stage: 'first_message', template: '' }).code).toBe('M2');
  });

  it('numbers from the highest existing suffix', () => {
    store.saveVariant({ name: 'a', stage: 'first_message', template: '' });
    store.saveVariant({ name: 'b', stage: 'first_message', template: '' });
    store.update((doc) => { doc.variants = doc.variants.filter((v) => v.code !== 'M1'); });
    expect(store.saveVariant({ name: 'c', stage: 'first_message', template: '' }).code).toBe('M3');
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

  it('defaults quiet hours to disabled, 22:00-7:00', () => {
    expect(store.getSettings()).toMatchObject({ quietHoursEnabled: false, quietHoursStartHour: 22, quietHoursEndHour: 7 });
  });

  it('updates quiet hours independently', () => {
    const updated = store.updateSettings({ quietHoursEnabled: true, quietHoursStartHour: 21, quietHoursEndHour: 8 });
    expect(updated).toMatchObject({ quietHoursEnabled: true, quietHoursStartHour: 21, quietHoursEndHour: 8 });
  });

  it('rejects an hour outside 0-23 and a non-boolean enabled flag', () => {
    expect(() => store.updateSettings({ quietHoursStartHour: 24 })).toThrowError(/quietHoursStartHour/);
    expect(() => store.updateSettings({ quietHoursEndHour: -1 })).toThrowError(/quietHoursEndHour/);
    expect(() => store.updateSettings({ quietHoursEnabled: 'yes' as unknown as boolean })).toThrowError(/quietHoursEnabled/);
  });
});

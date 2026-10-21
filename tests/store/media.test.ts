import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { RawPerson } from '../../src/types.js';

let dir: string;
let store: Store;
const NOW = new Date('2026-10-20T12:00:00.000Z');

const raw = (slug: string): RawPerson => ({
  profileSlug: slug, name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/${slug}`, degree: 2,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('Store media', () => {
  it('creates one record per (kind, key) and refreshes it on recapture', () => {
    const first = store.upsertMedia({ kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', source: 'search' });
    expect(first.id).toMatch(/^med_/);
    expect(first.capturedAt).toBe(NOW.toISOString());

    store.upsertMedia({ kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', source: 'backfill' });
    expect(store.listMedia()).toHaveLength(1);
    expect(store.getMedia('person', 'dana-reed')?.source).toBe('backfill');
  });

  it('keeps a person and a company with the same key apart', () => {
    store.upsertMedia({ kind: 'person', key: 'acme', file: 'media/people/acme.png', source: 'search' });
    store.upsertMedia({ kind: 'company', key: 'acme', file: 'media/companies/acme.png', source: 'company_page' });
    expect(store.listMedia()).toHaveLength(2);
    expect(store.getMedia('company', 'acme')?.file).toBe('media/companies/acme.png');
  });

  it('returns undefined for a key that was never captured', () => {
    expect(store.getMedia('person', 'nobody')).toBeUndefined();
  });

  it('loads a state file that predates the media collection', () => {
    fs.writeFileSync(path.join(dir, 'state.json'), JSON.stringify({ version: 1, campaigns: [] }), { mode: 0o600 });
    const legacy = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
    expect(legacy.raw().media).toEqual([]);
    expect(legacy.listMedia()).toEqual([]);
    expect(legacy.getMedia('person', 'dana-reed')).toBeUndefined();
  });

  it('lists every stored person for backfill walking', () => {
    store.upsertPerson(raw('dana-reed'));
    store.upsertPerson(raw('sam-lu'));
    expect(store.listPeople().map((p) => p.profileSlug).sort()).toEqual(['dana-reed', 'sam-lu']);
  });
});

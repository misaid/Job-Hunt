import { describe, expect, it } from 'vitest';
import type { RawPerson } from '../../src/types.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => NOW);
const NOW = new Date('2026-10-20T12:00:00.000Z');

const raw = (slug: string): RawPerson => ({
  profileSlug: slug, name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/${slug}`, degree: 2,
});

describe('Store media', () => {
  it('creates one record per (kind, key) and refreshes it on recapture', () => {
    const first = tmp.store.upsertMedia({ kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', source: 'search' });
    expect(first.id).toMatch(/^med_/);
    expect(first.capturedAt).toBe(NOW.toISOString());

    tmp.store.upsertMedia({ kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', source: 'backfill' });
    expect(tmp.store.raw().media).toHaveLength(1);
    expect(tmp.store.getMedia('person', 'dana-reed')?.source).toBe('backfill');
  });

  it('keeps a person and a company with the same key apart', () => {
    tmp.store.upsertMedia({ kind: 'person', key: 'acme', file: 'media/people/acme.png', source: 'search' });
    tmp.store.upsertMedia({ kind: 'company', key: 'acme', file: 'media/companies/acme.png', source: 'company_page' });
    expect(tmp.store.raw().media).toHaveLength(2);
    expect(tmp.store.getMedia('company', 'acme')?.file).toBe('media/companies/acme.png');
  });

  it('returns undefined for a key that was never captured', () => {
    expect(tmp.store.getMedia('person', 'nobody')).toBeUndefined();
  });

  it('lists every stored person for backfill walking', () => {
    tmp.store.upsertPerson(raw('dana-reed'));
    tmp.store.upsertPerson(raw('sam-lu'));
    expect(tmp.store.listPeople().map((p) => p.profileSlug).sort()).toEqual(['dana-reed', 'sam-lu']);
  });
});

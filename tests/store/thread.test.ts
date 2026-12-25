import { describe, expect, it } from 'vitest';
import { saveThread } from '../helpers/thread-fakes.js';
import { useTempStore } from '../helpers/temp.js';

const tmp = useTempStore(() => new Date('2026-10-27T20:00:00Z'));

const person = () => tmp.store.upsertPerson({ profileSlug: 'dana', name: 'Dana Reed', headline: '', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 1 });

describe('markThreadChecked', () => {
  it('notes the check on the person without touching the thread or writing an interaction', () => {
    const p = person();
    saveThread(tmp.store, p.id, [{ direction: 'in', text: 'Hello' }]);
    tmp.store.setThreadSentiment(p.id, 'positive');
    const before = JSON.stringify(tmp.store.getPerson(p.id).thread);
    const marked = tmp.store.markThreadChecked(p.id);
    expect(marked.threadCheckedAt).toBe('2026-10-27T20:00:00.000Z');
    expect(JSON.stringify(tmp.store.getPerson(p.id).thread)).toBe(before);
    expect(tmp.store.raw().interactions).toHaveLength(0);
  });

  it('survives an import round trip', async () => {
    const { sanitizeImport } = await import('../../src/store/import.js');
    const p = person();
    tmp.store.markThreadChecked(p.id);
    const { state } = sanitizeImport(JSON.parse(JSON.stringify(tmp.store.raw())), new Date('2026-10-28T00:00:00Z'));
    expect(state.people.find((x) => x.id === p.id)?.threadCheckedAt).toBe('2026-10-27T20:00:00.000Z');
  });
});

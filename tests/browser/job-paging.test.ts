import { describe, expect, it } from 'vitest';
import { collectJobCards, JOB_PAGE_SIZE } from '../../src/browser/job-paging.js';
import type { RawJob } from '../../src/types.js';

const card = (id: string): RawJob => ({
  postingId: id, title: `Job ${id}`, company: 'Acme', location: 'Edmonton, AB', workplaceType: 'on_site',
  url: `https://www.linkedin.com/jobs/view/${id}/`, postedText: '1 day ago', postedAt: '2026-10-18T12:00:00.000Z',
});

/** Pages keyed by start offset; each "html" is just the ids on that page. */
function harness(pages: Record<number, string[]>) {
  const loads: number[] = [];
  let paced = 0;
  return {
    loads,
    paced: () => paced,
    opts: {
      loadPage: async (start: number) => { loads.push(start); return (pages[start] ?? []).join(','); },
      parse: (html: string) => (html === '' ? [] : html.split(',').map(card)),
      pace: async () => { paced += 1; },
    },
  };
}

describe('collectJobCards', () => {
  it('loads later pages at the page-size offset and returns unique cards in first-seen order', async () => {
    const h = harness({ 0: ['1', '2'], [JOB_PAGE_SIZE]: ['2', '3'], [JOB_PAGE_SIZE * 2]: [] });
    const cards = await collectJobCards(h.opts);
    expect(cards.map((c) => c.postingId)).toEqual(['1', '2', '3']);
    expect(h.loads).toEqual([0, JOB_PAGE_SIZE, JOB_PAGE_SIZE * 2]);
  });

  it('stops when a page repeats the previous postings instead of looping', async () => {
    const h = harness({ 0: ['1', '2'], [JOB_PAGE_SIZE]: ['1', '2'], [JOB_PAGE_SIZE * 2]: ['9'] });
    const cards = await collectJobCards(h.opts);
    expect(cards.map((c) => c.postingId)).toEqual(['1', '2']);
    expect(h.loads).toEqual([0, JOB_PAGE_SIZE]);
  });

  it('stops at maxPages', async () => {
    const h = harness({ 0: ['1'], [JOB_PAGE_SIZE]: ['2'], [JOB_PAGE_SIZE * 2]: ['3'] });
    await collectJobCards({ ...h.opts, maxPages: 2 });
    expect(h.loads).toEqual([0, JOB_PAGE_SIZE]);
  });

  it('loads no further page once the limit is met', async () => {
    const h = harness({ 0: ['1', '2', '3'], [JOB_PAGE_SIZE]: ['4'] });
    await collectJobCards({ ...h.opts, limit: 2 });
    expect(h.loads).toEqual([0]);
  });

  it('paces before each page after the first only', async () => {
    const h = harness({ 0: ['1'], [JOB_PAGE_SIZE]: ['2'], [JOB_PAGE_SIZE * 2]: [] });
    await collectJobCards(h.opts);
    expect(h.paced()).toBe(2);
  });

  it('counts only wanted cards toward the limit, so filtered-out cards do not end paging early', async () => {
    const h = harness({ 0: ['x1', 'x2', '1'], [JOB_PAGE_SIZE]: ['2', '3'] });
    const cards = await collectJobCards({ ...h.opts, limit: 2, counts: (c) => !c.postingId.startsWith('x') });
    expect(h.loads).toEqual([0, JOB_PAGE_SIZE]);
    expect(cards.map((c) => c.postingId)).toEqual(['x1', 'x2', '1', '2', '3']);
  });

  it('keeps what it has when a later page fails, but still fails when the first page does', async () => {
    const h = harness({ 0: ['1', '2'] });
    const failingLater = { ...h.opts, loadPage: async (start: number) => { if (start > 0) throw new Error('timed out'); return '1,2'; } };
    expect((await collectJobCards(failingLater)).map((c) => c.postingId)).toEqual(['1', '2']);
    await expect(collectJobCards({ ...h.opts, loadPage: async () => { throw new Error('boom'); } })).rejects.toThrow('boom');
  });
});

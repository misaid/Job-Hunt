import { describe, expect, it } from 'vitest';
import { selectRecentJobs } from '../../src/domain/jobs.js';
import type { RawJob } from '../../src/types.js';

const job = (postingId: string, workplaceType: RawJob['workplaceType'], postedAt: string | null): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO',
  workplaceType, url: `https://www.linkedin.com/jobs/view/${postingId}/`,
  postedText: postedAt ? 'x ago' : '', postedAt,
});

describe('selectRecentJobs', () => {
  it('hides remote postings, keeps on-site, hybrid, and unknown, and counts the hidden', () => {
    const result = selectRecentJobs([
      job('1', 'remote', '2026-10-19T11:00:00.000Z'),
      job('2', 'on_site', '2026-10-19T10:00:00.000Z'),
      job('3', 'hybrid', '2026-10-19T09:00:00.000Z'),
      job('4', 'unknown', '2026-10-19T08:00:00.000Z'),
    ]);
    expect(result.jobs.map((entry) => entry.postingId)).toEqual(['2', '3', '4']);
    expect(result.hiddenRemote).toBe(1);
  });

  it('orders by recency with unparseable dates last', () => {
    const result = selectRecentJobs([
      job('old', 'on_site', '2026-10-01T00:00:00.000Z'),
      job('unknown-age', 'on_site', null),
      job('new', 'hybrid', '2026-10-19T00:00:00.000Z'),
    ]);
    expect(result.jobs.map((entry) => entry.postingId)).toEqual(['new', 'old', 'unknown-age']);
  });

  it('keeps the incoming order among postings with no date and applies the limit last', () => {
    const result = selectRecentJobs([
      job('a', 'on_site', null), job('b', 'on_site', null), job('c', 'on_site', null),
    ], { limit: 2 });
    expect(result.jobs.map((entry) => entry.postingId)).toEqual(['a', 'b']);
  });

  it('returns an empty selection for an empty input', () => {
    expect(selectRecentJobs([])).toEqual({ jobs: [], hiddenRemote: 0 });
  });
});

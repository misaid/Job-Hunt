import { describe, expect, it } from 'vitest';
import { isWantedJob, selectRecentJobs } from '../../src/domain/jobs.js';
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
    expect(selectRecentJobs([])).toEqual({ jobs: [], hiddenRemote: 0, droppedStale: 0, undated: 0 });
  });

  describe('posting window', () => {
    const now = new Date('2026-10-19T12:00:00.000Z');
    const daysAgo = (days: number): string => new Date(now.getTime() - days * 86_400_000).toISOString();

    it('drops postings older than the window and counts them', () => {
      const result = selectRecentJobs([job('new', 'on_site', daysAgo(3)), job('stale', 'on_site', daysAgo(8))], { postedWithinDays: 7, now });
      expect(result.jobs.map((entry) => entry.postingId)).toEqual(['new']);
      expect(result.droppedStale).toBe(1);
    });

    it('keeps a posting exactly at the boundary and drops one two weeks old', () => {
      const result = selectRecentJobs([job('edge', 'on_site', daysAgo(7)), job('old', 'on_site', daysAgo(14))], { postedWithinDays: 7, now });
      expect(result.jobs.map((entry) => entry.postingId)).toEqual(['edge']);
    });

    it('keeps undated postings and counts them', () => {
      const result = selectRecentJobs([job('a', 'on_site', null), job('b', 'hybrid', null), job('c', 'on_site', null)], { postedWithinDays: 7, now });
      expect(result.jobs).toHaveLength(3);
      expect(result.undated).toBe(3);
      expect(result.droppedStale).toBe(0);
    });

    it('counts a stale remote posting as hidden remote, not as stale', () => {
      const result = selectRecentJobs([job('r', 'remote', daysAgo(30))], { postedWithinDays: 7, now });
      expect(result.hiddenRemote).toBe(1);
      expect(result.droppedStale).toBe(0);
    });

    it('counts undated postings after the limit, so it describes what is returned', () => {
      const result = selectRecentJobs([job('a', 'on_site', daysAgo(1)), job('b', 'on_site', null), job('c', 'on_site', null)], { postedWithinDays: 7, now, limit: 1 });
      expect(result.jobs.map((entry) => entry.postingId)).toEqual(['a']);
      expect(result.undated).toBe(0);
    });

    it('applies no cutoff without a window', () => {
      const result = selectRecentJobs([job('old', 'on_site', daysAgo(90))]);
      expect(result.jobs).toHaveLength(1);
      expect(result.droppedStale).toBe(0);
    });
  });

  describe('isWantedJob', () => {
    const now = new Date('2026-10-19T12:00:00.000Z');
    it('is the same test selectRecentJobs applies: not remote, and not older than the window', () => {
      const fresh = job('f', 'on_site', '2026-10-18T12:00:00.000Z');
      expect(isWantedJob(fresh, { postedWithinDays: 7, now })).toBe(true);
      expect(isWantedJob(job('r', 'remote', '2026-10-18T12:00:00.000Z'), { postedWithinDays: 7, now })).toBe(false);
      expect(isWantedJob(job('s', 'on_site', '2026-10-01T12:00:00.000Z'), { postedWithinDays: 7, now })).toBe(false);
      expect(isWantedJob(job('u', 'on_site', null), { postedWithinDays: 7, now })).toBe(true);
    });
  });
});

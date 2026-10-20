import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';

const jobsHtml = fs.readFileSync(path.join('tests', 'fixtures', 'jobs.html'), 'utf8');
const now = (): Date => new Date('2026-10-19T12:00:00.000Z');

function fakeSession(html: string) {
  const navigations: string[] = [];
  const page = {
    goto: async (url: string) => { navigations.push(url); return null; },
    content: async () => html,
    url: () => 'https://www.linkedin.com/jobs/search/',
    waitForTimeout: async () => undefined,
    screenshot: async () => undefined,
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, navigations };
}

describe('searchJobs', () => {
  it('requests hybrid and on-site sorted by date, and hides remote postings', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const result = await browser.searchJobs({ keywords: 'product manager', location: 'Denver, CO' });

    const requested = navigations.at(-1) ?? '';
    expect(requested).toContain('keywords=product%20manager');
    expect(requested).toContain('location=Denver%2C%20CO');
    expect(requested).toContain('f_WT=1%2C3');
    expect(requested).toContain('sortBy=DD');

    expect(result.hiddenRemote).toBe(1);
    expect(result.jobs.map((job) => job.postingId)).toEqual(['4001001', '4001002', '4001004', '4001005']);
    expect(result.jobs.every((job) => job.workplaceType !== 'remote')).toBe(true);
  });

  it('applies the limit after ordering', async () => {
    const { handle } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const result = await browser.searchJobs({ keywords: 'pm', location: 'Denver', limit: 2 });
    expect(result.jobs.map((job) => job.postingId)).toEqual(['4001001', '4001002']);
  });

  it('returns an empty result for a genuine no-results page', async () => {
    const { handle } = fakeSession('<html><body><p>No matching jobs found. Try a new search.</p></body></html>');
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Denver' })).resolves.toEqual({ jobs: [], hiddenRemote: 0 });
  });

  it('raises SELECTOR_FAILED for a page it cannot recognise', async () => {
    const { handle } = fakeSession('<html><body><p>Something else entirely</p></body></html>');
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Denver' })).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });
});

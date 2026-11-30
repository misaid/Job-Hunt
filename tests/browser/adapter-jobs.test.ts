import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';

const jobsHtml = fs.readFileSync(path.join('tests', 'fixtures', 'jobs.html'), 'utf8');
const now = (): Date => new Date('2026-10-19T12:00:00.000Z');

interface Hit { id: string; displayName: string }

/** What LinkedIn's location lookup returned for these queries, as observed against the real service. */
const KNOWN: Record<string, Hit[]> = {
  'edmonton, alberta': [{ id: '106535873', displayName: 'Edmonton, Alberta, Canada' }, { id: '100496197', displayName: 'Edmonton Metropolitan Region, Alberta, Canada' }],
  edmonton: [
    { id: '106535873', displayName: 'Edmonton, Alberta, Canada' },
    { id: '90009531', displayName: 'Greater Edmonton Metropolitan Area' },
    { id: '101344233', displayName: 'Edmonton, Queensland, Australia' },
  ],
  calgary: [{ id: '102199904', displayName: 'Calgary, Alberta, Canada' }],
  alberta: [{ id: '103564821', displayName: 'Alberta, Canada' }, { id: '102199904', displayName: 'Calgary, Alberta, Canada' }],
  // The full text finds nothing, and the city alone finds a different state's city than the one asked for.
  'springfield, il': [],
  'springfield, ma': [],
  springfield: [{ id: '1', displayName: 'Springfield, Massachusetts, United States' }],
  denver: [{ id: '103736294', displayName: 'Denver, Colorado, United States' }],
};

interface FakeOptions {
  /** The HTTP status the location lookup answers with. */
  status?: number;
  /** The raw lookup body, overriding KNOWN. */
  body?: string;
  /** Simulate LinkedIn dropping geoId when it redirects. */
  dropGeoId?: boolean;
  /** Simulate LinkedIn dropping geoId only on result pages after the first. */
  dropGeoIdOnLaterPages?: boolean;
  /** What result pages after the first contain, when it should differ from the first. */
  laterPageHtml?: string;
}

function fakeSession(html: string, options: FakeOptions = {}) {
  const navigations: string[] = [];
  const lookups: string[] = [];
  let current = 'https://www.linkedin.com/jobs/search/';
  const page = {
    goto: async (url: string) => {
      navigations.push(url);
      // LinkedIn redirects the search to /jobs/search-results/ and keeps only some parameters.
      current = options.dropGeoId || (options.dropGeoIdOnLaterPages && url.includes('start='))
        ? 'https://www.linkedin.com/jobs/search-results/?keywords=x'
        : url.replace('/jobs/search/', '/jobs/search-results/').replace(/&f_WT=[^&]*/, '').replace(/&sortBy=[^&]*/, '');
      return null;
    },
    content: async () => (options.laterPageHtml !== undefined && (navigations.at(-1) ?? '').includes('start=') ? options.laterPageHtml : html),
    url: () => current,
    waitForTimeout: async () => undefined,
    screenshot: async () => undefined,
  };
  const handle: SessionHandle = {
    context: {
      cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }],
      request: {
        get: async (url: string) => {
          lookups.push(url);
          const query = (new URL(url).searchParams.get('query') ?? '').toLowerCase();
          const body = options.body ?? JSON.stringify(KNOWN[query] ?? []);
          return { status: () => options.status ?? 200, ok: () => (options.status ?? 200) < 400, text: async () => body };
        },
      },
    } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, navigations, lookups };
}

const queryOf = (lookup: string): string => new URL(lookup).searchParams.get('query') ?? '';

describe('searchJobs', () => {
  it('looks the place up and searches with its location id, sorted by date, hiding remote postings', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const result = await browser.searchJobs({ keywords: 'product manager', location: 'Denver' });

    const requested = navigations.at(-1) ?? '';
    expect(requested).toContain('keywords=product%20manager');
    expect(requested).toContain('geoId=103736294');
    expect(requested).toContain('f_WT=1%2C3');
    expect(requested).toContain('/jobs/search-results/');
    expect(requested).toContain('f_TPR=r604800');
    expect(requested).not.toContain('sortBy');
    // Free-text location is ignored by LinkedIn's current search page, so it must not be what we rely on.
    expect(requested).not.toContain('location=');

    expect(result.searchedLocation).toBe('Denver, Colorado, United States');
    expect(result.hiddenRemote).toBe(1);
    // The 3 weeks and 1 month old postings fall outside the 7-day window.
    expect(result.jobs.map((job) => job.postingId)).toEqual(['4001001', '4001002']);
    expect(result.droppedStale).toBe(2);
    expect(result.undated).toBe(0);
    expect(result.jobs.every((job) => job.workplaceType !== 'remote')).toBe(true);
  });

  it('keeps a "1 week ago" posting even though the clock moves while the pages load', async () => {
    const { handle } = fakeSession(jobsHtml.replace('Posted 2 days ago', 'Posted 1 week ago'));
    let ticks = 0;
    const movingClock = (): Date => new Date(Date.parse('2026-10-19T12:00:00.000Z') + (ticks++) * 5_000);
    const browser = new PlaywrightBrowser(handle, '/tmp', movingClock);
    const result = await browser.searchJobs({ keywords: 'product manager', location: 'Denver' });
    expect(result.jobs.map((job) => job.postingId)).toContain('4001002');
  });

  it('does not merge a later page that lost the location, and keeps the first page', async () => {
    const { handle } = fakeSession(jobsHtml, { dropGeoIdOnLaterPages: true, laterPageHtml: jobsHtml.replaceAll('4001001', '4009999') });
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const result = await browser.searchJobs({ keywords: 'product manager', location: 'Denver' });
    expect(result.jobs.map((job) => job.postingId)).toEqual(['4001001', '4001002']);
  });

  it('narrows the window when asked, and stops paging when the next page repeats the last', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const result = await browser.searchJobs({ keywords: 'product manager', location: 'Denver', postedWithinDays: 1 });
    expect(navigations.at(-1)).toContain('f_TPR=r86400');
    expect(result.jobs.map((job) => job.postingId)).toEqual(['4001001']);
    // The fake serves the same cards for every URL, so the second page adds nothing and paging stops there.
    expect(navigations.filter((url) => url.includes('/jobs/search-results/'))).toHaveLength(2);
    expect(navigations.at(-1)).toContain('start=25');
  });

  it('uses the right id for different cities (the Edmonton and Calgary searches that all came back as Vancouver)', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const edmonton = await browser.searchJobs({ keywords: 'it support', location: 'Edmonton, Alberta' });
    expect(navigations.at(-1)).toContain('geoId=106535873');
    expect(edmonton.searchedLocation).toBe('Edmonton, Alberta, Canada');
    const calgary = await browser.searchJobs({ keywords: 'it support', location: 'Calgary' });
    expect(navigations.at(-1)).toContain('geoId=102199904');
    expect(calgary.searchedLocation).toBe('Calgary, Alberta, Canada');
  });

  it('prefers the hit that names the asked-for place over an earlier, looser one', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await browser.searchJobs({ keywords: 'pm', location: 'Edmonton' });
    // "Edmonton, Alberta, Canada" is first here; the loose "Greater Edmonton..." must not win over it.
    expect(navigations.at(-1)).toContain('geoId=106535873');
  });

  it('accepts a region, not only a city', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const result = await browser.searchJobs({ keywords: 'pm', location: 'Alberta' });
    expect(navigations.at(-1)).toContain('geoId=103564821');
    expect(result.searchedLocation).toBe('Alberta, Canada');
  });

  it('retries with just the city when the full text finds nothing (for example "Calgary, AB")', async () => {
    const { handle, navigations, lookups } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    // "calgary, ab" is unknown to the fake lookup, like the real one; "calgary" is known.
    const result = await browser.searchJobs({ keywords: 'pm', location: 'Calgary, AB' });
    expect(lookups.map(queryOf)).toEqual(['Calgary, AB', 'Calgary']);
    expect(navigations.at(-1)).toContain('geoId=102199904');
    expect(result.searchedLocation).toBe('Calgary, Alberta, Canada');
  });

  it('checks the state or province part against the hit, so "Springfield, IL" never becomes Massachusetts', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Springfield, IL' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(navigations.some((url) => url.includes('/jobs/'))).toBe(false);
    // The same city with the matching state abbreviation is accepted.
    const ok = await browser.searchJobs({ keywords: 'pm', location: 'Springfield, MA' });
    expect(ok.searchedLocation).toBe('Springfield, Massachusetts, United States');
    expect(navigations.at(-1)).toContain('geoId=1');
  });

  it('expands a state abbreviation for the retry ("Denver, CO")', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const result = await browser.searchJobs({ keywords: 'pm', location: 'Denver, CO' });
    expect(result.searchedLocation).toBe('Denver, Colorado, United States');
    expect(navigations.at(-1)).toContain('geoId=103736294');
  });

  it('does not search at all for a place LinkedIn does not know', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Nowhereville Xyz' })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    // Only the session check navigated; no jobs page was loaded for a wrong place.
    expect(navigations.some((url) => url.includes('/jobs/'))).toBe(false);
  });

  it('names the place in the error so the caller can retry with a fuller name', async () => {
    const { handle } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Nowhereville Xyz' })).rejects.toThrow(/Nowhereville Xyz/);
  });

  it('asks LinkedIn once per place, then remembers the answer', async () => {
    const { handle, lookups } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await browser.searchJobs({ keywords: 'pm', location: 'Edmonton, Alberta' });
    await browser.searchJobs({ keywords: 'it support', location: 'edmonton, alberta ' });
    expect(lookups).toHaveLength(1);
  });

  it('refuses to return results when LinkedIn drops the location from the search', async () => {
    const { handle } = fakeSession(jobsHtml, { dropGeoId: true });
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    // Without this check the search would silently return the account's default city.
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Edmonton, Alberta' })).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });

  it('reports an unusable lookup response as a page problem, not as an unknown place', async () => {
    for (const options of [{ status: 429 }, { status: 200, body: '<html>blocked</html>' }]) {
      const { handle, navigations } = fakeSession(jobsHtml, options);
      const browser = new PlaywrightBrowser(handle, '/tmp', now);
      await expect(browser.searchJobs({ keywords: 'pm', location: 'Edmonton, Alberta' })).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
      expect(navigations.some((url) => url.includes('/jobs/'))).toBe(false);
    }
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
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Denver' })).resolves.toEqual({
      jobs: [],
      hiddenRemote: 0,
      droppedStale: 0,
      undated: 0,
      searchedLocation: 'Denver, Colorado, United States',
    });
  });

  it('raises SELECTOR_FAILED for a page it cannot recognise', async () => {
    const { handle } = fakeSession('<html><body><p>Something else entirely</p></body></html>');
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Denver' })).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });
});

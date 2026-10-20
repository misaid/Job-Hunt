import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';
import { parseProfileHtml } from '../../src/browser/parsers.js';
import fs from 'node:fs';
import path from 'node:path';

const searchHtml = fs.readFileSync(path.join('tests', 'fixtures', 'search.html'), 'utf8');
const profileHtml = fs.readFileSync(path.join('tests', 'fixtures', 'profile.html'), 'utf8');

function fakeSession(html: string, urls: string[] = []) {
  const navigations: string[] = [];
  const page = {
    goto: async (url: string) => { navigations.push(url); urls.push(url); return null; },
    content: async () => html,
    url: () => urls[urls.length - 1] ?? 'https://www.linkedin.com/feed/',
    waitForTimeout: async () => undefined,
    waitForSelector: async () => ({}),
    evaluate: async () => [],
    screenshot: async () => undefined,
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, navigations };
}

describe('PlaywrightBrowser reads', () => {
  it('searches people through the URL and parses the page', async () => {
    const { handle, navigations } = fakeSession(searchHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const people = await browser.searchPeople({ company: 'Acme Inc', limit: 10 });
    expect(people).toHaveLength(2);
    expect(navigations.at(-1)).toContain('keywords=Acme%20Inc');
  });

  it('honours the limit and firstDegreeOnly filter', async () => {
    const { handle, navigations } = fakeSession(searchHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const people = await browser.searchPeople({ company: 'Acme', limit: 1, firstDegreeOnly: true });
    expect(people).toHaveLength(1);
    expect(navigations.at(-1)).toContain('network=%5B%22F%22%5D');
  });

  it('reads a profile and maps relationship for the checked slug', async () => {
    const { handle } = fakeSession(profileHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const profile = await browser.getProfile('dana-reed');
    expect(profile.relationship).toBe(parseProfileHtml(profileHtml, 'dana-reed').relationship);
    expect(profile.mutualConnections).toBe(12);
  });

  it('reports relationship per slug and tolerates an empty list', async () => {
    const { handle } = fakeSession(profileHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    expect(await browser.checkRelationship([])).toEqual([]);
    const [state] = await browser.checkRelationship(['dana-reed']);
    expect(state).toMatchObject({ slug: 'dana-reed', relationship: 'connected', degree: 1 });
  });

  it('refuses to read with a dead session instead of returning empty results', async () => {
    const { handle } = fakeSession(searchHtml);
    (handle.context as unknown as { cookies: () => Promise<unknown[]> }).cookies = async () => [];
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.searchPeople({ company: 'Acme' })).rejects.toThrow(/session cookie/i);
  });

  it('raises SELECTOR_FAILED instead of returning an empty list', async () => {
    const { handle } = fakeSession('<html><body><div>Nothing recognisable</div></body></html>');
    const browser = new PlaywrightBrowser(handle, '/tmp');
    await expect(browser.searchPeople({ company: 'Acme' })).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });

  it('still returns an empty list for a genuine no-results page', async () => {
    const { handle } = fakeSession('<html><body><p>No results found for Acme</p></body></html>');
    const browser = new PlaywrightBrowser(handle, '/tmp');
    await expect(browser.searchPeople({ company: 'Acme' })).resolves.toEqual([]);
  });
});

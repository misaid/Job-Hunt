import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';
import { parseProfileHtml } from '../../src/browser/parsers.js';
import fs from 'node:fs';
import path from 'node:path';

const searchHtml = fs.readFileSync(path.join('tests', 'fixtures', 'search.html'), 'utf8');
const profileHtml = fs.readFileSync(path.join('tests', 'fixtures', 'profile.html'), 'utf8');
const companyHtml = fs.readFileSync(path.join('tests', 'fixtures', 'company.html'), 'utf8');
const companyPageHtml = fs.readFileSync(path.join('tests', 'fixtures', 'company-page.html'), 'utf8');
const companiesSearchHtml = fs.readFileSync(path.join('tests', 'fixtures', 'companies-search.html'), 'utf8');

function fakeSession(
  html: string | ((url: string) => string),
  urls: string[] = [],
  onEvaluate: (expression: string) => void = () => {},
) {
  const navigations: string[] = [];
  const evaluateCalls: string[] = [];
  const current = () => (typeof html === 'function' ? html(urls[urls.length - 1] ?? '') : html);
  const page = {
    goto: async (url: string) => { navigations.push(url); urls.push(url); return null; },
    content: async () => current(),
    url: () => urls[urls.length - 1] ?? 'https://www.linkedin.com/feed/',
    waitForTimeout: async () => undefined,
    waitForSelector: async () => ({}),
    evaluate: async (expression: string) => {
      evaluateCalls.push(expression);
      onEvaluate(expression);
      return [];
    },
    screenshot: async () => undefined,
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, navigations, evaluateCalls };
}

const card = (slug: string, degree: 1 | 2 = 2) =>
  `<div role="listitem"><a href="https://www.linkedin.com/in/${slug}/"><div>` +
  `<div id="name-${slug}">${slug}</div>` +
  `<div><p><span>• ${degree}${degree === 1 ? 'st' : 'nd'}</span></p></div>` +
  `<div><p>Engineer at Acme</p></div></div></a></div>`;
const resultsPage = (...cards: string[]) =>
  `<div role="list" componentkey="SearchResults_FirstResult_people">${cards.join('')}</div>`;
const manyCards = (n: number, prefix = 'a') => resultsPage(...Array.from({ length: n }, (_, i) => card(`${prefix}${i}`)));

describe('PlaywrightBrowser reads', () => {
  it('searches through the facet URL and parses the page', async () => {
    const { handle, navigations } = fakeSession(searchHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const people = await browser.searchPeople({ companyId: '6035587', limit: 10, pace: async () => {} });
    expect(people).toHaveLength(2);
    expect(navigations.at(-1)).toContain('currentCompany=%5B%226035587%22%5D');
    expect(navigations.every((url) => !url.includes('keywords='))).toBe(true);
  });

  it('honours firstDegreeOnly', async () => {
    const { handle, navigations } = fakeSession(searchHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await browser.searchPeople({ companyId: '6035587', limit: 1, firstDegreeOnly: true, pace: async () => {} });
    expect(navigations.at(-1)).toContain('network=%5B%22F%22%5D');
  });

  it('follows the next page while short of the limit and de-dupes slugs', async () => {
    const html = (url: string) => (url.includes('page=2') ? resultsPage(card('a0'), card('b0')) : manyCards(10));
    const { handle, navigations } = fakeSession(html);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const people = await browser.searchPeople({ companyId: '6035587', limit: 30, maxPages: 3, pace: async () => {} });
    expect(people.map((p) => p.profileSlug)).toEqual([...Array.from({ length: 10 }, (_, i) => `a${i}`), 'b0']);
    expect(navigations.some((url) => url.includes('page=2'))).toBe(true);
    expect(navigations.some((url) => url.includes('page=3'))).toBe(false);
  });

  it('treats an empty shell past page 1 as the end of results, not a broken scrape', async () => {
    const html = (url: string) => (url.includes('page=2') ? resultsPage() : manyCards(10));
    const { handle, navigations } = fakeSession(html);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const people = await browser.searchPeople({ companyId: '6035587', limit: 30, maxPages: 3, pace: async () => {} });
    expect(people.map((p) => p.profileSlug)).toEqual(Array.from({ length: 10 }, (_, i) => `a${i}`));
    expect(navigations.some((url) => url.includes('page=2'))).toBe(true);
  });

  it('does not read a scaffold-only page past page 1 as the end of results', async () => {
    const html = (url: string) => (url.includes('page=2')
      ? '<div data-component-type="LazyColumn"></div>'
      : manyCards(10));
    const { handle } = fakeSession(html);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.searchPeople({ companyId: '6035587', limit: 30, maxPages: 3, pace: async () => {} }))
      .rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });

  it('fails loud on a page-1 empty result area that is not the no-results state', async () => {
    const { handle } = fakeSession(resultsPage());
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.searchPeople({ companyId: '6035587', pace: async () => {} }))
      .rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });

  it('resolves the zero-state when page 1 shows the no-results phrase', async () => {
    const { handle } = fakeSession(`${resultsPage()}<p>No results found for Acme</p>`);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.searchPeople({ companyId: '6035587', pace: async () => {} })).resolves.toEqual([]);
  });

  it('resolves the company id from a real company page that also lists its similar companies', async () => {
    const { handle } = fakeSession(companyPageHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    expect(await browser.resolveCompanyId({ company: 'LawDepot', companyUrl: 'https://www.linkedin.com/company/lawdepot/' }))
      .toBe('2711891');
  });

  it("still resolves from an employees facet link when it is the page's only company", async () => {
    const { handle } = fakeSession(companyHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    expect(await browser.resolveCompanyId({ company: 'LawDepot', companyUrl: 'https://www.linkedin.com/company/lawdepot/' }))
      .toBe('6035587');
  });

  it('resolves a bare company name through its single companies-search result', async () => {
    const html = (url: string) => (url.includes('/company/acme/')
      ? companyPageHtml
      : '<a href="https://www.linkedin.com/company/acme/">Acme</a>');
    const { handle, navigations } = fakeSession(html);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    expect(await browser.resolveCompanyId({ company: 'Acme' })).toBe('2711891');
    expect(navigations.some((url) => url.includes('/company/acme/'))).toBe(true);
  });

  it('refuses a bare company name that matches several companies', async () => {
    const { handle } = fakeSession(companiesSearchHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.resolveCompanyId({ company: 'LawDepot' })).rejects.toMatchObject({ code: 'COMPANY_NOT_FOUND' });
  });

  it('reads a profile and maps relationship for the checked slug', async () => {
    const { handle } = fakeSession(profileHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const profile = await browser.getProfile('dana-reed');
    expect(profile.relationship).toBe(parseProfileHtml(profileHtml, 'dana-reed').relationship);
    expect(profile.mutualConnections).toBe(12);
  });

  it('loads the connections page once and matches requested slugs locally', async () => {
    const connectionsHtml = `
      <li class="mn-connection-card">
        <a href="/in/dana-reed/"><span class="mn-connection-card__name">Dana Reed</span></a>
      </li>
    `;
    const { handle, navigations } = fakeSession(connectionsHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    expect(await browser.checkRelationship([])).toEqual([]);
    expect(navigations).toEqual([]);

    const states = await browser.checkRelationship(['dana-reed', 'missing-person']);
    expect(navigations.filter((url) => !url.includes('/feed/'))).toEqual([
      'https://www.linkedin.com/mynetwork/invite-connect/connections/',
    ]);
    expect(states).toEqual([
      { slug: 'dana-reed', relationship: 'connected', degree: 1 },
      { slug: 'missing-person', relationship: 'none', degree: null },
    ]);
  });

  it('scrolls a lazy connections page until a later target is rendered', async () => {
    const first = '<li class="mn-connection-card"><a href="/in/dana-reed/"><span class="mn-connection-card__name">Dana Reed</span></a></li>';
    const later = `${first}<li class="mn-connection-card"><a href="/in/late-target/"><span class="mn-connection-card__name">Late Target</span></a></li>`;
    let scrolled = false;
    const { handle, navigations, evaluateCalls } = fakeSession(
      () => (scrolled ? later : first),
      [],
      (expression) => {
        if (expression.includes('scrollTop') && expression.includes('scrollHeight')) scrolled = true;
      },
    );
    const browser = new PlaywrightBrowser(handle, 'screenshots');

    const states = await browser.checkRelationship(['late-target']);

    expect(states).toEqual([{ slug: 'late-target', relationship: 'connected', degree: 1 }]);
    expect(navigations.filter((url) => !url.includes('/feed/'))).toEqual([
      'https://www.linkedin.com/mynetwork/invite-connect/connections/',
    ]);
    expect(evaluateCalls.filter((expression) => expression.includes('scrollHeight'))).toHaveLength(1);
  });

  it('refuses to read with a dead session instead of returning empty results', async () => {
    const { handle } = fakeSession(searchHtml);
    (handle.context as unknown as { cookies: () => Promise<unknown[]> }).cookies = async () => [];
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await expect(browser.searchPeople({ companyId: '6035587', pace: async () => {} })).rejects.toThrow(/session cookie/i);
  });

  it('raises SELECTOR_FAILED instead of returning an empty list', async () => {
    const { handle } = fakeSession('<html><body><div>Nothing recognisable</div></body></html>');
    const browser = new PlaywrightBrowser(handle, '/tmp');
    await expect(browser.searchPeople({ companyId: '6035587', pace: async () => {} })).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });

  it('still returns an empty list for a genuine no-results page', async () => {
    const { handle } = fakeSession('<html><body><p>No results found for Acme</p></body></html>');
    const browser = new PlaywrightBrowser(handle, '/tmp');
    await expect(browser.searchPeople({ companyId: '6035587', pace: async () => {} })).resolves.toEqual([]);
  });
});

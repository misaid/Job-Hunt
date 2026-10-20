import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { isCompanyPageUrl, parseCompanyIdFromHtml, parseSoleCompanyIdFromSearchHtml } from '../../src/domain/company.js';

const fixture = (name: string) => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');

describe('isCompanyPageUrl', () => {
  it('recognises a company page URL and nothing else', () => {
    expect(isCompanyPageUrl('https://www.linkedin.com/company/lawdepot/')).toBe(true);
    expect(isCompanyPageUrl('https://www.linkedin.com/search/results/companies/?keywords=acme')).toBe(false);
  });
});

describe('parseCompanyIdFromHtml', () => {
  it("reads the page's own org from the employees facet link, not similar companies", () => {
    expect(parseCompanyIdFromHtml(fixture('company.html'))).toBe('6035587');
  });

  it('falls back to a unique org urn when no facet link is present', () => {
    expect(parseCompanyIdFromHtml('<code>{"u":"urn:li:fsd_company:12345"}</code>')).toBe('12345');
  });

  it('returns null when the page offers several candidate orgs', () => {
    const html = '<code>{"u":"urn:li:fsd_company:111"}</code><code>{"u":"urn:li:fsd_company:222"}</code>';
    expect(parseCompanyIdFromHtml(html)).toBeNull();
  });

  it('returns null when several distinct employees facets appear, even with a unique urn', () => {
    const facet = (id: string) => `currentCompany=%5B%22${id}%22%5D`;
    const html = `${facet('111')}${facet('222')}<code>{"u":"urn:li:fsd_company:111"}</code>`;
    expect(parseCompanyIdFromHtml(html)).toBeNull();
  });

  it('returns null when nothing looks like a company id', () => {
    expect(parseCompanyIdFromHtml('<html><body>Sign in</body></html>')).toBeNull();
  });
});

describe('parseSoleCompanyIdFromSearchHtml', () => {
  it('returns the id when exactly one company matches', () => {
    expect(parseSoleCompanyIdFromSearchHtml('<code>{"u":"urn:li:fsd_company:6035587"}</code>')).toBe('6035587');
  });

  it('returns null when several companies match (never guess)', () => {
    const html = '<code>{"u":"urn:li:fsd_company:111"}</code><code>{"u":"urn:li:fsd_company:222"}</code>';
    expect(parseSoleCompanyIdFromSearchHtml(html)).toBeNull();
  });

  it('returns null when no company matches', () => {
    expect(parseSoleCompanyIdFromSearchHtml('<html><body>No results</body></html>')).toBeNull();
  });
});

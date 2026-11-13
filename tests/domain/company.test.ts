import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { companyIdFromUrl, companySlugFromUrl, isCompanyPageUrl, parseCompanyIdFromHtml, parseSoleCompanySlugFromSearchHtml } from '../../src/domain/company.js';

const fixture = (name: string) => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');

describe('isCompanyPageUrl', () => {
  it('recognises a company page URL and nothing else', () => {
    expect(isCompanyPageUrl('https://www.linkedin.com/company/lawdepot/')).toBe(true);
    expect(isCompanyPageUrl('https://www.linkedin.com/search/results/companies/?keywords=acme')).toBe(false);
  });
});

describe('parseCompanyIdFromHtml', () => {
  it("reads the page's own org from organizationDashCompaniesByUniversalName, not its similar companies", () => {
    expect(parseCompanyIdFromHtml(fixture('company-page.html'))).toBe('2711891');
  });

  it("reads the page's own org from the employees facet link when it is the page's only company", () => {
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

describe('parseSoleCompanySlugFromSearchHtml', () => {
  it('returns null when several companies match (never guess)', () => {
    expect(parseSoleCompanySlugFromSearchHtml(fixture('companies-search.html'))).toBeNull();
  });

  it('returns the slug when exactly one company matches', () => {
    expect(parseSoleCompanySlugFromSearchHtml('<a href="https://www.linkedin.com/company/lawdepot/">LawDepot</a>')).toBe('lawdepot');
  });

  it('returns null when no company matches', () => {
    expect(parseSoleCompanySlugFromSearchHtml('<html><body>No results found</body></html>')).toBeNull();
  });
});

describe('company id fallbacks', () => {
  it('reads an id written into the URL', () => {
    expect(companyIdFromUrl('https://www.linkedin.com/company/1415/')).toBe('1415');
    expect(companyIdFromUrl('https://www.linkedin.com/search/results/people/?currentCompany=%5B%221415%22%5D')).toBe('1415');
    expect(companyIdFromUrl('https://www.linkedin.com/company/cgi/')).toBeNull();
  });

  it('extracts the page slug', () => {
    expect(companySlugFromUrl('https://www.linkedin.com/company/cgi/about')).toBe('cgi');
    expect(companySlugFromUrl('https://www.linkedin.com/company/1415/')).toBeNull();
  });

  it('picks the org urn next to the page own slug when facets and urns are ambiguous', () => {
    const html = '<a href="/company/cgi/">CGI</a><code>{"u":"urn:li:fsd_company:1415"}</code>'
      + '<div>' + 'x'.repeat(2000) + '</div>'
      + '<a href="/company/cgi-group/">Other</a><code>{"u":"urn:li:fsd_company:999"}</code>'
      + 'currentCompany=%5B%22111%22%5D currentCompany=%5B%22222%22%5D';
    expect(parseCompanyIdFromHtml(html, 'cgi')).toBe('1415');
    expect(parseCompanyIdFromHtml(html)).toBeNull();
  });
});

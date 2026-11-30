import { describe, expect, it } from 'vitest';
import { LINKEDIN } from '../../src/browser/linkedin.js';

describe('LINKEDIN.searchPeople', () => {
  it('uses the current-company facet and never a keyword search', () => {
    const url = LINKEDIN.searchPeople('6035587', false, 1);
    expect(url).toContain('currentCompany=%5B%226035587%22%5D');
    expect(url).toContain('origin=FACETED_SEARCH');
    expect(url).not.toContain('keywords=');
  });

  it('adds the first-degree network filter when asked', () => {
    expect(LINKEDIN.searchPeople('6035587', true, 1)).toContain('network=%5B%22F%22%5D');
  });

  it('adds a page parameter only after the first page', () => {
    expect(LINKEDIN.searchPeople('6035587', false, 1)).not.toContain('page=');
    expect(LINKEDIN.searchPeople('6035587', false, 2)).toContain('page=2');
  });
});

describe('LINKEDIN.companyLookup', () => {
  it('builds a companies-search URL from a name', () => {
    expect(LINKEDIN.companyLookup('LawDepot')).toContain('/search/results/companies/?keywords=LawDepot');
  });
});

describe('LINKEDIN.jobsSearch', () => {
  it('asks for the last N days, on-site and hybrid, with no sortBy', () => {
    expect(LINKEDIN.jobsSearch('software developer', '110526618', 7)).toBe(
      'https://www.linkedin.com/jobs/search-results/?keywords=software%20developer&geoId=110526618&distance=25&f_WT=1%2C3&f_TPR=r604800',
    );
    expect(LINKEDIN.jobsSearch('x', '1', 3)).toContain('f_TPR=r259200');
    expect(LINKEDIN.jobsSearch('x', '1', 7)).not.toContain('sortBy');
  });

  it('adds a start offset only for later pages', () => {
    expect(LINKEDIN.jobsSearch('x', '1', 7)).not.toContain('start=');
    expect(LINKEDIN.jobsSearch('x', '1', 7, 0)).not.toContain('start=');
    expect(LINKEDIN.jobsSearch('x', '1', 7, 25)).toMatch(/&start=25$/);
  });
});

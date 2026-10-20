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

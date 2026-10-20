const EMPLOYEES_FACET = /currentCompany=%5B%22(\d+)%22%5D/gi;
const COMPANY_URN = /urn:li:(?:fsd_company|organization):(\d+)/g;

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function idsFrom(html: string, pattern: RegExp): string[] {
  return [...html.matchAll(pattern)].map((match) => match[1] as string);
}

export function isCompanyPageUrl(url: string): boolean {
  return /linkedin\.com\/company\//i.test(url);
}

/**
 * The page's own organization id. The employees "See all N employees" link
 * carries the definitive facet for this page; similar-company cards on the
 * same page must never win, so a non-unique urn set is treated as ambiguous.
 */
export function parseCompanyIdFromHtml(html: string): string | null {
  const facet = unique(idsFrom(html, EMPLOYEES_FACET));
  if (facet.length === 1) return facet[0] as string;
  // Several distinct employees facets mean the page's own company is ambiguous;
  // falling through to the urn set could pick a similar-company card instead.
  if (facet.length > 1) return null;
  const urns = unique(idsFrom(html, COMPANY_URN));
  return urns.length === 1 ? (urns[0] as string) : null;
}

/**
 * The one company on a companies-search page. Zero or many matches are both
 * "cannot decide" — guessing risks searching the wrong company, which is
 * worse than failing.
 */
export function parseSoleCompanyIdFromSearchHtml(html: string): string | null {
  const urns = unique(idsFrom(html, COMPANY_URN));
  return urns.length === 1 ? (urns[0] as string) : null;
}

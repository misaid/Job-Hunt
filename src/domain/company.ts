const EMPLOYEES_FACET = /currentCompany=%5B%22(\d+)%22%5D/gi;
const COMPANY_URN = /urn:li:(?:fsd_company|organization):(\d+)/g;
const COMPANY_SLUG = /linkedin\.com\/company\/([A-Za-z0-9\-_%]+)/gi;
const OWN_ORG = /organizationDashCompaniesByUniversalName[\s\S]{0,400}?urn:li:fsd_company:(\d+)/;

function unique(values: string[]): string[] {
  return [...new Set(values)];
}

function idsFrom(html: string, pattern: RegExp): string[] {
  return [...html.matchAll(pattern)].map((match) => match[1] as string);
}

/**
 * The page's own organization, as embedded under
 * `organizationDashCompaniesByUniversalName` — LinkedIn keys this block by the
 * page's universal name, so it identifies THIS company and cannot be confused
 * with the several similar companies a real page also links to.
 */
function ownOrgFromUniversalName(html: string): string | null {
  return html.match(OWN_ORG)?.[1] ?? null;
}

/** A numeric company id written into a LinkedIn URL (`/company/1415/...` or a `currentCompany=["1415"]` facet). */
export function companyIdFromUrl(url: string): string | null {
  const path = url.match(/linkedin\.com\/company\/(\d+)(?:[/?#]|$)/i);
  if (path) return path[1] as string;
  let decoded = url;
  try { decoded = decodeURIComponent(url); } catch { /* keep raw */ }
  const facet = [...decoded.matchAll(/currentCompany=\["?(\d+)"?\]/gi)].map((m) => m[1] as string);
  const ids = unique(facet);
  return ids.length === 1 ? (ids[0] as string) : null;
}

/** The universal-name slug of a company page URL, or null. */
export function companySlugFromUrl(url: string): string | null {
  const m = url.match(/linkedin\.com\/company\/([A-Za-z0-9\-_%]+)/i);
  if (!m || /^\d+$/.test(m[1] as string)) return null;
  try { return decodeURIComponent(m[1] as string).toLowerCase(); } catch { return (m[1] as string).toLowerCase(); }
}

const NEAR_SLUG_WINDOW = 600;

/** Organization urns that sit next to this page's own slug (e.g. `/company/cgi/`), when exactly one id does. */
function idNearSlug(html: string, slug: string): string | null {
  const lower = html.toLowerCase();
  const needle = `/company/${slug}`;
  const found: string[] = [];
  for (let at = lower.indexOf(needle); at !== -1; at = lower.indexOf(needle, at + needle.length)) {
    const after = lower.charAt(at + needle.length);
    if (/[a-z0-9\-_%]/.test(after)) continue; // a longer slug such as cgi-group
    const win = html.slice(Math.max(0, at - NEAR_SLUG_WINDOW), at + NEAR_SLUG_WINDOW);
    found.push(...idsFrom(win, COMPANY_URN));
  }
  const ids = unique(found);
  return ids.length === 1 ? (ids[0] as string) : null;
}

export function isCompanyPageUrl(url: string): boolean {
  return /linkedin\.com\/company\//i.test(url);
}

/**
 * The page's own organization id. A real company page links to several other
 * companies (each with its own employees facet and org urn), so the universal
 * name block is the reliable signal; the employees facet and a unique urn are
 * fallbacks for pages that lack it.
 */
export function parseCompanyIdFromHtml(html: string, slug?: string | null): string | null {
  const own = ownOrgFromUniversalName(html);
  if (own) return own;
  const facet = unique(idsFrom(html, EMPLOYEES_FACET));
  if (facet.length === 1) return facet[0] as string;
  // Several distinct employees facets mean the page's own company is ambiguous;
  // falling through to the urn set could pick a similar-company card instead.
  if (facet.length > 1) return slug ? idNearSlug(html, slug) : null;
  const urns = unique(idsFrom(html, COMPANY_URN));
  if (urns.length === 1) return urns[0] as string;
  return slug ? idNearSlug(html, slug) : null;
}

/**
 * The company a companies-search page resolved to, as a universal-name slug.
 * Zero or many matches are both "cannot decide" — guessing risks searching the
 * wrong company, which is worse than failing. The caller turns the slug into a
 * company page and reads the real id there.
 */
export function parseSoleCompanySlugFromSearchHtml(html: string): string | null {
  const slugs = unique(idsFrom(html, COMPANY_SLUG).map((slug) => decodeURIComponent(slug)));
  return slugs.length === 1 ? (slugs[0] as string) : null;
}

# Company-Facet Target Discovery Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Make a campaign's targets the actual employees of the target company, paginate the search, and guarantee every 1st-degree connection at that company is a target.

**Architecture:** A pure `src/domain/company.ts` parses a company's numeric LinkedIn org id from page HTML. The `Browser` adapter gains `resolveCompanyId` and a paged people search that queries LinkedIn's `currentCompany=["<id>"]` facet. `discovery.searchPeople` resolves the id once (cached on the campaign), runs the faceted search, unions a `network=["F"]` connections query, and upserts targets for the union.

**Tech Stack:** TypeScript (ESM, `.js` import extensions), Node ≥22, Playwright, Vitest, zod, MCP SDK.

**Spec:** `docs/superpowers/specs/2026-10-20-company-facet-targets-design.md`

## Global Constraints

- No live network in tests. Tests use fake sessions/browsers; the gated `npm run smoke` is the only live path.
- Preserve the scrape invariant: a broken page must never masquerade as "no results" — raise `SELECTOR_FAILED` instead.
- Keep scraping/URL mechanics inside `src/browser/`; keep pure parsing inside `src/domain/`.
- Imports use explicit `.js` extensions (`from './x.js'`).
- Targeted test command: `npx vitest run <file>`. Typecheck: `npm run typecheck`.
- Faceted search caps at 3 pages; do not raise it without revisiting the spec.
- LinkedIn people search renders 10 results per page (`PAGE_SIZE = 10`); a page with fewer than 10 means it is the last page.

## Review Focus

Input classes / failure modes the spec implies that the tasks below must pin with tests (most likely first):

1. A company name resolving to **many** companies on the companies-search page must throw `COMPANY_NOT_FOUND`, never silently pick one (Task 4).
2. A company page whose similar-companies markup outnumbers the real org must still resolve the page's **own** org via the employees facet link (Task 1).
3. A signed-out / login-wall page mid-search must error, never return `[]` (Task 4).
4. A genuine end-of-results page (search shell present, zero cards) must stop cleanly, while a page with **no** shell must raise `SELECTOR_FAILED` (Tasks 3 and 4).
5. `includeConnections: false` must genuinely omit 1st-degree people, so the guarantee is opt-outable (Task 5).

---

### Task 1: Pure company-id parsing

**Files:**
- Create: `src/domain/company.ts`
- Create: `tests/domain/company.test.ts`
- Create: `tests/fixtures/company.html`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `isCompanyPageUrl(url: string): boolean`
  - `parseCompanyIdFromHtml(html: string): string | null` — the page's own org id, or `null` when absent or ambiguous.
  - `parseSoleCompanyIdFromSearchHtml(html: string): string | null` — the single company id on a companies-search page, or `null` when there are zero or many.

- [ ] **Step 1: Create the fixture**

Create `tests/fixtures/company.html` (a sanitized company page whose similar-companies markup must not win):

```html
<!doctype html>
<html><head>
  <link rel="canonical" href="https://www.linkedin.com/company/lawdepot/">
</head><body>
  <div class="org-top-card">
    <h1>LawDepot</h1>
    <a href="https://www.linkedin.com/search/results/people/?currentCompany=%5B%226035587%22%5D&amp;origin=FACETED_SEARCH">See all 412 employees</a>
  </div>
  <section class="similar">
    <a href="/company/legaltemplates/">Legal Templates</a>
    <code>{"entityUrn":"urn:li:fsd_company:9999999"}</code>
  </section>
</body></html>
```

- [ ] **Step 2: Write the failing tests**

Create `tests/domain/company.test.ts`:

```ts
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
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run tests/domain/company.test.ts`
Expected: FAIL — cannot resolve `../../src/domain/company.js`.

- [ ] **Step 4: Implement the module**

Create `src/domain/company.ts`:

```ts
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
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run tests/domain/company.test.ts`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/domain/company.ts tests/domain/company.test.ts tests/fixtures/company.html
git commit -m "feat: parse LinkedIn company ids from page HTML"
```

---

### Task 2: `COMPANY_NOT_FOUND` error code and facet URLs

**Files:**
- Modify: `src/errors.ts:1-4`
- Modify: `src/browser/linkedin.ts`
- Create: `tests/browser/linkedin.test.ts`
- Modify: `scripts/capture-fixture.ts:7-18`

**Interfaces:**
- Consumes: nothing.
- Produces:
  - `ErrorCode` gains `'COMPANY_NOT_FOUND'`.
  - `LINKEDIN.searchPeople(companyId: string, firstDegreeOnly: boolean, page: number): string`
  - `LINKEDIN.companyLookup(term: string): string`

- [ ] **Step 1: Write the failing tests**

Create `tests/browser/linkedin.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { LINKEDIN } from '../../src/browser/linkedin.js';

describe('LINKEDIN.searchPeople', () => {
  it('uses the current-company facet and never a keyword search', () => {
    const url = LINKEDIN.searchPeople('6035587', false, 1);
    expect(url).toContain('currentCompany=%5B%226035587%22%5D');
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
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/browser/linkedin.test.ts`
Expected: FAIL — `searchPeople` still takes `(company, firstDegreeOnly)` and `companyLookup` does not exist.

- [ ] **Step 3: Add the error code**

In `src/errors.ts`, add `'COMPANY_NOT_FOUND'` to the `ErrorCode` union:

```ts
export type ErrorCode =
  | 'SESSION_EXPIRED' | 'RATE_LIMITED' | 'APPROVAL_EXPIRED' | 'APPROVAL_USED'
  | 'ALREADY_PENDING' | 'ALREADY_CONNECTED' | 'NOT_CONNECTED' | 'DUPLICATE_MESSAGE'
  | 'SELECTOR_FAILED' | 'AMBIGUOUS_WRITE' | 'NOT_FOUND' | 'INVALID_INPUT'
  | 'COMPANY_NOT_FOUND';
```

- [ ] **Step 4: Replace the search URL builder**

In `src/browser/linkedin.ts`, replace the `searchPeople` line and add `companyLookup`:

```ts
  searchPeople: (companyId: string, firstDegreeOnly: boolean, page: number) =>
    `https://www.linkedin.com/search/results/people/?currentCompany=${encodeURIComponent(`["${companyId}"]`)}` +
    `&origin=FACETED_SEARCH${firstDegreeOnly ? '&network=%5B%22F%22%5D' : ''}${page > 1 ? `&page=${page}` : ''}`,
  companyLookup: (term: string) =>
    `https://www.linkedin.com/search/results/companies/?keywords=${encodeURIComponent(term)}`,
```

- [ ] **Step 5: Update the fixture-capture script**

In `scripts/capture-fixture.ts`, so the `search` kind takes a numeric id and a new `companies` kind exists:

```ts
function urlFor(kind: string, argument: string): string {
  if (kind === 'search') return LINKEDIN.searchPeople(argument, false, 1);
  if (kind === 'companies') return LINKEDIN.companyLookup(argument);
  if (kind === 'profile') return LINKEDIN.profile(argument);
```

And extend the usage/error strings on lines 17 and 23 to mention `companies`:

```ts
  throw new Error(`unknown kind "${kind}"; expected search, companies, profile, or jobs`);
```

```ts
    console.error('usage: tsx scripts/capture-fixture.ts <search|companies|profile|jobs> <companyId|name|slug|"keywords|location">');
```

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run tests/browser/linkedin.test.ts`
Expected: PASS. (Other suites will fail to compile until Task 4 updates callers — that is expected and resolved there.)

- [ ] **Step 7: Commit**

```bash
git add src/errors.ts src/browser/linkedin.ts tests/browser/linkedin.test.ts scripts/capture-fixture.ts
git commit -m "feat: search people by current-company facet"
```

---

### Task 3: `looksLikeSearchPage` parser guard

**Files:**
- Modify: `src/browser/parsers.ts:249-251`
- Modify: `tests/browser/parsers.test.ts:4-6`

**Interfaces:**
- Consumes: nothing.
- Produces: `looksLikeSearchPage(html: string): boolean` — true when the results-list shell is present, distinguishing a genuine empty page from a broken scrape.

- [ ] **Step 1: Write the failing test**

Add to `tests/browser/parsers.test.ts`. First extend the import on lines 4-6 to include `looksLikeSearchPage`:

```ts
import {
  extractJsonBlobs, looksLikeNoResultsPage, looksLikeSearchPage, normalizeWorkplaceType, parseJobAge, parseJobsHtml, parseProfileHtml, parseSearchHtml,
} from '../../src/browser/parsers.js';
```

Then append:

```ts
describe('looksLikeSearchPage', () => {
  it('is true for a rendered results shell even with no cards', () => {
    expect(looksLikeSearchPage('<div role="list" componentkey="SearchResults_FirstResult_people"></div>')).toBe(true);
  });

  it('is false when the page has no results shell at all', () => {
    expect(looksLikeSearchPage('<html><body><div>Sign in</div></body></html>')).toBe(false);
  });
});
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/browser/parsers.test.ts`
Expected: FAIL — `looksLikeSearchPage` is not exported.

- [ ] **Step 3: Implement the guard**

In `src/browser/parsers.ts`, directly below `looksLikeNoResultsPage` (line ~251), add:

```ts
const SEARCH_SHELL = /(componentkey="SearchResults_[^"]*people"|data-component-type="LazyColumn")/i;

/**
 * The results-list shell being present is what separates a genuinely empty
 * page (valid end of results) from a page our selectors no longer understand
 * (a broken scrape that must not read as "no people").
 */
export function looksLikeSearchPage(html: string): boolean {
  return SEARCH_SHELL.test(html);
}
```

- [ ] **Step 4: Run the test to verify it passes**

Run: `npx vitest run tests/browser/parsers.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/browser/parsers.ts tests/browser/parsers.test.ts
git commit -m "feat: detect the people-search results shell"
```

---

### Task 4: Adapter takes a company id, resolves it, and pages the search

This task migrates the whole `Browser` boundary in one pass, because `SearchInput` and `resolveCompanyId` are consumed by `discovery.ts`, the adapter tests, and the smoke script — the compiler must stay green across all of them.

**Files:**
- Modify: `src/browser/adapter.ts` (interface lines 9-36; `searchPeople` 64-77; `listConnections` 79-81)
- Modify: `src/tools/discovery.ts:15-57, 121-132`
- Modify: `tests/browser/adapter-reads.test.ts`
- Modify: `tests/tools/discovery.test.ts:29-46`
- Modify: `scripts/smoke.ts:18-26`

**Interfaces:**
- Consumes: `isCompanyPageUrl`, `parseCompanyIdFromHtml`, `parseSoleCompanyIdFromSearchHtml` (Task 1); `LINKEDIN.searchPeople`, `LINKEDIN.companyLookup`, `'COMPANY_NOT_FOUND'` (Task 2); `looksLikeSearchPage` (Task 3).
- Produces:
  - `SearchInput = { companyId: string; firstDegreeOnly?: boolean; limit?: number; maxPages?: number; pace?: () => Promise<void> }`
  - `Browser.resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string>`
  - `Browser.searchPeople(input: SearchInput): Promise<RawPerson[]>`
  - `Browser.listConnections` is **removed**.

- [ ] **Step 1: Write the failing adapter tests**

Rewrite `tests/browser/adapter-reads.test.ts` so the fake session can serve per-URL HTML, and cover paging. Keep the profile/relationship tests unchanged. Replace the top helper and the two search tests:

```ts
function fakeSession(html: string | ((url: string) => string), urls: string[] = []) {
  const navigations: string[] = [];
  const current = () => (typeof html === 'function' ? html(urls[urls.length - 1] ?? '') : html);
  const page = {
    goto: async (url: string) => { navigations.push(url); urls.push(url); return null; },
    content: async () => current(),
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

const card = (slug: string, degree: 1 | 2 = 2) =>
  `<div role="listitem"><a href="https://www.linkedin.com/in/${slug}/"><div>` +
  `<div id="name-${slug}">${slug}</div>` +
  `<div><p><span>• ${degree}${degree === 1 ? 'st' : 'nd'}</span></p></div>` +
  `<div><p>Engineer at Acme</p></div></div></a></div>`;
const resultsPage = (...cards: string[]) =>
  `<div role="list" componentkey="SearchResults_FirstResult_people">${cards.join('')}</div>`;
const manyCards = (n: number, prefix = 'a') => resultsPage(...Array.from({ length: n }, (_, i) => card(`${prefix}${i}`)));
```

Replace the two existing search tests with:

```ts
  it('searches through the facet URL and parses the page', async () => {
    const { handle, navigations } = fakeSession(searchHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    const people = await browser.searchPeople({ companyId: '6035587', limit: 10, pace: async () => {} });
    expect(people).toHaveLength(2);
    expect(navigations[0]).toContain('currentCompany=%5B%226035587%22%5D');
    expect(navigations.every((url) => !url.includes('keywords='))).toBe(true);
  });

  it('honours firstDegreeOnly', async () => {
    const { handle, navigations } = fakeSession(searchHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    await browser.searchPeople({ companyId: '6035587', limit: 1, firstDegreeOnly: true, pace: async () => {} });
    expect(navigations[0]).toContain('network=%5B%22F%22%5D');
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

  it('resolves a company id from a company page and refuses when ambiguous', async () => {
    const { handle } = fakeSession(companyHtml);
    const browser = new PlaywrightBrowser(handle, 'screenshots');
    expect(await browser.resolveCompanyId({ company: 'LawDepot', companyUrl: 'https://www.linkedin.com/company/lawdepot/' }))
      .toBe('6035587');

    const ambiguous = fakeSession('<code>{"u":"urn:li:fsd_company:111"}</code><code>{"u":"urn:li:fsd_company:222"}</code>');
    const other = new PlaywrightBrowser(ambiguous.handle, 'screenshots');
    await expect(other.resolveCompanyId({ company: 'Acme' })).rejects.toMatchObject({ code: 'COMPANY_NOT_FOUND' });
  });
```

Add `const companyHtml = fs.readFileSync(path.join('tests', 'fixtures', 'company.html'), 'utf8');` next to the existing `searchHtml`/`profileHtml` reads (lines 8-9).

Update the three trailing tests (dead session, `SELECTOR_FAILED`, no-results) to pass `{ companyId: '6035587', pace: async () => {} }` instead of `{ company: 'Acme' }`.

- [ ] **Step 2: Run the adapter tests to verify they fail**

Run: `npx vitest run tests/browser/adapter-reads.test.ts`
Expected: FAIL — `resolveCompanyId` and the new `searchPeople` shape do not exist.

- [ ] **Step 3: Update the adapter interface**

In `src/browser/adapter.ts`, replace `SearchInput` (lines 9-13) and the `Browser` members:

```ts
export interface SearchInput {
  companyId: string;
  firstDegreeOnly?: boolean;
  limit?: number;
  maxPages?: number;
  /** Called before each page after the first, so callers control pacing. */
  pace?: () => Promise<void>;
}
```

Remove `listConnections(company: string): Promise<RawPerson[]>;` from the `Browser` interface and add:

```ts
  resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string>;
```

- [ ] **Step 4: Implement `resolveCompanyId` and paged `searchPeople`**

Replace `searchPeople` and `listConnections` (lines 64-81) with:

```ts
  async resolveCompanyId(input: { company: string; companyUrl?: string }): Promise<string> {
    const asPage = input.companyUrl && isCompanyPageUrl(input.companyUrl) ? input.companyUrl.split('?')[0] as string : undefined;
    const url = asPage ?? LINKEDIN.companyLookup(input.company);
    const html = await this.navigate(url, 'company');
    const id = asPage ? parseCompanyIdFromHtml(html) : parseSoleCompanyIdFromSearchHtml(html);
    if (!id) {
      throw new AppError(
        'COMPANY_NOT_FOUND',
        `Could not resolve a LinkedIn company id for "${input.company}"`,
        'Open the company\'s LinkedIn page in a browser and pass its URL as companyUrl, for example https://www.linkedin.com/company/acme/.',
      );
    }
    return id;
  }

  async searchPeople(input: SearchInput): Promise<RawPerson[]> {
    const limit = input.limit ?? 25;
    const maxPages = input.maxPages ?? 3;
    const pace = input.pace ?? (async () => { await this.session.page.waitForTimeout(2_000); });
    const seen = new Set<string>();
    const people: RawPerson[] = [];
    for (let page = 1; page <= maxPages && people.length < limit; page += 1) {
      if (page > 1) await pace();
      const html = await this.navigate(LINKEDIN.searchPeople(input.companyId, input.firstDegreeOnly ?? false, page), `search-${page}`);
      const parsed = await withArtifacts(this.session.page, this.artifactsDir, `search-parse-${page}`, async () => {
        const found = parseSearchHtml(html);
        // Empty is ambiguous. Only an explicit end marker or a present results
        // shell may mean "no more people"; otherwise the scrape is broken.
        if (found.length === 0 && !looksLikeNoResultsPage(html) && !looksLikeSearchPage(html)) {
          throw new Error('the people page contained no recognizable results');
        }
        return found;
      });
      const fresh = parsed.filter((person) => !seen.has(person.profileSlug));
      if (fresh.length === 0) break;
      for (const person of fresh) { seen.add(person.profileSlug); people.push(person); }
      if (parsed.length < PAGE_SIZE) break;
    }
    return people.slice(0, limit);
  }
```

Update the imports at the top of `src/browser/adapter.ts`: add `AppError` from `../errors.js`, `isCompanyPageUrl, parseCompanyIdFromHtml, parseSoleCompanyIdFromSearchHtml` from `../domain/company.js`, and add `looksLikeSearchPage` to the existing `./parsers.js` import. Add near the top of the class file:

```ts
const PAGE_SIZE = 10;
```

- [ ] **Step 5: Update the discovery tool call sites so src compiles**

In `src/tools/discovery.ts`, replace the body lines 24-25 in `searchPeople`. For now the id is resolved on every call; Task 5 adds caching:

```ts
  await deps.browser.ensure();
  const companyId = await deps.browser.resolveCompanyId({ company, companyUrl: campaign?.companyUrl });
  const raw = await deps.browser.searchPeople({ companyId, firstDegreeOnly: false, limit: input.limit ?? 25 });
```

Replace `listConnections` (lines 50-57):

```ts
export async function listConnections(deps: Deps, input: { company: string; campaignId?: string }) {
  await deps.browser.ensure();
  const campaign = input.campaignId ? deps.store.getCampaign(input.campaignId) : undefined;
  const companyId = await deps.browser.resolveCompanyId({ company: input.company, companyUrl: campaign?.companyUrl });
  const people = await deps.browser.searchPeople({ companyId, firstDegreeOnly: true });
  return people.map((person) => {
    const stored = deps.store.upsertPerson(person);
    return { person: stored, lastContactAt: deps.store.lastInteractionFor(stored.id)?.at };
  });
}
```

Update the `list_connections` tool registration (line 129) to accept the optional campaign:

```ts
  registerTool(server, deps, 'list_connections', 'List your existing 1st-degree connections at a company.', z.object({
    company: z.string(), campaignId: z.string().optional(),
  }), listConnections);
```

- [ ] **Step 6: Update the tool tests' fake browser and the smoke script**

In `tests/tools/discovery.test.ts`, replace `listConnections:` in the fake browser (line 34) with `resolveCompanyId: async () => '6035587',` and change the fake `searchPeople` to accept input:

```ts
      searchPeople: async () => people,
      resolveCompanyId: async () => '6035587',
```

In `scripts/smoke.ts`, replace line 21:

```ts
    const companyId = await deps.browser.resolveCompanyId({ company });
    const people = await deps.browser.searchPeople({ companyId, limit: 5 });
```

- [ ] **Step 7: Typecheck and run the affected suites**

Run: `npm run typecheck`
Expected: no errors.

Run: `npx vitest run tests/browser/adapter-reads.test.ts tests/tools/discovery.test.ts`
Expected: PASS.

- [ ] **Step 8: Run the full suite**

Run: `npm test`
Expected: PASS.

- [ ] **Step 9: Commit**

```bash
git add src/browser/adapter.ts src/tools/discovery.ts tests/browser/adapter-reads.test.ts tests/tools/discovery.test.ts scripts/smoke.ts
git commit -m "feat: resolve company ids and page the people search"
```

---

### Task 5: Guarantee connections and cache the company id

**Files:**
- Modify: `src/types.ts:12-22`
- Modify: `src/store/repository.ts:36-42, 184-193`
- Modify: `src/tools/discovery.ts` (`resolveCompanyId` helper, `searchPeople` body)
- Modify: `tests/store/campaigns.test.ts`
- Modify: `tests/tools/discovery.test.ts`

**Interfaces:**
- Consumes: `Browser.searchPeople`, `Browser.resolveCompanyId` (Task 4).
- Produces:
  - `Campaign.companyId?: string`
  - `UpdateCampaignPatch.companyId?: string`; `updateCampaign` stores it only when non-empty.
  - `discovery.searchPeople` returns `{ company, companyId, campaignId, roleTitle, people }`.

- [ ] **Step 1: Write the failing store test**

Add to `tests/store/campaigns.test.ts`:

```ts
  it('stores a company id only when it is a non-empty string', () => {
    const campaign = store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    expect(store.updateCampaign(campaign.id, { companyId: ' 6035587 ' }).companyId).toBe('6035587');
    expect(store.updateCampaign(campaign.id, { companyId: '   ' }).companyId).toBe('6035587');
  });
```

- [ ] **Step 2: Write the failing regression test for the motivating defect**

In `tests/tools/discovery.test.ts`, add `let connections: RawPerson[];` beside the other module-level fixtures, and set it in `beforeEach` (after `people`):

```ts
  connections = [raw('kundan', 'Product Manager at Acme', 1)];
```

Change the fake `searchPeople` so the connections query differs from the faceted query:

```ts
      searchPeople: async (input: { firstDegreeOnly?: boolean }) => (input.firstDegreeOnly ? connections : people),
      resolveCompanyId: async () => '6035587',
```

Add a spy + test:

```ts
  it('always targets a connection that the faceted results missed', async () => {
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    const slugs = deps.store.listTargets({ campaignId: campaign.id }).map((row) => row.person.profileSlug);
    expect(slugs).toContain('kundan');
  });

  it('resolves a company id once, caches it, and honours includeConnections: false', async () => {
    let calls = 0;
    (deps.browser as unknown as { resolveCompanyId: () => Promise<string> }).resolveCompanyId = async () => { calls += 1; return '6035587'; };
    const campaign = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    expect(calls).toBe(1);
    expect(deps.store.getCampaign(campaign.id).companyId).toBe('6035587');
    await searchPeople(deps, { campaignId: campaign.id, company: 'Acme' });
    expect(calls).toBe(1);

    const other = deps.store.createCampaign({ company: 'Acme', roleTitle: 'Staff Engineer', jobDescription: 'Build.' });
    await searchPeople(deps, { campaignId: other.id, company: 'Acme', includeConnections: false });
    expect(deps.store.listTargets({ campaignId: other.id }).map((row) => row.person.profileSlug)).not.toContain('kundan');
  });
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run tests/store/campaigns.test.ts tests/tools/discovery.test.ts`
Expected: FAIL — `companyId` is not stored, `kundan` is not a target.

- [ ] **Step 4: Add the campaign field and patch support**

In `src/types.ts`, add to `Campaign` (after `companyUrl?` on line 15):

```ts
  companyId?: string;
```

In `src/store/repository.ts`, add `companyId?: string;` to `UpdateCampaignPatch` (lines 36-42) and a line in `updateCampaign` (after line 189):

```ts
    if (patch.companyId !== undefined && patch.companyId.trim()) campaign.companyId = patch.companyId.trim();
```

- [ ] **Step 5: Restore caching and add the connections union**

In `src/tools/discovery.ts`, add a caching resolver helper above `searchPeople` (import `type { Campaign }` from `../types.js`):

```ts
async function resolveCompanyId(deps: Deps, campaign: Campaign | undefined, input: { company: string; companyUrl?: string }): Promise<string> {
  if (campaign?.companyId) return campaign.companyId;
  const id = await deps.browser.resolveCompanyId(input);
  if (campaign) deps.store.updateCampaign(campaign.id, { companyId: id });
  return id;
}
```

Then replace the two direct `deps.browser.resolveCompanyId(...)` calls added in Task 4 with `resolveCompanyId(deps, campaign, …)`:

```ts
  const companyId = await resolveCompanyId(deps, campaign, { company, companyUrl: campaign?.companyUrl });
```

```ts
  const companyId = await resolveCompanyId(deps, campaign, { company: input.company, companyUrl: campaign?.companyUrl });
```

Replace the rest of the `searchPeople` body (from the `deps.browser.searchPeople` call onward) with the union flow:

```ts
  await deps.browser.ensure();
  const companyId = await resolveCompanyId(deps, campaign, { company, companyUrl: campaign?.companyUrl });
  const includeFirst = input.includeConnections ?? true;
  const includeSecond = input.includeSecondDegree ?? true;
  const limit = input.limit ?? 30;
  const pace = async () => { await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random); };

  // The faceted employee list is ordered by LinkedIn's own relevance and is
  // capped at a few pages, so a connection can fall outside it. The
  // network=["F"] query is what guarantees every connection is a target.
  const faceted = await deps.browser.searchPeople({ companyId, firstDegreeOnly: false, limit, maxPages: 3, pace });
  const connections = includeFirst
    ? await deps.browser.searchPeople({ companyId, firstDegreeOnly: true, limit, maxPages: 3, pace })
    : [];

  const seen = new Set<string>();
  const union = [...faceted, ...connections].filter((person) => {
    if (seen.has(person.profileSlug)) return false;
    seen.add(person.profileSlug);
    return person.degree === 1 ? includeFirst : person.degree === 2 ? includeSecond : false;
  });

  const ranked = union.map((person: RawPerson) => {
    const stored = deps.store.upsertPerson(person);
    const score = rankPerson({ headline: person.headline, degree: person.degree, mutualConnections: stored.mutualConnections, roleTitle });
    if (campaign) deps.store.upsertTarget(campaign.id, stored.id, score.total, score);
    return { person: stored, score };
  }).sort((a, b) => b.score.total - a.score.total);

  deps.store.appendInteraction({ type: 'search', ...(campaign ? { campaignId: campaign.id } : {}), text: `search: ${company}` });
  return { company, companyId, campaignId: campaign?.id, roleTitle, people: ranked };
```

Import `awaitDelay` from `../domain/pacing.js` alongside `evaluatePacing` (the file already imports `evaluatePacing` on line 7).

- [ ] **Step 6: Run the tests to verify they pass**

Run: `npx vitest run tests/store/campaigns.test.ts tests/tools/discovery.test.ts`
Expected: PASS.

- [ ] **Step 7: Typecheck and run the full suite**

Run: `npm run typecheck && npm test`
Expected: PASS.

- [ ] **Step 8: Commit**

```bash
git add src/types.ts src/store/repository.ts src/tools/discovery.ts tests/store/campaigns.test.ts tests/tools/discovery.test.ts
git commit -m "feat: guarantee company connections as targets"
```

---

## Self-Review

**Spec coverage:** facet search (Tasks 2, 4); resolve + cache company id (Tasks 1, 4, 5); pagination (Tasks 3, 4); connections union (Task 5); error handling — no keyword fallback and ambiguity throws (Tasks 1, 4), per-page `SELECTOR_FAILED` vs. end-of-results (Tasks 3, 4); `Campaign.companyId` (Task 5); tests and regression test (Tasks 1, 2, 3, 4, 5). The spec's `delay` hook became `pace` (a callable) so pacing can reuse `awaitDelay`; noted in Task 4.

**Placeholder scan:** none — every code step shows the code.

**Type consistency:** `companyId` is a `string` throughout; `SearchInput` fields match between Task 4 definition and all call sites; `resolveCompanyId` signature is identical in adapter and tool.

**Review Focus:** items 1–5 each map to a test — 1 → Task 4 ambiguous test; 2 → Task 1 fixture test; 3 → Task 4 dead-session test; 4 → Tasks 3 and 4; 5 → Task 5 `includeConnections: false` assertion.

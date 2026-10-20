# Company-Facet Target Discovery — Design Spec

Date: 2026-10-20
Status: approved in conversation, awaiting written-spec review

## Purpose

Campaign target discovery currently searches LinkedIn with
`keywords=<company>`, so a campaign's candidate pool is whatever global
relevance ranking the word returns — not the company's employees. Combined
with a single-page fetch, this silently produces a shallow, noisy target
list and misses people the user is already connected to.

This spec replaces the keyword search with LinkedIn's **current-company
facet**, adds real pagination, and guarantees that every 1st-degree
connection at the company is always a target.

### Motivating defect (evidence)

A real campaign ("Web Content Coordinator" at LawDepot) held exactly 10
targets. Two 1st-degree connections existed at LawDepot; only one
(Huey Gonzales) was a target. The other, Kundan Deep Singh, was absent —
even though he would have scored 15 (1st-degree bonus) and out-ranked
nine of the ten existing targets at 8.

Root cause: targets are created only by `search_people`
(`src/tools/discovery.ts:32`), which fetched a **single page** of a
**keyword** search. Kundan was never in the candidate set, so ranking
never ran on him. He entered the person store only via the separate
1st-degree-filtered query, which campaign discovery never used.

## Intended outcome and success criteria

- A campaign's targets are employees of the target company, not profiles
  that merely mention its name.
- Every 1st-degree connection at the company is a target, regardless of
  where they rank in LinkedIn's employee ordering.
- A search returns roughly 30 candidates when the company has that many,
  instead of stopping at one page.
- The fix works on the existing LawDepot campaign with no re-entry: the
  next search resolves and stores its company id.

## Scope

### In scope

- Resolve a company name or LinkedIn URL to its numeric organization id,
  cached on the campaign.
- Replace `keywords=<company>` with `currentCompany=["<id>"]` in people
  search.
- Paginate people search (default cap 3 pages, ~30 people).
- Union a `currentCompany=["<id>"]&network=["F"]` connections query into
  every target set when connections are included.

### Out of scope (YAGNI)

- Past-company, location, or seniority facets.
- Changes to ranking weights or pacing caps.
- Following a company's parent/subsidiary/duplicate org pages.
- Migrating or rewriting existing person/target records.

## Constraints

- **Testability without network.** No live network in tests; the existing
  gated manual smoke run stays the only live check. Paging delays must be
  injectable so tests stay instant.
- **Preserve the scrape invariant.** A broken page must never masquerade
  as "no results" (`src/browser/adapter.ts:71`). This must hold across
  additional pages, not just page one.
- **Real account.** Extra page loads increase account risk; the cap is 3
  pages per search with human-ish delays between loads.
- **TypeScript/Node, existing `Browser` adapter boundary.** Scraping and
  URL mechanics stay inside `src/browser/`; pure parsing stays in
  `src/domain/`.

## Architecture

### Approach

The adapter owns paging and resolution; the tool layer composes queries.

- A new **pure** domain module parses the org id out of company-page HTML
  and derives lookup URLs. Pure so it is testable without a browser,
  mirroring `src/domain/ranking.ts`.
- The `Browser` adapter gains a resolution method and a paging people
  search. URL construction and parsing stay there.
- `discovery.searchPeople` resolves the id once, runs the faceted search,
  unions the connections query, and upserts targets.

### Components

**`src/domain/company.ts` (new, pure)**

- `parseCompanyIdFromHtml(html): string | null` — extract the numeric org
  id, scanning `urn:li:fsd_company:<id>`, `urn:li:organization:<id>`,
  `currentCompany=%5B%22<id>%22%5D`, and the company "People" tab link.
  Extraction is anchored to the page's own organization; if more than one
  unrelated id is present (the page embeds similar companies) and the
  page's own org cannot be identified, return `null` rather than guess.
- `companyLookupUrl({ company, companyUrl })` — the company page URL when
  a vanity slug/URL is available, otherwise the companies keyword-search
  URL.

**`src/browser/linkedin.ts`**

- `searchPeople(companyId, firstDegreeOnly, page)` builds
  `?currentCompany=%5B%22<id>%22%5D&origin=FACETED_SEARCH`, adds
  `&network=%5B%22F%22%5D` when `firstDegreeOnly`, and `&page=<n>` when
  `n > 1`. The `keywords=` form is removed.
- `companyLookup(term)` — companies search URL for a bare name.

**`src/browser/adapter.ts`**

- `Browser.resolveCompanyId({ company, companyUrl }): Promise<string>` —
  navigate, parse via the domain module, throw `AppError('COMPANY_NOT_FOUND')`
  when nothing parses.
- `SearchInput` becomes
  `{ companyId, firstDegreeOnly?, limit?, maxPages?, delay? }`. The
  `company` field is removed so the compiler flags every caller.
- `searchPeople` fetches pages in sequence, de-duping by slug, stopping at
  `limit`, at `maxPages`, or when a valid page yields no new people.
  `delay?(ms)` is an injected hook so pacing comes from
  `deps.sleep`/settings and tests stay fast. Each page is subject to the
  existing parse-failure rule.
- The `Browser.listConnections` helper is removed; call sites do
  resolve-then-search explicitly, keeping adapter methods single-purpose.

**`src/tools/discovery.ts`**

- `searchPeople`: use `campaign.companyId` if present, else call
  `resolveCompanyId({ company, companyUrl })` and persist it. Run the
  faceted search (cap 3 pages, limit ~30) applying the existing
  `includeConnections`/`includeSecondDegree` degree filter. When
  connections are included, run `{ companyId, firstDegreeOnly: true }`
  and **union by slug**. Upsert persons and targets for the union;
  1st-degree people receive the existing `degreeBonus: 15`. Sort by score.
- `list_connections` tool: resolve the id (or reuse a campaign's cached
  id), then `searchPeople({ companyId, firstDegreeOnly: true })`.

**`src/types.ts` / `src/store/repository.ts`**

- `Campaign.companyId?: string`.
- `updateCampaign` accepts a `companyId` patch; only a non-empty string is
  stored.

### Data flow

1. Tool receives `campaignId` (and/or `company`).
2. Id lookup: `campaign.companyId` → else resolve from the page → persist.
3. Faceted employee search, up to 3 pages, de-duped, degree-filtered.
4. Connections query (`network=["F"]`) when enabled.
5. Union by `profileSlug`.
6. `upsertPerson` + `upsertTarget` for each; rank; return sorted.

## Error handling

- Resolution failure → `AppError('COMPANY_NOT_FOUND', …)` naming the next
  step (pass the company's LinkedIn URL as `companyUrl`). No fallback to
  keyword search — a silent fallback would restore the original noisy
  behaviour.
- Ambiguous org id → throw rather than guess; searching the wrong company
  is worse than failing.
- End-of-results vs. broken page — add `looksLikeSearchPage(html)` (the
  results-list shell is present). Empty list **with** the shell means the
  end of results; a missing shell raises `SELECTOR_FAILED`.
- Mid-pagination failure → throw, never return a partial pool. A silent
  partial would reintroduce the under-coverage defect.
- Login walls/checkpoints continue through `ensureSession`/`withRetry`
  and surface as errors, never as empty results.

## Testing

- `tests/domain/company.test.ts` — id extraction from a company-page
  fixture; ambiguity → `null`/throw; absent → `null`; URL derivation for
  name vs. URL inputs.
- `tests/fixtures/company.html` + `tests/browser/parsers.test.ts` — the
  new parse path.
- `tests/browser/adapter-reads.test.ts` — extend `fakeSession` to serve
  different HTML per URL and assert: the loop follows `page=2`, de-dupes
  slugs, honours `limit`/`maxPages`, stops on an empty-but-valid page,
  throws when the shell is missing, and that URLs carry
  `currentCompany=%5B%22<id>%22%5D` with no `keywords=`.
- `tests/tools/discovery.test.ts` — regression test for the motivating
  defect: the fake browser returns faceted results **plus** a 1st-degree
  connection absent from the faceted set; assert that connection is
  targeted, and that `resolveCompanyId` runs once and the id is persisted.
  Existing no-results and `SELECTOR_FAILED` cases stay green after the
  `company` → `companyId` rename.

## Migration and compatibility

The live LawDepot campaign has no `companyId`; it is resolved and stored
lazily on the next search. No data migration is required. Passing
`includeConnections: false` deliberately opts out of the connection
guarantee.

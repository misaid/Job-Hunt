# LinkedIn Modern-DOM Parser Remediation Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Restore reading of LinkedIn search and profile pages by parsing the current client-rendered DOM instead of the legacy embedded `<code>` JSON blobs LinkedIn no longer serves.

**Architecture:** Keep the existing pure-parser design (`page.content()` → `parse*Html(html)`), so the string-fixture test harness is unchanged. Replace the JSON-blob extraction with card-scoped DOM parsing: people results split on `role="listitem"` cards, jobs split on `componentkey="job-card-component-ref-<id>"`, profiles read from the top card and control labels. Add a loud `SELECTOR_FAILED` guard where a search silently returns zero today.

**Tech Stack:** TypeScript (strict), Node >= 22, Playwright, vitest, MCP SDK. No new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-10-19-linkedin-outreach-mcp-design.md` and `docs/superpowers/specs/2026-10-19-linkedin-job-search-design.md`. This plan is a remediation of their parsing assumptions, verified against live HTML captured 2026-10-19.

## Global Constraints

- No new runtime dependencies; parsers stay pure and synchronous.
- Preserve `RawPerson`, `RawProfile`, `RawJob` shapes in `src/types.ts` exactly.
- Keep existing public names: `parseSearchHtml`, `parseProfileHtml`, `parseJobsHtml`, `looksLikeNoResultsPage`, `normalizeWorkplaceType`, `parseJobAge`.
- Keep the existing test harness (fake page returns fixture HTML via `content()`).
- Every parser test reads a sanitized fixture from `tests/fixtures/`; no test hits the network.

## Evidence This Plan Fixes

Captured live 2026-10-19 into `/tmp/opencode/` (people/jobs/profile HTML):

- People + profile pages: `0` `<code>` tags, `0` `publicIdentifier`, `0` inline JSON → `extractJsonBlobs()` returns `[]` → 0 people, empty profile.
- Jobs page: `0` `data-occludable-job-id`, `0` `job-card-list__title`; cards now use `componentkey="job-card-component-ref-<id>"`.
- Profile bug: the whole-page degree fallback regex matched a stray `1st`, reporting a stranger as `degree: 1, relationship: "connected"`.
- People search returns `{ok:true, people:[]}` (silent) instead of failing.
- `/jobs/search/` now redirects to `/jobs/search-results/`.

## Review Focus

Inputs/conditions the spec implies but tests must pin explicitly:

1. A people page that renders zero cards but is not a no-results page → must raise, never return `ok` with `[]`.
2. A profile page for a 2nd-degree stranger containing unrelated `1st` text → degree must be `2`, relationship `none`.
3. A card with no location line, or no `Current:` line → `location` omitted, `company` falls back to the headline.
4. A jobs card that is the clicked/selected one (`Selected, <title>`) → title has no `Selected, ` prefix.
5. Duplicate `componentkey` / repeated anchors for one entity → one result, not two.

---

### Task 1: Capture and sanitize real fixtures

**Files:**
- Modify: `scripts/capture-fixture.ts` (support `jobs`)
- Create: `tests/fixtures/search.html` (replace)
- Create: `tests/fixtures/jobs.html` (replace)
- Create: `tests/fixtures/profile.html` (replace)

**Interfaces:**
- Consumes: `LINKEDIN.searchPeople`, `LINKEDIN.jobsSearch`, `LINKEDIN.profile`.
- Produces: sanitized fixtures with the live structure, real identities replaced.

- [ ] **Step 1: Extend the capture script for jobs**

Add a `jobs` kind to `scripts/capture-fixture.ts` that writes `tests/fixtures/raw/jobs-captured.html` using `LINKEDIN.jobsSearch(keywords, location)`.

- [ ] **Step 2: Capture fresh raw pages**

Run (read-only, requires a live session; close other MCP instances first):

```bash
./node_modules/.bin/tsx scripts/capture-fixture.ts search "LawDepot"
./node_modules/.bin/tsx scripts/capture-fixture.ts profile "mashfiq-shahriar-zaman"
./node_modules/.bin/tsx scripts/capture-fixture.ts jobs "Web Content Coordinator|Edmonton, Alberta"
```

- [ ] **Step 3: Sanitize by hand into the committed fixtures**

Replace every real name/slug/company/location with fictional values while preserving tags, `role="listitem"`, `componentkey="job-card-component-ref-…"`, `aria-label="… Profile 2nd"`, `• 2nd`, class lists (or collapse long class lists), `<img src>` (drop or blank), and the text ordering the parsers rely on. Confirm the committed fixtures contain no real people data:

```bash
grep -rniE "mashfiq|greiner|chao-gao|lawdepot|edmonton" tests/fixtures/*.html
```

Expected: no output.

- [ ] **Step 4: Commit**

```bash
git add scripts/capture-fixture.ts tests/fixtures/search.html tests/fixtures/jobs.html tests/fixtures/profile.html
git commit -m "test: refresh fixtures from LinkedIn's current DOM shape"
```

---

### Task 2: Parse modern people-search cards

**Files:**
- Modify: `src/browser/parsers.ts`
- Test: `tests/browser/parsers.test.ts`

**Interfaces:**
- Consumes: `stripTagsToLines`, `normalizeDegree`, `companyFromHeadline` (new/internal).
- Produces: `parseSearchHtml(html: string): RawPerson[]` unchanged signature; now card-based.

- [ ] **Step 1: Write the failing tests**

```ts
// append inside describe('parseSearchHtml')
it('reads cards from the rendered listitem DOM', () => {
  const people = parseSearchHtml(fixture('search.html'));
  expect(people.map((p) => p.profileSlug)).toEqual(['dana-reed', 'sam-okafor']);
  expect(people[0]).toMatchObject({
    profileSlug: 'dana-reed', name: 'Dana Reed', headline: 'Staff Engineer @ Acme',
    company: 'Acme', degree: 2, location: 'Berlin, Germany',
    profileUrl: 'https://www.linkedin.com/in/dana-reed/',
  });
});

it('omits location when the card shows a control instead of a place', () => {
  const people = parseSearchHtml(fixture('search.html'));
  expect(people[1]?.location).toBeUndefined();
  expect(people[1]?.degree).toBe(3);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/browser/parsers.test.ts -t "rendered listitem"`
Expected: FAIL — parsed array is empty.

- [ ] **Step 3: Implement card parsing**

```ts
const PROFILE_ANCHOR = /linkedin\.com\/in\/([A-Za-z0-9\-_%]+)\//i;
const DEGREE_LINE = /^[·•]?\s*([123])(?:st|nd|rd)$/i;
const CONTROL_LINE = /^(connect|follow|message|pending)$/i;

export function stripTagsToLines(html: string): string[] {
  return html
    .replace(/<(script|style|svg)\b[^>]*>[\s\S]*?<\/\1>/gi, ' ')
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '\n')
    .split('\n')
    .map((line) => unescapeHtml(line).replace(/\s+/g, ' ').trim())
    .filter((line) => line.length > 0);
}

function personFromResultCard(card: string, slug: string): RawPerson | null {
  const lines = stripTagsToLines(card);
  if (lines.length === 0) return null;
  const name = lines[0] ?? slug;
  const degreeIndex = lines.findIndex((line) => DEGREE_LINE.test(line));
  const degree = degreeIndex === -1 ? null : normalizeDegree(lines[degreeIndex]!.match(/([123])/)![1]);
  const headline = degreeIndex === -1 ? '' : (lines[degreeIndex + 1] ?? '');
  const candidate = degreeIndex === -1 ? undefined : lines[degreeIndex + 2];
  const location = candidate && !CONTROL_LINE.test(candidate) && !/^current:/i.test(candidate) ? candidate : undefined;
  const currentIndex = lines.findIndex((line) => /^current:\s/i.test(line));
  const company = (currentIndex === -1 ? undefined : lines[currentIndex + 1]) ?? companyFromHeadline(headline);
  return {
    profileSlug: slug,
    name,
    headline,
    company,
    profileUrl: `https://www.linkedin.com/in/${slug}/`,
    degree,
    ...(location ? { location } : {}),
  };
}

export function parseSearchHtml(html: string): RawPerson[] {
  const seen = new Set<string>();
  const people: RawPerson[] = [];
  for (const card of html.split(/<[^>]*\brole="listitem"[^>]*>/i).slice(1)) {
    const slug = card.match(PROFILE_ANCHOR)?.[1];
    if (!slug || seen.has(slug)) continue;
    const person = personFromResultCard(card, slug);
    if (!person) continue;
    seen.add(slug);
    people.push(person);
  }
  if (people.length > 0) return people;
  // Legacy fallback: earlier page shapes embedded Voyager JSON in <code> blobs.
  for (const blob of extractJsonBlobs(html)) {
    walk(blob, (obj) => {
      const person = mapSearchEntity(obj);
      if (person && !seen.has(person.profileSlug)) {
        seen.add(person.profileSlug);
        people.push(person);
      }
    });
  }
  return people;
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- tests/browser/parsers.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/browser/parsers.ts tests/browser/parsers.test.ts
git commit -m "fix: parse people search from the rendered result cards"
```

---

### Task 3: Parse modern job cards

**Files:**
- Modify: `src/browser/parsers.ts`
- Test: `tests/browser/parsers.test.ts`

**Interfaces:**
- Produces: `parseJobsHtml(html, now)` unchanged signature; card-based, deduped by posting id.

- [ ] **Step 1: Write the failing test**

```ts
it('reads job cards from componentkey refs and strips the Selected prefix', () => {
  const jobs = parseJobsHtml(fixture('jobs.html'), now);
  expect(jobs.map((j) => j.postingId)).toEqual(['4001001', '4001003']);
  expect(jobs[0]).toMatchObject({
    title: 'Senior Product Manager', company: 'Northwind', location: 'Denver, CO',
    workplaceType: 'hybrid', postedText: '3 hours ago',
    postedAt: '2026-10-19T09:00:00.000Z', url: 'https://www.linkedin.com/jobs/view/4001001/',
  });
  expect(jobs[1]?.workplaceType).toBe('remote');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/browser/parsers.test.ts -t "componentkey refs"`
Expected: FAIL — parsed array is empty.

- [ ] **Step 3: Implement card parsing**

```ts
const JOB_CARD_REF = /componentkey="job-card-component-ref-(\d+)"/g;
const POSTED_LINE = /^(?:posted\s+)?(.+?ago|just now|today|yesterday)$/i;

function jobFromCard(card: string, id: string, now: Date): RawJob | null {
  const lines = stripTagsToLines(card);
  if (lines.length === 0) return null;
  const title = (lines[0] ?? '').replace(/^selected,\s*/i, '').trim();
  if (!title) return null;
  const second = lines[1] ?? '';
  const third = lines[2] ?? '';
  const location = /[,(]/.test(third) ? third : '';
  const company = location ? second : (/[,(]/.test(second) ? '' : second);
  const postedLine = lines.find((line) => POSTED_LINE.test(line)) ?? '';
  const postedText = postedLine.replace(/^posted\s+/i, '').trim();
  return {
    postingId: id,
    title,
    company,
    location,
    workplaceType: normalizeWorkplaceType(location || card),
    url: `https://www.linkedin.com/jobs/view/${id}/`,
    postedText,
    postedAt: postedText ? parseJobAge(postedText, now) : null,
  };
}

export function parseJobsHtml(html: string, now: Date): RawJob[] {
  const starts: Array<{ id: string; index: number }> = [];
  const seenIds = new Set<string>();
  for (const match of html.matchAll(JOB_CARD_REF)) {
    const id = match[1]!;
    if (seenIds.has(id)) continue;
    seenIds.add(id);
    starts.push({ id, index: html.lastIndexOf('<', match.index) });
  }
  const found = new Map<string, RawJob>();
  for (let i = 0; i < starts.length; i += 1) {
    const { id, index } = starts[i]!;
    const end = starts[i + 1]?.index ?? html.length;
    const job = jobFromCard(html.slice(index, end), id, now);
    if (job && !found.has(job.postingId)) found.set(job.postingId, job);
  }
  if (found.size > 0) return [...found.values()];
  // Legacy fallback: embedded JSON blobs and old card markup.
  for (const blob of extractJsonBlobs(html)) {
    walk(blob, (obj) => {
      const job = jobFromRecord(obj, now);
      if (job && !found.has(job.postingId)) found.set(job.postingId, job);
    });
  }
  for (const job of jobCardsFromHtml(html, now)) {
    if (!found.has(job.postingId)) found.set(job.postingId, job);
  }
  return [...found.values()];
}
```

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- tests/browser/parsers.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/browser/parsers.ts tests/browser/parsers.test.ts
git commit -m "fix: parse job search from componentkey job cards"
```

---

### Task 4: Parse profiles without the whole-page degree fallback

**Files:**
- Modify: `src/browser/parsers.ts`
- Test: `tests/browser/parsers.test.ts`

**Interfaces:**
- Produces: `parseProfileHtml(html, slug)` unchanged signature; degree from the profile's own card, never from unrelated page text.

- [ ] **Step 1: Write the failing tests**

```ts
it('reads degree and relationship from the profile card, not stray page text', () => {
  const profile = parseProfileHtml(fixture('profile.html'), 'dana-reed');
  expect(profile).toMatchObject({
    profileSlug: 'dana-reed', name: 'Dana Reed', degree: 2, relationship: 'none',
    company: 'Acme', mutualConnections: 12,
  });
});

it('never reports a stranger as connected from unrelated 1st text', () => {
  const html = '<html><body><p>Marco 1st degree connection</p>'
    + '<div aria-label="Dana Reed Verified Profile 2nd"><a href="/in/dana-reed/">Dana Reed</a></div>'
    + '<button aria-label="Connect">Connect</button></body></html>';
  const profile = parseProfileHtml(html, 'dana-reed');
  expect(profile.degree).toBe(2);
  expect(profile.relationship).toBe('none');
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/browser/parsers.test.ts -t "profile card"`
Expected: FAIL — degree is `1` / relationship `connected`.

- [ ] **Step 3: Implement profile-card parsing**

```ts
const PROFILE_DEGREE_LABEL = /Profile\s+([123])(?:st|nd|rd)\b/i;

function topCardHtml(html: string, slug: string): string {
  const anchorIndex = html.search(new RegExp(`linkedin\\.com/in/${slug}/`, 'i'));
  if (anchorIndex === -1) return html;
  const start = html.lastIndexOf('<', anchorIndex);
  return html.slice(start, start + 40_000);
}

export function parseProfileHtml(html: string, slug: string): RawProfile {
  const card = topCardHtml(html, slug);
  const lines = stripTagsToLines(card);
  const labelDegree = normalizeDegree(html.match(PROFILE_DEGREE_LABEL)?.[1]);
  const bulletDegree = normalizeDegree(lines.find((line) => DEGREE_LINE.test(line))?.match(/([123])/)?.[1]);
  const degree = labelDegree ?? bulletDegree;
  const name = lines.find((line) => line !== slug && !CONTROL_LINE.test(line)) ?? slug;
  const currentIndex = lines.findIndex((line) => /^current:\s/i.test(line));
  const headline = lines.find((line, i) => i > 0 && !CONTROL_LINE.test(line) && line !== name
    && !/^current:/i.test(line) && !/[,(]/.test(line) && !POSTED_LINE.test(line)) ?? '';
  const company = (currentIndex === -1 ? undefined : lines[currentIndex + 1]) ?? companyFromHeadline(headline);
  const mutual = lines.join(' ').match(/(\d+)\s+mutual connections?/i);
  const controls = lines.filter((line) => CONTROL_LINE.test(line)).map((line) => line.toLowerCase());
  const relationship: Relationship = degree === 1
    ? 'connected'
    : controls.includes('pending') ? 'pending' : controls.includes('connect') ? 'none' : 'connected';
  return {
    profileSlug: slug,
    name,
    headline,
    company,
    degree: degree ?? null,
    relationship,
    ...(mutual ? { mutualConnections: Number(mutual[1]) } : {}),
  };
}
```

Then delete the now-unused `relationshipFromText` helper and the old whole-page `text`/regex degree path.

- [ ] **Step 4: Run to verify it passes**

Run: `npm test -- tests/browser/parsers.test.ts`
Expected: PASS.

- [ ] **Step 5: Commit**

```bash
git add src/browser/parsers.ts tests/browser/parsers.test.ts
git commit -m "fix: read profile degree and relationship from the profile card only"
```

---

### Task 5: Wait for the SPA and fail loudly on zero people

**Files:**
- Modify: `src/browser/adapter.ts`
- Test: `tests/browser/adapter-reads.test.ts`

**Interfaces:**
- Consumes: `withArtifacts`, `looksLikeNoResultsPage` (newly imported), `parseSearchHtml`.
- Produces: `searchPeople` throws `SELECTOR_FAILED` (with an artifact) when a rendered search yields no cards and shows no genuine no-results marker.

- [ ] **Step 1: Write the failing test**

```ts
it('raises SELECTOR_FAILED instead of returning an empty list', async () => {
  const { handle } = fakeSession('<html><body><div>Nothing recognisable</div></body></html>');
  const browser = new PlaywrightBrowser(handle, 'screenshots');
  await expect(browser.searchPeople({ company: 'Acme' })).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
});

it('still returns an empty list for a genuine no-results page', async () => {
  const { handle } = fakeSession('<html><body><p>No results found for Acme</p></body></html>');
  const browser = new PlaywrightBrowser(handle, 'screenshots');
  await expect(browser.searchPeople({ company: 'Acme' })).resolves.toEqual([]);
});
```

- [ ] **Step 2: Run to verify it fails**

Run: `npm test -- tests/browser/adapter-reads.test.ts -t "SELECTOR_FAILED"`
Expected: FAIL — it resolves to `[]`.

- [ ] **Step 3: Implement the guard and a render wait**

Add to the fake session's `page` stub: `getByRole: () => ({ first: () => ({ waitFor: async () => undefined }) })` and `waitForSelector: async () => ({})`. Then in `src/browser/adapter.ts`:

```ts
async searchPeople(input: SearchInput): Promise<RawPerson[]> {
  const html = await withArtifacts(this.session.page, this.artifactsDir, 'search', async () => {
    const rendered = await this.navigate(LINKEDIN.searchPeople(input.company, input.firstDegreeOnly ?? false), 'search-navigate');
    const people = parseSearchHtml(rendered);
    if (people.length === 0 && !looksLikeNoResultsPage(rendered)) {
      throw new Error('the people page contained no recognizable results');
    }
    return rendered;
  });
  const people = parseSearchHtml(html);
  return input.limit === undefined ? people : people.slice(0, input.limit);
}
```

Import `looksLikeNoResultsPage` alongside the other parser imports.

- [ ] **Step 4: Run to verify it passes and the suite stays green**

Run: `npm test`
Expected: PASS. Fix any fixture-ordering assumptions surfaced by the refresh.

- [ ] **Step 5: Commit**

```bash
git add src/browser/adapter.ts src/browser/linkedin.ts tests/browser/adapter-reads.test.ts
git commit -m "fix: surface SELECTOR_FAILED when a people search parses nothing"
```

---

### Task 6: Verify end to end and document

**Files:**
- Modify: `README.md` (parse strategy note in the Safety model / Smoke section)
- Test: `tests/**` (full suite)

- [ ] **Step 1: Typecheck and full unit suite**

```bash
npm run typecheck && npm test
```

Expected: clean.

- [ ] **Step 2: Live read-only smoke**

Close every other LinkedIn MCP instance (the Claude Desktop one and any stale OpenCode one) so the profile lock is free, then:

```bash
LINKEDIN_SMOKE=1 npm run smoke -- --company "LawDepot"
```

Expected: a non-zero people count with score breakdowns, and no artifact directory created.

- [ ] **Step 3: Re-run the real campaign search**

Call `search_people` for the existing LawDepot campaign and confirm `people` is non-empty and `list_targets` shows ranked targets.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: record the DOM-based parse strategy and fixture refresh workflow"
```

---

## Self-Review

- **Spec coverage:** people search (Task 2), jobs search (Task 3), profile/relationship (Task 4), silent-zero failure (Task 5), fixtures + workflow (Tasks 1, 6). `selectRecentJobs` remote-hiding is unchanged and still covered by `tests/domain/jobs.test.ts`.
- **Placeholders:** none; every code step is concrete.
- **Type consistency:** `stripTagsToLines`, `DEGREE_LINE`, `CONTROL_LINE`, `POSTED_LINE`, `personFromResultCard`, `jobFromCard`, `topCardHtml` are defined before use and reused across tasks.
- **Review focus:** each of the five listed failure modes is pinned by a test in Task 2, 3, or 4.

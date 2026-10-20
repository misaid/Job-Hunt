# LinkedIn Job Search Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Search LinkedIn job postings by role and location, hide fully-remote postings, order the rest by most recent, and persist them as records the user can track.

**Architecture:** One Playwright navigation to LinkedIn's facet-driven jobs search URL (`f_WT=1,3` excludes remote, `sortBy=DD` orders by date), interpreted by a pure parser into `RawJob[]`, narrowed by a pure domain function that re-enforces the remote exclusion and the recency order locally, then upserted into the existing atomic `state.json` through new `Store` methods and exposed as three MCP tools.

**Tech Stack:** TypeScript ESM (NodeNext), Node ≥ 22, Playwright, `@modelcontextprotocol/sdk`, zod, vitest. No new runtime dependencies.

**Spec:** `docs/superpowers/specs/2026-10-19-linkedin-job-search-design.md`

## Global Constraints

- TypeScript ESM, `module`/`moduleResolution` NodeNext; use `import type` for type-only imports. Node ≥ 22.
- No new runtime dependencies. The only allowed libraries are Playwright, the MCP SDK, zod, and Node built-ins.
- One atomic `state.json` at mode `0600`; adding a field must not break an existing file.
- Time is always injected. No `Date.now()` in module logic; the adapter gains a clock parameter defaulting to `() => new Date()`.
- Randomness is injected; `randomUUID` is the only exception and is already used for ids.
- Irreversible LinkedIn actions need a prepared approval. `search_jobs` performs no LinkedIn write and takes no approval, exactly like `search_people`.
- Errors are `AppError` with `code`, `message`, `remedy`. Codes available: `SESSION_EXPIRED`, `RATE_LIMITED`, `APPROVAL_EXPIRED`, `APPROVAL_USED`, `ALREADY_PENDING`, `ALREADY_CONNECTED`, `NOT_CONNECTED`, `DUPLICATE_MESSAGE`, `SELECTOR_FAILED`, `AMBIGUOUS_WRITE`, `NOT_FOUND`, `INVALID_INPUT`.
- Tests never touch the network and never launch a real browser.
- Conventional commits.

## Review Focus

Five input classes the spec implies but does not spell out. Each is pinned by a test in the task that owns the code:

1. **A results page whose markup changed must not look like "no jobs exist."** A zero-card page with no no-results marker throws `SELECTOR_FAILED` with an artifact path; only a page carrying an explicit no-results marker returns empty. — Task 5.
2. **Real age strings beyond the simple form.** `"30+ days ago"` and `"Reposted 3 weeks ago"` must parse to a real timestamp, and an unrecognised age must be `null` so it sorts last rather than sorting as "now". — Task 2.
3. **The same posting appearing twice on one page** (a promoted duplicate) must collapse to one record, or the user sees phantom jobs. — Task 2.
4. **An existing `state.json` written before this feature** has no `jobs` key and must still load and report zero jobs, not crash. — Task 1.
5. **Blank keywords or location must be rejected before any navigation**, so a typo does not spend a page load or start a session check. — Task 6.

---

### Task 1: Job types and state backfill

**Files:**
- Modify: `src/types.ts`
- Modify: `src/store/state.ts`
- Test: `tests/store/state.test.ts` (add one test)

**Interfaces:**
- Produces: `WorkplaceType = 'on_site' | 'remote' | 'hybrid' | 'unknown'`, `JobStatus = 'new' | 'applied' | 'skipped'`, `RawJob`, `Job`; `StateDoc.jobs: Job[]`.

- [ ] **Step 1: Write the failing test**

Add to `tests/store/state.test.ts`, inside the existing top-level `describe`. That file already binds `fs`, `file`, `StateFile`, and a fresh temp `file` per test, so use them directly:

```ts
  it('loads a state file written before job records existed', () => {
    fs.writeFileSync(file, JSON.stringify({
      version: 1, campaigns: [], people: [], targets: [], interactions: [], approvals: [], variants: [],
      settings: { invitesPerDay: 10, invitesPerWeek: 40, messagesPerDay: 25, minDelayMs: 3000, maxDelayMs: 9000, noteMaxChars: 300, messageMaxChars: 1900 },
    }));
    const doc = new StateFile(file).doc();
    expect(doc.jobs).toEqual([]);
  });
```

- [ ] **Step 2: Run the test to verify it fails**

Run: `npx vitest run tests/store/state.test.ts`
Expected: FAIL — `doc.jobs` is `undefined`, so `toEqual([])` fails.

- [ ] **Step 3: Add the types**

Append to `src/types.ts`:

```ts
export type WorkplaceType = 'on_site' | 'remote' | 'hybrid' | 'unknown';
export type JobStatus = 'new' | 'applied' | 'skipped';

export interface RawJob {
  postingId: string;
  title: string;
  company: string;
  location: string;
  workplaceType: WorkplaceType;
  url: string;
  postedText: string;
  postedAt: string | null;
}

export interface Job extends RawJob {
  id: string;
  status: JobStatus;
  firstSeenAt: string;
  lastSeenAt: string;
  notes?: string;
}
```

- [ ] **Step 4: Add `jobs` to the state document**

In `src/store/state.ts`:

1. Extend the type import with `Job`:
   `import type { Approval, Campaign, Interaction, Job, Person, Settings, Target, Variant } from '../types.js';`
2. Add to `StateDoc`: `jobs: Job[];` directly after `campaigns: Campaign[];`.
3. Add to `defaultState()`: `jobs: [],` directly after `campaigns: [],`.
4. In `doc()`, add `jobs: parsed.jobs ?? [],` directly after `campaigns: parsed.campaigns ?? [],`.

- [ ] **Step 5: Run the test to verify it passes**

Run: `npx vitest run tests/store/state.test.ts && npm run typecheck`
Expected: PASS, typecheck clean. Nothing else constructs a `StateDoc` by hand, so adding the field breaks no other file.

- [ ] **Step 6: Commit**

```bash
git add src/types.ts src/store/state.ts tests/store/state.test.ts
git commit -m "feat: add job record types and backfill jobs in the state file"
```

---

### Task 2: Job card and relative-age parsing

**Files:**
- Modify: `src/browser/parsers.ts`
- Create: `tests/fixtures/jobs.html`
- Test: `tests/browser/parsers.test.ts` (add a new `describe`)

**Interfaces:**
- Consumes: `WorkplaceType`, `RawJob` from Task 1; the existing private helpers `extractJsonBlobs`, `walk`, `textOf`, `unescapeHtml` in the same file.
- Produces: `parseJobAge(text: string, now: Date): string | null`, `normalizeWorkplaceType(...sources: unknown[]): WorkplaceType`, `parseJobsHtml(html: string, now: Date): RawJob[]`, `looksLikeNoResultsPage(html: string): boolean`.

- [ ] **Step 1: Create the fixture**

`tests/fixtures/jobs.html`:

```html
<html><body>
<code>{"included":[
 {"$type":"com.linkedin.voyager.dash.jobs.JobPosting","entityUrn":"urn:li:fsd_jobPosting:4001001","title":{"text":"Senior Product Manager"},"companyName":{"text":"Northwind"},"formattedLocation":"Denver, CO","workplaceTypes":["urn:li:fs_workplaceType:3"],"listedAtText":"3 hours ago"},
 {"$type":"com.linkedin.voyager.dash.jobs.JobPosting","entityUrn":"urn:li:fsd_jobPosting:4001002","title":{"text":"Product Manager, Platform"},"companyName":{"text":"Contoso"},"formattedLocation":"Boulder, CO","workplaceTypes":["urn:li:fs_workplaceType:1"],"listedAtText":"2 days ago"},
 {"$type":"com.linkedin.voyager.dash.jobs.JobPosting","entityUrn":"urn:li:fsd_jobPosting:4001003","title":{"text":"Product Manager, Remote"},"companyName":{"text":"Globex"},"formattedLocation":"Denver, CO","workplaceTypes":["urn:li:fs_workplaceType:2"],"listedAtText":"1 day ago"},
 {"$type":"com.linkedin.voyager.dash.jobs.JobPosting","entityUrn":"urn:li:fsd_jobPosting:4001004","title":{"text":"Product Owner"},"companyName":{"text":"Initech"},"formattedLocation":"Denver, CO","listedAtText":"Reposted 3 weeks ago"},
 {"$type":"com.linkedin.voyager.dash.jobs.JobPosting","entityUrn":"urn:li:fsd_jobPosting:4001001","title":{"text":"Senior Product Manager"},"companyName":{"text":"Northwind"},"formattedLocation":"Denver, CO","workplaceTypes":["urn:li:fs_workplaceType:3"],"listedAtText":"3 hours ago"}
]}</code>
<ul>
<li data-occludable-job-id="4001005" class="job-card-container">
  <a class="job-card-list__title" href="/jobs/view/4001005/">Staff Product Manager</a>
  <span class="job-card-container__primary-description">Umbrella</span>
  <span class="job-card-container__metadata-item">Denver, CO</span>
  <time datetime="2026-09-19">30+ days ago</time>
</li>
</ul>
</body></html>
```

- [ ] **Step 2: Write the failing tests**

Add to `tests/browser/parsers.test.ts`. Extend the existing import line so it also imports `looksLikeNoResultsPage`, `normalizeWorkplaceType`, `parseJobAge`, and `parseJobsHtml` from `../../src/browser/parsers.js`, then append:

```ts
describe('parseJobAge', () => {
  const now = new Date('2026-10-19T12:00:00.000Z');

  it('parses the forms LinkedIn actually shows', () => {
    expect(parseJobAge('3 hours ago', now)).toBe('2026-10-19T09:00:00.000Z');
    expect(parseJobAge('2 days ago', now)).toBe('2026-10-17T12:00:00.000Z');
    expect(parseJobAge('Reposted 3 weeks ago', now)).toBe('2026-09-28T12:00:00.000Z');
    expect(parseJobAge('30+ days ago', now)).toBe('2026-09-19T12:00:00.000Z');
    expect(parseJobAge('30 minutes ago', now)).toBe('2026-10-19T11:30:00.000Z');
    expect(parseJobAge('1 month ago', now)).toBe('2026-09-19T12:00:00.000Z');
  });

  it('returns null for an age it does not recognise', () => {
    expect(parseJobAge('', now)).toBeNull();
    expect(parseJobAge('Promoted', now)).toBeNull();
    expect(parseJobAge('a while back', now)).toBeNull();
  });
});

describe('normalizeWorkplaceType', () => {
  it('maps the facet urns and the card words', () => {
    expect(normalizeWorkplaceType(['urn:li:fs_workplaceType:1'])).toBe('on_site');
    expect(normalizeWorkplaceType(['urn:li:fs_workplaceType:2'])).toBe('remote');
    expect(normalizeWorkplaceType(['urn:li:fs_workplaceType:3'])).toBe('hybrid');
    expect(normalizeWorkplaceType('Work from home')).toBe('remote');
    expect(normalizeWorkplaceType('Hybrid work')).toBe('hybrid');
    expect(normalizeWorkplaceType('On-site')).toBe('on_site');
    expect(normalizeWorkplaceType(undefined)).toBe('unknown');
    expect(normalizeWorkplaceType('Denver, CO')).toBe('unknown');
  });
});

describe('parseJobsHtml', () => {
  const now = new Date('2026-10-19T12:00:00.000Z');

  it('reads embedded postings and card markup, collapsing a duplicate id', () => {
    const jobs = parseJobsHtml(fixture('jobs.html'), now);
    expect(jobs).toHaveLength(5);

    const senior = jobs.find((job) => job.postingId === '4001001');
    expect(senior).toMatchObject({
      title: 'Senior Product Manager', company: 'Northwind', location: 'Denver, CO',
      workplaceType: 'hybrid', postedText: '3 hours ago', postedAt: '2026-10-19T09:00:00.000Z',
      url: 'https://www.linkedin.com/jobs/view/4001001/',
    });

    expect(jobs.find((job) => job.postingId === '4001002')?.workplaceType).toBe('on_site');
    expect(jobs.find((job) => job.postingId === '4001003')?.workplaceType).toBe('remote');
    expect(jobs.find((job) => job.postingId === '4001004')?.postedAt).toBe('2026-09-28T12:00:00.000Z');

    const card = jobs.find((job) => job.postingId === '4001005');
    expect(card).toMatchObject({
      title: 'Staff Product Manager', company: 'Umbrella', workplaceType: 'unknown', postedAt: '2026-09-19T12:00:00.000Z',
    });
  });

  it('ignores a posting that has no id or no title', () => {
    const html = '<code>{"a":{"title":{"text":"No id here"},"companyName":{"text":"Acme"}}}</code>';
    expect(parseJobsHtml(html, now)).toEqual([]);
  });

  it('recognises a no-results page', () => {
    expect(looksLikeNoResultsPage('<p>No matching jobs found. Try a new search.</p>')).toBe(true);
    expect(looksLikeNoResultsPage('<p>Something else entirely</p>')).toBe(false);
  });
});
```

The `fixture` helper already exists in that test file, bound as
`const fixture = (name: string) => fs.readFileSync(path.join('tests', 'fixtures', name), 'utf8');`.

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run tests/browser/parsers.test.ts`
Expected: FAIL — `parseJobAge` is not exported from `../../src/browser/parsers.js`.

- [ ] **Step 4: Implement the parsing**

In `src/browser/parsers.ts`, extend the type import to include `RawJob` and `WorkplaceType`, and append:

```ts
const AGE_UNITS_MS: Record<string, number> = {
  minute: 60_000,
  hour: 3_600_000,
  day: 86_400_000,
  week: 604_800_000,
  month: 2_592_000_000,
  year: 31_536_000_000,
};

const NO_RESULTS_MARKER = /no matching jobs|no results found|didn'?t match|try a new search/i;

const WORKPLACE_BY_FACET: Record<string, WorkplaceType> = { '1': 'on_site', '2': 'remote', '3': 'hybrid' };

const JOB_URN = /jobPosting:(\d+)/;

export function parseJobAge(text: string, now: Date): string | null {
  const cleaned = text.replace(/reposted\s+/i, '').replace(/\s+/g, ' ').trim().toLowerCase();
  if (cleaned === 'now' || cleaned === 'just now' || cleaned === 'today') return now.toISOString();
  if (cleaned === 'yesterday') return new Date(now.getTime() - 86_400_000).toISOString();
  const match = cleaned.match(/^(\d+)\+?\s*(minute|hour|day|week|month|year)s?\s+ago/);
  if (!match) return null;
  const amount = Number(match[1]);
  const unit = AGE_UNITS_MS[match[2] ?? ''];
  if (unit === undefined || !Number.isFinite(amount)) return null;
  return new Date(now.getTime() - amount * unit).toISOString();
}

/** The facet urn is the authority; card words are the fallback; silence is `unknown`. */
export function normalizeWorkplaceType(...sources: unknown[]): WorkplaceType {
  for (const source of sources) {
    if (typeof source === 'boolean') {
      if (source) return 'remote';
      continue;
    }
    if (Array.isArray(source)) {
      const nested = normalizeWorkplaceType(...source);
      if (nested !== 'unknown') return nested;
      continue;
    }
    if (typeof source === 'string') {
      const facet = source.match(/workplaceType:(\d+)/)?.[1];
      const mapped = facet ? WORKPLACE_BY_FACET[facet] : undefined;
      if (mapped) return mapped;
      if (/\bremote\b|work from home/i.test(source)) return 'remote';
      if (/\bhybrid\b/i.test(source)) return 'hybrid';
      if (/\bon-?site\b/i.test(source)) return 'on_site';
    }
  }
  return 'unknown';
}

export function looksLikeNoResultsPage(html: string): boolean {
  return NO_RESULTS_MARKER.test(html);
}

function firstString(value: unknown): string {
  return textOf(value).trim();
}

function isoOrNull(value: unknown): string | null {
  if (typeof value === 'number' && Number.isFinite(value)) return new Date(value).toISOString();
  if (typeof value === 'string') {
    const parsed = new Date(value);
    if (!Number.isNaN(parsed.getTime())) return parsed.toISOString();
  }
  return null;
}

function jobFromRecord(value: unknown, now: Date): RawJob | null {
  if (!value || typeof value !== 'object') return null;
  const obj = value as Record<string, unknown>;
  const urn = firstString(obj.entityUrn) || firstString(obj.trackingUrn) || firstString(obj.dashEntityUrn);
  const urnId = urn.match(JOB_URN)?.[1];
  const postingId = typeof obj.jobPostingId === 'number'
    ? String(obj.jobPostingId)
    : firstString(obj.jobPostingId) || urnId || '';
  const title = firstString(obj.title);
  if (!postingId || !title) return null;
  const postedText = firstString(obj.listedAtText) || firstString(obj.postedTimeAgo);
  const postedAt = isoOrNull(obj.listedAt) ?? (postedText ? parseJobAge(postedText, now) : null);
  return {
    postingId,
    title,
    company: firstString(obj.companyName) || firstString(obj.company),
    location: firstString(obj.formattedLocation) || firstString(obj.locationName),
    workplaceType: normalizeWorkplaceType(obj.workplaceTypes, obj.workplaceType, obj.workRemoteAllowed),
    url: `https://www.linkedin.com/jobs/view/${postingId}/`,
    postedText,
    postedAt,
  };
}

function capture(block: string, pattern: RegExp): string {
  const match = block.match(pattern);
  return match ? unescapeHtml((match[1] ?? '').replace(/<[^>]+>/g, ' ')).replace(/\s+/g, ' ').trim() : '';
}

function jobCardsFromHtml(html: string, now: Date): RawJob[] {
  const jobs: RawJob[] = [];
  for (const block of html.split(/data-occludable-job-id="/).slice(1)) {
    const postingId = block.match(/^(\d+)/)?.[1];
    if (!postingId) continue;
    const title = capture(block, /class="[^"]*job-card-list__title[^"]*"[^>]*>([\s\S]*?)<\//);
    if (!title) continue;
    const postedText = capture(block, /<time[^>]*>([\s\S]*?)<\/time>/);
    const cardText = block.replace(/<[^>]+>/g, ' ');
    jobs.push({
      postingId,
      title,
      company: capture(block, /class="[^"]*job-card-container__(?:primary-description|company-name)[^"]*"[^>]*>([\s\S]*?)<\//),
      location: capture(block, /class="[^"]*job-card-container__metadata-item[^"]*"[^>]*>([\s\S]*?)<\//),
      workplaceType: normalizeWorkplaceType(cardText),
      url: `https://www.linkedin.com/jobs/view/${postingId}/`,
      postedText,
      postedAt: postedText ? parseJobAge(postedText, now) : null,
    });
  }
  return jobs;
}

export function parseJobsHtml(html: string, now: Date): RawJob[] {
  const found = new Map<string, RawJob>();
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

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run tests/browser/parsers.test.ts && npm run typecheck`
Expected: PASS (the existing people/profile parser tests plus the new job tests), typecheck clean.

- [ ] **Step 6: Commit**

```bash
git add src/browser/parsers.ts tests/browser/parsers.test.ts tests/fixtures/jobs.html
git commit -m "feat: parse job postings and relative posting ages"
```

---

### Task 3: Recency order and the remote exclusion

**Files:**
- Create: `src/domain/jobs.ts`
- Test: `tests/domain/jobs.test.ts`

**Interfaces:**
- Consumes: `RawJob`, `WorkplaceType` from Task 1.
- Produces: `interface JobSelection { jobs: RawJob[]; hiddenRemote: number }`, `selectRecentJobs(jobs: RawJob[], opts?: { limit?: number }): JobSelection`.

- [ ] **Step 1: Write the failing tests**

`tests/domain/jobs.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { selectRecentJobs } from '../../src/domain/jobs.js';
import type { RawJob } from '../../src/types.js';

const job = (postingId: string, workplaceType: RawJob['workplaceType'], postedAt: string | null): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO',
  workplaceType, url: `https://www.linkedin.com/jobs/view/${postingId}/`,
  postedText: postedAt ? 'x ago' : '', postedAt,
});

describe('selectRecentJobs', () => {
  it('hides remote postings, keeps on-site, hybrid, and unknown, and counts the hidden', () => {
    const result = selectRecentJobs([
      job('1', 'remote', '2026-10-19T11:00:00.000Z'),
      job('2', 'on_site', '2026-10-19T10:00:00.000Z'),
      job('3', 'hybrid', '2026-10-19T09:00:00.000Z'),
      job('4', 'unknown', '2026-10-19T08:00:00.000Z'),
    ]);
    expect(result.jobs.map((entry) => entry.postingId)).toEqual(['2', '3', '4']);
    expect(result.hiddenRemote).toBe(1);
  });

  it('orders by recency with unparseable dates last', () => {
    const result = selectRecentJobs([
      job('old', 'on_site', '2026-10-01T00:00:00.000Z'),
      job('unknown-age', 'on_site', null),
      job('new', 'hybrid', '2026-10-19T00:00:00.000Z'),
    ]);
    expect(result.jobs.map((entry) => entry.postingId)).toEqual(['new', 'old', 'unknown-age']);
  });

  it('keeps the incoming order among postings with no date and applies the limit last', () => {
    const result = selectRecentJobs([
      job('a', 'on_site', null), job('b', 'on_site', null), job('c', 'on_site', null),
    ], { limit: 2 });
    expect(result.jobs.map((entry) => entry.postingId)).toEqual(['a', 'b']);
  });

  it('returns an empty selection for an empty input', () => {
    expect(selectRecentJobs([])).toEqual({ jobs: [], hiddenRemote: 0 });
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/domain/jobs.test.ts`
Expected: FAIL — cannot resolve `../../src/domain/jobs.js`.

- [ ] **Step 3: Implement the selection**

`src/domain/jobs.ts`:

```ts
import type { RawJob } from '../types.js';

export interface JobSelection {
  jobs: RawJob[];
  hiddenRemote: number;
}

function byRecency(a: RawJob, b: RawJob): number {
  if (a.postedAt && b.postedAt) {
    if (a.postedAt === b.postedAt) return 0;
    return a.postedAt < b.postedAt ? 1 : -1;
  }
  if (a.postedAt) return -1;
  if (b.postedAt) return 1;
  return 0;
}

/**
 * The requirement is a guarantee, not a preference: fully-remote postings never
 * reach the caller, and the newest are first. Both are enforced here rather than
 * trusted to LinkedIn's facets, and both are pure so they are testable alone.
 */
export function selectRecentJobs(jobs: RawJob[], opts: { limit?: number } = {}): JobSelection {
  const hiddenRemote = jobs.filter((job) => job.workplaceType === 'remote').length;
  const ordered = jobs.filter((job) => job.workplaceType !== 'remote').sort(byRecency);
  return {
    jobs: opts.limit === undefined ? ordered : ordered.slice(0, opts.limit),
    hiddenRemote,
  };
}
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/domain/jobs.test.ts && npm run typecheck`
Expected: PASS (4 tests), typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add src/domain/jobs.ts tests/domain/jobs.test.ts
git commit -m "feat: select recent job postings and hide remote ones"
```

---

### Task 4: Job records in the store

**Files:**
- Modify: `src/store/repository.ts`
- Test: `tests/store/jobs.test.ts`

**Interfaces:**
- Consumes: `Job`, `RawJob`, `JobStatus` from Task 1; the existing `Store` clock, `raw()`, and `persist()`.
- Produces: `interface ListJobsFilter { status?: JobStatus | JobStatus[]; company?: string; limit?: number }`; `Store.upsertJob(input: RawJob): { job: Job; created: boolean }`, `Store.getJob(id: string): Job`, `Store.listJobs(filter?: ListJobsFilter): Job[]`, `Store.setJobStatus(id: string, status: JobStatus, note?: string): Job`.

- [ ] **Step 1: Write the failing tests**

`tests/store/jobs.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { RawJob } from '../../src/types.js';

let dir: string;
let store: Store;

const raw = (postingId: string, overrides: Partial<RawJob> = {}): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO',
  workplaceType: 'hybrid', url: `https://www.linkedin.com/jobs/view/${postingId}/`,
  postedText: '2 days ago', postedAt: '2026-10-17T12:00:00.000Z',
  ...overrides,
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('job records', () => {
  it('creates a record with a job_ id and status new', () => {
    const { job, created } = store.upsertJob(raw('4001001'));
    expect(created).toBe(true);
    expect(job.id.startsWith('job_')).toBe(true);
    expect(job.status).toBe('new');
    expect(job.firstSeenAt).toBe('2026-10-19T12:00:00.000Z');
    expect(job.lastSeenAt).toBe('2026-10-19T12:00:00.000Z');
  });

  it('deduplicates on postingId and preserves status, notes, and firstSeenAt', () => {
    const first = store.upsertJob(raw('4001001', { title: 'Old title' }));
    store.setJobStatus(first.job.id, 'applied', 'referred by Dana');
    const second = store.upsertJob(raw('4001001', { title: 'New title', workplaceType: 'on_site' }));
    expect(second.created).toBe(false);
    expect(second.job.id).toBe(first.job.id);
    expect(second.job.title).toBe('New title');
    expect(second.job.workplaceType).toBe('on_site');
    expect(second.job.status).toBe('applied');
    expect(second.job.notes).toBe('referred by Dana');
    expect(second.job.firstSeenAt).toBe('2026-10-19T12:00:00.000Z');
    expect(store.listJobs()).toHaveLength(1);
  });

  it('rejects a blank posting id', () => {
    expect(() => store.upsertJob(raw('   '))).toThrow(/postingId is required/i);
  });

  it('lists newest first and filters by status and company', () => {
    store.upsertJob(raw('1', { postedAt: '2026-10-01T00:00:00.000Z', company: 'Acme' }));
    store.upsertJob(raw('2', { postedAt: '2026-10-18T00:00:00.000Z', company: 'Globex' }));
    store.upsertJob(raw('3', { postedAt: null, company: 'Acme' }));
    const applied = store.listJobs().find((job) => job.company === 'Globex');
    if (applied) store.setJobStatus(applied.id, 'applied');

    expect(store.listJobs().map((job) => job.postingId)).toEqual(['2', '1', '3']);
    expect(store.listJobs({ status: 'applied' }).map((job) => job.postingId)).toEqual(['2']);
    expect(store.listJobs({ company: 'Acme' }).map((job) => job.postingId)).toEqual(['1', '3']);
    expect(store.listJobs({ limit: 1 }).map((job) => job.postingId)).toEqual(['2']);
  });

  it('reports an unknown job id and an unknown status target', () => {
    expect(() => store.getJob('job_nope')).toThrow(/No job/);
    expect(() => store.setJobStatus('job_nope', 'applied')).toThrow(/No job/);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/store/jobs.test.ts`
Expected: FAIL — `store.upsertJob is not a function`.

- [ ] **Step 3: Implement the store methods**

1. Extend the type import in `src/store/repository.ts` with `Job`, `JobStatus`, `RawJob`.
2. Add the filter interface next to the other input interfaces:

```ts
export interface ListJobsFilter {
  status?: JobStatus | JobStatus[];
  company?: string;
  limit?: number;
}
```

3. Add these methods to the `Store` class (place them after `setPersonNote`):

```ts
  upsertJob(input: RawJob): { job: Job; created: boolean } {
    const postingId = String(input.postingId ?? '').trim();
    if (!postingId) {
      throw new AppError('INVALID_INPUT', 'postingId is required', 'Job results must include a LinkedIn posting id.');
    }
    const at = this.clock().toISOString();
    const existing = this.raw().jobs.find((job) => job.postingId === postingId);
    if (existing) {
      // Refresh the posting facts; the user's own status, note, and first sighting survive.
      existing.title = input.title || existing.title;
      existing.company = input.company || existing.company;
      existing.location = input.location || existing.location;
      existing.workplaceType = input.workplaceType;
      existing.url = input.url || existing.url;
      existing.postedText = input.postedText || existing.postedText;
      existing.postedAt = input.postedAt ?? existing.postedAt;
      existing.lastSeenAt = at;
      this.persist();
      return { job: existing, created: false };
    }
    const job: Job = {
      id: `job_${randomUUID()}`,
      postingId,
      title: input.title,
      company: input.company,
      location: input.location,
      workplaceType: input.workplaceType,
      url: input.url,
      postedText: input.postedText,
      postedAt: input.postedAt,
      status: 'new',
      firstSeenAt: at,
      lastSeenAt: at,
    };
    this.raw().jobs.push(job);
    this.persist();
    return { job, created: true };
  }

  getJob(id: string): Job {
    const found = this.raw().jobs.find((job) => job.id === id);
    if (!found) {
      throw new AppError('NOT_FOUND', `No job with id ${id}`, 'Call list_jobs for valid ids.');
    }
    return found;
  }

  listJobs(filter: ListJobsFilter = {}): Job[] {
    const statuses = filter.status === undefined
      ? undefined
      : Array.isArray(filter.status) ? filter.status : [filter.status];
    const rows = this.raw().jobs
      .filter((job) => filter.company === undefined || job.company === filter.company)
      .filter((job) => statuses === undefined || statuses.includes(job.status))
      .sort((a, b) => {
        if (a.postedAt && b.postedAt) {
          if (a.postedAt !== b.postedAt) return a.postedAt < b.postedAt ? 1 : -1;
        } else if (a.postedAt) {
          return -1;
        } else if (b.postedAt) {
          return 1;
        }
        if (a.lastSeenAt === b.lastSeenAt) return 0;
        return a.lastSeenAt < b.lastSeenAt ? 1 : -1;
      });
    return filter.limit === undefined ? rows : rows.slice(0, filter.limit);
  }

  setJobStatus(id: string, status: JobStatus, note?: string): Job {
    const job = this.getJob(id);
    job.status = status;
    if (note !== undefined) job.notes = note;
    this.persist();
    return job;
  }
```

- [ ] **Step 4: Run the tests to verify they pass**

Run: `npx vitest run tests/store/jobs.test.ts && npm run typecheck`
Expected: PASS (5 tests), typecheck clean.

- [ ] **Step 5: Commit**

```bash
git add src/store/repository.ts tests/store/jobs.test.ts
git commit -m "feat: store job records with status and deduplication"
```

---

### Task 5: The jobs search URL and adapter read

**Files:**
- Modify: `src/browser/linkedin.ts`
- Modify: `src/browser/adapter.ts`
- Modify: `src/deps.ts`
- Test: `tests/browser/adapter-jobs.test.ts`

**Interfaces:**
- Consumes: `parseJobsHtml`, `looksLikeNoResultsPage` from Task 2; `selectRecentJobs` from Task 3; the existing `navigate`, `withArtifacts`, and session gate.
- Produces: `LINKEDIN.jobsSearch(keywords, location): string`; `interface SearchJobsInput { keywords: string; location: string; limit?: number }`, `interface JobSearchResult { jobs: RawJob[]; hiddenRemote: number }`, `Browser.searchJobs(input: SearchJobsInput): Promise<JobSearchResult>`; `PlaywrightBrowser` constructor third parameter `now: () => Date`.

- [ ] **Step 1: Add the URL builder**

In `src/browser/linkedin.ts`, add to the `LINKEDIN` object after `searchPeople`:

```ts
  jobsSearch: (keywords: string, location: string) =>
    `https://www.linkedin.com/jobs/search/?keywords=${encodeURIComponent(keywords)}` +
    `&location=${encodeURIComponent(location)}&f_WT=1%2C3&sortBy=DD`,
```

- [ ] **Step 2: Write the failing tests**

`tests/browser/adapter-jobs.test.ts`:

```ts
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { PlaywrightBrowser } from '../../src/browser/adapter.js';
import type { SessionHandle } from '../../src/browser/session.js';

const jobsHtml = fs.readFileSync(path.join('tests', 'fixtures', 'jobs.html'), 'utf8');
const now = (): Date => new Date('2026-10-19T12:00:00.000Z');

function fakeSession(html: string) {
  const navigations: string[] = [];
  const page = {
    goto: async (url: string) => { navigations.push(url); return null; },
    content: async () => html,
    url: () => 'https://www.linkedin.com/jobs/search/',
    waitForTimeout: async () => undefined,
    screenshot: async () => undefined,
  };
  const handle: SessionHandle = {
    context: { cookies: async () => [{ name: 'li_at', value: 'x'.repeat(120) }] } as never,
    page: page as never,
    close: async () => undefined,
  };
  return { handle, navigations };
}

describe('searchJobs', () => {
  it('requests hybrid and on-site sorted by date, and hides remote postings', async () => {
    const { handle, navigations } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const result = await browser.searchJobs({ keywords: 'product manager', location: 'Denver, CO' });

    const requested = navigations.at(-1) ?? '';
    expect(requested).toContain('keywords=product%20manager');
    expect(requested).toContain('location=Denver%2C%20CO');
    expect(requested).toContain('f_WT=1%2C3');
    expect(requested).toContain('sortBy=DD');

    expect(result.hiddenRemote).toBe(1);
    expect(result.jobs.map((job) => job.postingId)).toEqual(['4001001', '4001002', '4001004', '4001005']);
    expect(result.jobs.every((job) => job.workplaceType !== 'remote')).toBe(true);
  });

  it('applies the limit after ordering', async () => {
    const { handle } = fakeSession(jobsHtml);
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    const result = await browser.searchJobs({ keywords: 'pm', location: 'Denver', limit: 2 });
    expect(result.jobs.map((job) => job.postingId)).toEqual(['4001001', '4001002']);
  });

  it('returns an empty result for a genuine no-results page', async () => {
    const { handle } = fakeSession('<html><body><p>No matching jobs found. Try a new search.</p></body></html>');
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Denver' })).resolves.toEqual({ jobs: [], hiddenRemote: 0 });
  });

  it('raises SELECTOR_FAILED for a page it cannot recognise', async () => {
    const { handle } = fakeSession('<html><body><p>Something else entirely</p></body></html>');
    const browser = new PlaywrightBrowser(handle, '/tmp', now);
    await expect(browser.searchJobs({ keywords: 'pm', location: 'Denver' })).rejects.toMatchObject({ code: 'SELECTOR_FAILED' });
  });
});
```

- [ ] **Step 3: Run the tests to verify they fail**

Run: `npx vitest run tests/browser/adapter-jobs.test.ts`
Expected: FAIL — `browser.searchJobs is not a function`.

- [ ] **Step 4: Implement the adapter read**

In `src/browser/adapter.ts`:

1. Extend the existing type import with `RawJob`, and add the parser and domain imports:

```ts
import type { Degree, InviteOutcome, MessageOutcome, RawJob, RawPerson, RawProfile, Relationship, SessionInfo } from '../types.js';
```

```ts
import { parseJobsHtml, parseProfileHtml, parseSearchHtml, looksLikeNoResultsPage } from './parsers.js';
import { selectRecentJobs } from '../domain/jobs.js';
```

2. Add the input and result interfaces next to `SearchInput`:

```ts
export interface SearchJobsInput {
  keywords: string;
  location: string;
  limit?: number;
}

export interface JobSearchResult {
  jobs: RawJob[];
  hiddenRemote: number;
}
```

3. Add the method to the `Browser` interface, after `checkRelationship`:

```ts
  searchJobs(input: SearchJobsInput): Promise<JobSearchResult>;
```

4. Give the class an injected clock:

```ts
  constructor(
    private readonly session: SessionHandle,
    private readonly artifactsDir: string,
    private readonly now: () => Date = () => new Date(),
  ) {}
```

5. Add the method to the class, after `checkRelationship`:

```ts
  async searchJobs(input: SearchJobsInput): Promise<JobSearchResult> {
    return withArtifacts(this.session.page, this.artifactsDir, 'jobs', async () => {
      const html = await this.navigate(LINKEDIN.jobsSearch(input.keywords, input.location), 'jobs-navigate');
      const parsed = parseJobsHtml(html, this.now());
      // A page with no cards is either genuinely empty or no longer matches our
      // selectors. Only an explicit no-results marker may mean "no jobs".
      if (parsed.length === 0 && !looksLikeNoResultsPage(html)) {
        throw new Error('the jobs page contained no recognizable postings');
      }
      return selectRecentJobs(parsed, input.limit === undefined ? {} : { limit: input.limit });
    });
  }
```

6. In `src/deps.ts`, pass the shared clock to the browser:

```ts
    browser: new PlaywrightBrowser(session, config.artifactsDir, now),
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run tests/browser/adapter-jobs.test.ts && npx vitest run && npm run typecheck`
Expected: PASS — 4 new tests, the whole suite green, typecheck clean. The existing adapter tests keep passing because the third constructor parameter is optional.

- [ ] **Step 6: Commit**

```bash
git add src/browser/linkedin.ts src/browser/adapter.ts src/deps.ts tests/browser/adapter-jobs.test.ts
git commit -m "feat: search LinkedIn job postings through the browser adapter"
```

---

### Task 6: The job tools

**Files:**
- Create: `src/tools/jobs.ts`
- Modify: `src/index.ts`
- Test: `tests/tools/jobs.test.ts`

**Interfaces:**
- Consumes: `Deps`, `Store.upsertJob`/`listJobs`/`setJobStatus` from Task 4, `Browser.searchJobs` from Task 5, `registerTool`.
- Produces: `searchJobs`, `listJobs`, `setJobStatus`, `registerJobTools(server, deps)`.

- [ ] **Step 1: Write the failing tests**

`tests/tools/jobs.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import type { RawJob } from '../../src/types.js';
import { listJobs, searchJobs, setJobStatus } from '../../src/tools/jobs.js';

let dir: string;
let deps: Deps;
let searchJobsStub: ReturnType<typeof vi.fn>;

const raw = (postingId: string): RawJob => ({
  postingId, title: `Job ${postingId}`, company: 'Acme', location: 'Denver, CO',
  workplaceType: 'hybrid', url: `https://www.linkedin.com/jobs/view/${postingId}/`,
  postedText: '2 days ago', postedAt: '2026-10-17T12:00:00.000Z',
});

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  searchJobsStub = vi.fn(async () => ({ jobs: [raw('1'), raw('2')], hiddenRemote: 3 }));
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => new Date('2026-10-19T12:00:00Z') });
  deps = {
    store,
    browser: { searchJobs: searchJobsStub } as never,
    config: { dataDir: dir } as never,
    now: () => new Date('2026-10-19T12:00:00Z'),
    sleep: async () => undefined,
    random: () => 0.5,
  };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('search_jobs', () => {
  it('persists what it finds and reports discovered and hiddenRemote', async () => {
    const first = await searchJobs(deps, { keywords: 'product manager', location: 'Denver, CO' });
    expect(first.discovered).toBe(2);
    expect(first.hiddenRemote).toBe(3);
    expect(first.jobs).toHaveLength(2);

    const second = await searchJobs(deps, { keywords: 'product manager', location: 'Denver, CO' });
    expect(second.discovered).toBe(0);
    expect(deps.store.listJobs()).toHaveLength(2);
  });

  it('rejects a blank keyword or location before touching the browser', async () => {
    await expect(searchJobs(deps, { keywords: '  ', location: 'Denver' })).rejects.toThrow(/keywords/i);
    await expect(searchJobs(deps, { keywords: 'pm', location: ' ' })).rejects.toThrow(/location/i);
    expect(searchJobsStub).not.toHaveBeenCalled();
  });
});

describe('list_jobs and set_job_status', () => {
  it('lists stored records and updates status and note', async () => {
    await searchJobs(deps, { keywords: 'pm', location: 'Denver' });
    const [first] = deps.store.listJobs();
    const updated = await setJobStatus(deps, { jobId: first?.id ?? '', status: 'applied', note: 'referred' });
    expect(updated.status).toBe('applied');
    expect(updated.notes).toBe('referred');
    expect(await listJobs(deps, { status: 'applied' })).toHaveLength(1);
  });

  it('reports an unknown job id', async () => {
    await expect(setJobStatus(deps, { jobId: 'job_nope', status: 'applied' })).rejects.toThrow(/No job/);
  });
});
```

- [ ] **Step 2: Run the tests to verify they fail**

Run: `npx vitest run tests/tools/jobs.test.ts`
Expected: FAIL — cannot resolve `../../src/tools/jobs.js`.

- [ ] **Step 3: Implement the tools**

`src/tools/jobs.ts`:

```ts
import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';

export async function searchJobs(deps: Deps, input: { keywords: string; location: string; limit?: number }) {
  const keywords = input.keywords.trim();
  const location = input.location.trim();
  if (!keywords) {
    throw new AppError('INVALID_INPUT', 'keywords are required', 'Pass the role you are looking for, for example "product manager".');
  }
  if (!location) {
    throw new AppError('INVALID_INPUT', 'location is required', 'Pass a city or region; fully-remote postings are hidden, so a real place is needed.');
  }
  const found = await deps.browser.searchJobs({
    keywords,
    location,
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
  let discovered = 0;
  const jobs = found.jobs.map((job) => {
    const { job: stored, created } = deps.store.upsertJob(job);
    if (created) discovered += 1;
    return stored;
  });
  return { jobs, discovered, hiddenRemote: found.hiddenRemote };
}

export async function listJobs(deps: Deps, input: { status?: 'new' | 'applied' | 'skipped'; company?: string; limit?: number }) {
  return deps.store.listJobs({
    ...(input.status ? { status: input.status } : {}),
    ...(input.company ? { company: input.company } : {}),
    ...(input.limit !== undefined ? { limit: input.limit } : {}),
  });
}

export async function setJobStatus(deps: Deps, input: { jobId: string; status: 'new' | 'applied' | 'skipped'; note?: string }) {
  return deps.store.setJobStatus(input.jobId, input.status, input.note);
}

export function registerJobTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'search_jobs', 'Search LinkedIn job postings by role and location. Results are ordered most recent first and fully-remote postings are hidden. Read-only on LinkedIn.', z.object({
    keywords: z.string(), location: z.string(), limit: z.number().int().min(1).max(100).optional(),
  }), searchJobs);
  registerTool(server, deps, 'list_jobs', 'List stored job records, newest first.', z.object({
    status: z.enum(['new', 'applied', 'skipped']).optional(),
    company: z.string().optional(),
    limit: z.number().int().min(1).max(100).optional(),
  }), listJobs);
  registerTool(server, deps, 'set_job_status', "Set a stored job record's status and optional note. jobId is the internal job_... id from search_jobs or list_jobs, not LinkedIn's posting id.", z.object({
    jobId: z.string(), status: z.enum(['new', 'applied', 'skipped']), note: z.string().optional(),
  }), setJobStatus);
}
```

- [ ] **Step 4: Wire the tools into the server**

In `src/index.ts`, add the import and the registration:

```ts
import { registerJobTools } from './tools/jobs.js';
```

and, after `registerStatsTools(server, deps);`:

```ts
  registerJobTools(server, deps);
```

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npx vitest run tests/tools/jobs.test.ts && npx vitest run && npm run typecheck`
Expected: PASS — 4 new tests, the whole suite green, typecheck clean. `src/index.ts` now registers 24 tools.

- [ ] **Step 6: Commit**

```bash
git add src/tools/jobs.ts src/index.ts tests/tools/jobs.test.ts
git commit -m "feat: add job search, listing, and status tools"
```

---

### Task 7: Documentation

**Files:**
- Modify: `README.md`

**Interfaces:**
- Consumes: the tool names from Task 6.

- [ ] **Step 1: Add the tools and the behaviour note**

In `README.md`, extend the tool list with:

```markdown
- `search_jobs` — search LinkedIn job postings by role and location. Sorted most recent
  first; fully-remote postings are hidden and hybrid and on-site are kept. Read-only
  on LinkedIn, and records what it finds.
- `list_jobs` — list stored job records, newest first, optionally filtered by status or company.
- `set_job_status` — mark a stored job `new`, `applied`, or `skipped`, with an optional note.
```

Then add a short paragraph:

```markdown
### Job search

`search_jobs` looks for postings matching a role in a place you name, and hides
postings that are fully remote — hybrid and on-site are both welcome. Results come
back ordered by how recently they were posted, and each one is stored so you can
track it with `set_job_status` later. Searching is read-only: it never applies to
anything.
```

- [ ] **Step 2: Add the manual check**

In the README's manual end-to-end checklist, add as a new step:

```markdown
13. `search_jobs` for a real role and city → recent postings, none of them fully
    remote. Run it again → `discovered` is 0 and no duplicates appear in `list_jobs`.
```

- [ ] **Step 3: Verify nothing broke**

Run: `npx vitest run && npm run typecheck`
Expected: PASS, typecheck clean. No test reads the README, so this is a sanity run.

- [ ] **Step 4: Commit**

```bash
git add README.md
git commit -m "docs: document job search, listing, and status tools"
```

---

## Plan Complete

Every task is independently testable and committed on its own. Execution order:
Tasks 1 → 7. After Task 7 the server exposes 24 tools, the suite passes offline, and
the user can search for recent hybrid and on-site roles, track them, and see that
fully-remote postings never appear.

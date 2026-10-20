# LinkedIn Job Search — Design

## Context

`linkedin-mcp` currently supports researching people at a company and running
gated outreach to them. The user also needs to find the job postings themselves:
recent roles matching their function, in a real place, excluding postings that
are fully remote, with hybrid and on-site welcome. This design adds that as a
new read-and-record subsystem alongside the existing people flow.

It builds on the finished core and browser layers: one atomic `state.json`,
Playwright UI automation behind a thin adapter with pure HTML parsers, a pure
domain layer, and MCP tools registered from `src/index.ts`.

## Goals

- Search LinkedIn's job postings by role keywords and location.
- Exclude fully-remote postings; keep on-site and hybrid.
- Order results by most recent first.
- Persist each posting as a job record, deduplicated across searches.
- Let the user set a status and a note on a record by hand.

## Non-goals

- Applying to jobs, or any LinkedIn write. Searching is read-only.
- Fetching a posting's full description from its detail page. v1 records what the
  result card shows.
- Creating a campaign from a job record. The two are unrelated in v1.
- Background polling, alerts, or saved searches that re-run themselves.
- Any possibility of seeing fully-remote postings. The requirement is to hide
  them; v1 offers no switch to include them.

## Glossary

- **workplace type** — how a posting is worked: `on_site`, `remote`, `hybrid`, or
  `unknown` when the card does not say.
- **posting id** — LinkedIn's own identifier for a posting, used only to
  deduplicate.
- **job record** — the stored form of a posting, with an internal id, timestamps,
  a status, and a note.

## Data model

New types in `src/types.ts`:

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
  postedText: string;          // as shown, e.g. "Reposted 2 weeks ago"
  postedAt: string | null;     // ISO estimate, or null when unparseable
}

export interface Job extends RawJob {
  id: string;                  // `job_<uuid>`
  status: JobStatus;
  firstSeenAt: string;
  lastSeenAt: string;
  notes?: string;
}
```

`StateDoc` gains `jobs: Job[]`, and `defaultState()` includes `jobs: []`.

**Migration.** `StateFile.doc()` already backfills every array key from
`defaultState()`; it gains `jobs: parsed.jobs ?? []`. An existing `state.json`
written before this feature therefore loads with no jobs and no user action.

## Browser layer

`LINKEDIN.jobsSearch(keywords, location)` builds:

```
https://www.linkedin.com/jobs/search/?keywords=<enc>&location=<enc>&f_WT=1%2C3&sortBy=DD
```

`f_WT` is LinkedIn's workplace-type facet — 1 is on-site, 3 is hybrid — so
remote postings (2) are excluded server-side. `sortBy=DD` is date-descending.
URL-encode both inputs.

`parseJobsHtml(html, now)` in `src/browser/parsers.ts` is pure and returns
`RawJob[]`. It walks the embedded posting data for `postingId`, title, company,
location, workplace type, and the "N days ago" text, falling back to card
markup where the embedded data is absent. A workplace type that cannot be
determined is `unknown`, never guessed. Postings without a `postingId` are
skipped. Within one page, duplicate posting ids collapse to the first.

An exported `parseJobAge(text, now)` turns the card's relative age into an ISO
estimate, handling `now`, minutes, hours, days, weeks, and months, with an
optional "reposted" prefix; anything unrecognised returns `null`.

The adapter's `PlaywrightBrowser` gains an injected clock —
`constructor(session, artifactsDir, now: () => Date = () => new Date())` — so
relative ages become absolute without calling `Date.now()` inside the module.
`buildDeps` passes the same closure it already gives the store and `Deps.now`.

`searchJobs(input)` on the `Browser` interface:

```
searchJobs(input: { keywords: string; location: string; limit?: number }):
  Promise<{ jobs: RawJob[]; hiddenRemote: number }>
```

It navigates once through the existing `navigate` helper — so the session is
verified before the page is touched and a failure captures artifacts — parses
with the injected clock, then returns `selectRecentJobs(parsed, { limit })`
(`src/domain/jobs.ts`), along with how many postings the remote filter removed.
`hiddenRemote` is reported so the caller can see the filter actually ran.

**Silent-empty guard.** A search page that yields no cards is ambiguous: either
there genuinely are no matches, or the selectors no longer match. `parseJobsHtml`
returns `[]` only when the page carries an explicit no-results marker; if it
yields no cards and shows no such marker, the adapter throws
`SELECTOR_FAILED` carrying the artifact path. This mirrors the existing rule that
a login wall must never be mistaken for "no results".

## Domain: selection

`src/domain/jobs.ts` holds the pure selection rules, so the guarantee is testable
without a browser:

```ts
selectRecentJobs(jobs: RawJob[], opts?: { limit?: number }):
  { jobs: RawJob[]; hiddenRemote: number }
```

- Drop every posting whose `workplaceType` is `remote`. Keep `on_site`,
  `hybrid`, and `unknown` — an unknown type is not evidence of remoteness.
- Sort by `postedAt` descending, most recent first. Postings with no `postedAt`
  sort after those with one, preserving their relative order (a stable sort).
- Apply `limit` last.

The domain layer never calls `Date.now()`; the clock arrives as already-computed
`postedAt` values.

## Store

New methods on `Store` in `src/store/repository.ts`:

- `upsertJob(input: RawJob): { job: Job; created: boolean }` — deduplicates on
  `postingId`. A repeat refreshes the posting facts, `postedText`, `postedAt`,
  and `lastSeenAt`; it preserves `firstSeenAt`, `status`, and `notes`. A new
  record gets `id: job_<uuid>`, `status: 'new'`, and both timestamps from the
  clock. A blank `postingId` is `INVALID_INPUT`.
- `getJob(id: string): Job` — `NOT_FOUND` with a remedy naming `list_jobs`.
- `listJobs(filter?: { status?: JobStatus | JobStatus[]; company?: string; limit?: number }): Job[]`
  — sorted by `postedAt` descending with nulls last, then `lastSeenAt`
  descending; `limit` applied last. Mirrors `listTargets`.
- `setJobStatus(id: string, status: JobStatus, note?: string): Job` — sets the
  status, and the note only when one is given; persists.

## Tool surface

Three tools in `src/tools/jobs.ts`, registered by `registerJobTools` and wired
into `src/index.ts` (bringing the surface to 24):

**`search_jobs`** — `{ keywords: string, location: string, limit?: number }`.
Requires both keywords and location; a blank one is `INVALID_INPUT` with a remedy.
Calls the adapter, upserts every returned posting, and replies:

```json
{ "jobs": [ /* stored records, newest first */ ], "discovered": 3, "hiddenRemote": 4 }
```

`discovered` counts records that did not exist in the store before this call.
This tool reads LinkedIn but only ever writes to `state.json`; it takes no
approval and is not paced, because it changes nothing on LinkedIn — matching
`search_people`.

**`list_jobs`** — `{ status?: 'new' | 'applied' | 'skipped', company?: string, limit?: number }`.
Store-only; no browser, no session needed. Returns records newest first.

**`set_job_status`** — `{ jobId: string, status: 'new' | 'applied' | 'skipped', note?: string }`.
Store-only. `jobId` is the record's internal `job_...` id, not LinkedIn's posting
id; the tool description says so. An unknown id is `NOT_FOUND`.

## Error handling

- Blank `keywords` or `location` → `INVALID_INPUT` with a remedy.
- Dead session → `SESSION_EXPIRED` from the existing session gate, before any
  page is parsed. Nothing is written to the store.
- A results page whose cards cannot be recognised → `SELECTOR_FAILED` with the
  artifact path, so a layout change is not misread as "no jobs".
- A genuine no-results page → `{ jobs: [], discovered: 0, hiddenRemote: 0 }`.
- A remote posting that slips through the facet → dropped locally and counted in
  `hiddenRemote`.

## Testing

All tests stay offline and browser-free, following the existing patterns.

- **Parser (fixtures).** `tests/fixtures/jobs.html` carrying an on-site, a
  hybrid, a remote, and an unknown-workplace posting, with ages of hours, days,
  and weeks, plus one unparseable age and one duplicated posting id.
  `parseJobsHtml` extracts the fields, collapses the duplicate, and leaves the
  unparseable age `null`. `parseJobAge` is unit-tested across its recognised
  forms and its unknown form. A no-results fixture parses to `[]`.
- **Domain.** `selectRecentJobs` excludes remote, keeps on-site, hybrid, and
  unknown, sorts by recency with nulls last, and applies `limit`. Property-style
  checks on a hand-built list.
- **Store.** Upsert creates then deduplicates, preserving status, notes, and
  `firstSeenAt` while advancing `lastSeenAt`; `setJobStatus` sets and preserves;
  `listJobs` filters by status and company and sorts newest first; an unknown id
  is `NOT_FOUND`. A `state.json` written without a `jobs` key still loads.
- **Adapter.** With a fake session: the navigated URL contains the encoded
  keywords and location, `f_WT=1%2C3`, and `sortBy=DD`; the result is newest
  first and free of remote postings; `hiddenRemote` reports the dropped count; an
  unrecognised page throws `SELECTOR_FAILED`; a no-results page returns empty.
- **Tools.** `search_jobs` persists and reports `discovered` correctly across a
  repeat call; blank input is rejected before any navigation; `list_jobs`
  filters; `set_job_status` sets and rejects an unknown id.

## Documentation

The README's tool list gains the three tools, and a short note records the
behaviour the user asked for: searches sort by most recent and fully-remote
postings are hidden. The manual checklist gains one step: run `search_jobs` once
and confirm the returned postings are recent and none are fully remote.

## Open questions

None. The one ambiguity in the original request — whether "fully remote jobs
hidden" meant hiding remote postings or hiding on-site ones — was resolved before
design: fully-remote postings are hidden, and hybrid and on-site are kept.

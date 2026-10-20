# Cockpit Dashboard and Media Capture — Design Spec

Date: 2026-10-20
Status: design approved in conversation, awaiting written-spec review

## Purpose

The server already records everything worth knowing about a job hunt — 11
campaigns, 48 people, 52 targets with score breakdowns, 19 job postings, 36
interactions, 10 approvals — but the only way to see any of it is to ask the
AI client for JSON. Reading JSON is not how you decide what to do next, and
nothing in the store is visual: no faces, no company logos.

This spec adds two things:

1. A local, **read-only cockpit dashboard** that turns the store into a
   "what do I do today" screen backed by graphs.
2. **Media capture** in the MCP so that people and companies have pictures
   for the dashboard to show.

### Motivating evidence from the live store

| Fact | Value |
|---|---|
| People discovered | 48 |
| Invites sent | 0 (`invite_prepared` 2, `invite_sent` 0) |
| Messages sent | 4 (`message_prepared` 8) |
| Targets | 52 `new`, 2 `messaged`, 1 `unknown` |
| Jobs | 19, all `new` (0 applied, 0 skipped) |
| Variants | 0 |
| Approvals | 10, all past their 15-minute TTL |

Two things this makes concrete. First, the largest pile of undone work today
is *jobs*, not people: 19 postings found and none applied to. Second, there is
drafting work already done and quietly dead — 8 message drafts produced only 4
sends, and 2 prepared invites were never sent at all. A cockpit must surface
both, because neither is visible in any current output.

## Intended outcome and success criteria

- Opening the dashboard answers "what should I do today" within one screen,
  without reading JSON and without asking the AI client anything.
- People appear as faces and companies as logos, not as name strings.
- The dashboard runs beside a live MCP server with no conflict and no risk of
  interfering with LinkedIn automation.
- Success is judging the tool by whether it changes what you do next, not by
  how much data it displays.

## Scope

### In scope

- A `npm run dashboard` command starting a localhost HTTP server that serves a
  UI and a read-only JSON API over `state.json`.
- A `Today` view (the action ladder) and a `Performance` view (charts), plus
  Campaigns and Jobs tables and a campaign detail view.
- A shared analytics module so the dashboard and the `get_outreach_stats` tool
  compute accept/reply rates from one implementation.
- Media capture in the MCP: opportunistic capture during page loads that
  already happen, plus an explicit, paced, resumable `capture_media` tool.
- A `media` collection in the store and a private media directory on disk.

### Out of scope

- **Any write or action from the UI.** The dashboard is pure display: no
  buttons that mark statuses, send invites, or call MCP tools. All actions
  stay in the AI client, where the approval model already lives. (Decided in
  conversation; the alternative — an HTTP transport on the MCP so the UI could
  call tools — was rejected as too much scope for a display tool, and it would
  put sends behind a UI click rather than an explicit approval.)
- Writing to `state.json` from the dashboard process, at all.
- Launching Playwright or any browser from the dashboard.
- Notification, email, or any background/daemon behavior.
- Hosting, sharing, or multi-user access. Localhost only, single user.
- Profile banners and cover images. Square avatars and logos only.

## Part 1 — Dashboard architecture

### Separate process, shared store file

The dashboard is a second, independent process. It reads `state.json` and the
media directory, and nothing else.

```
MCP process (stdio, owns Chromium)          Dashboard process (read-only)
  src/index.ts                                src/dashboard/main.ts
  buildDeps() -> PlaywrightBrowser            loadConfig() -> paths
  store.persist() -> state.json  ──────read────>  StateFile (no writes)
  media writes -> <dataDir>/media/  ───read────>  served as image bytes
```

Safety of concurrent access is already established by the store:
`StateFile.persist` writes to `state.json.tmp` and `rename`s it, so a reader
always sees a complete file (either the old one or the new one, never a
partial). The dashboard re-reads when the file's mtime changes and serves the
last good parse. `StateFile` itself caches in memory and refuses to write
invalid state, so the dashboard uses it for reads only and never calls
`persist()`.

Because the dashboard never launches Chromium, it cannot collide with the
MCP's single Chromium profile directory. Both can run at once.

### Runtime and bind

- `npm run dashboard` → `tsx src/dashboard/main.ts`.
- Binds `127.0.0.1` only. Port from `LINKEDIN_MCP_DASHBOARD_PORT`, default
  `8787`. If the port is taken, fail with a clear `AppError`-style message
  rather than trying another port silently.
- Data directory from the existing `loadConfig()`, so `LINKEDIN_MCP_DATA_DIR`
  works unchanged.
- On start: print the URL to stdout, and open a browser unless `--no-open`.
  (Note: stdout must stay clean in the MCP process — the dashboard is its own
  process, so printing a URL is safe here, unlike in `src/index.ts`.)

### Guardrail: per-run token

Any web page you visit can attempt a request to `localhost:8787`. The server
generates a random token per run, prints it in the URL
(`http://127.0.0.1:8787/?t=<token>`), sets it as a cookie on first load, and
rejects API and media requests without it. Static assets are served without
the token so the first page load works. This costs almost nothing and prevents
an unrelated site from reading the outreach store out of your browser.

### No new dependencies

The repo has four runtime deps and no bundler. The dashboard keeps it that way:
Node's built-in `http`, vanilla TypeScript modules loaded by the browser as
native ES modules, and hand-built SVG for charts.

Rejected alternatives, recorded for the review: **Vite + React + a chart
library** gives real components and charts out of the box but adds a second
toolchain, a bundler, and hundreds of npm packages to a repo with four; and a
**generated static HTML snapshot** is trivial to produce but must be
regenerated to be current, which makes it a report rather than a cockpit.

### File layout

```
src/domain/analytics.ts      derived series, shared with get_outreach_stats
src/dashboard/main.ts        arg parsing, port bind, URL, open browser
src/dashboard/server.ts      request routing, token check, static + API + media
src/dashboard/api.ts         route handlers -> plain JSON (no framework)
src/dashboard/views.ts       builds the /api/summary payload (today's rungs)
src/ui/app.ts                fetches JSON, renders DOM, tab switching
src/ui/charts.ts             DOM-free SVG string builders
web/index.html               static shell
web/styles.css               static styles
```

Two tsconfigs. The existing `tsconfig.json` (Node, `NodeNext`, `types:
["node"]`) compiles `src/**` but must now **exclude `src/ui`**, because UI code
uses DOM types the Node config does not have. A new `tsconfig.ui.json` compiles
`src/ui/**/*.ts` with `module: ES2022`, `lib: ["ES2022", "DOM"]`, `outDir:
dist/ui`, `rootDir: src/ui`, no `types`, and `declaration: false`. Relative
imports keep their explicit `.js` suffixes, exactly as the rest of the repo
already writes them, which is also what a browser needs to resolve native ES
modules.

`web/index.html` and `web/styles.css` are static and served from `web/`
directly — no build step touches them. Compiled UI JavaScript is served from
`dist/ui/`. This asymmetry is deliberate: it avoids a copy step and keeps CSS
editable without a rebuild.

## Part 2 — Shared analytics

`src/domain/analytics.ts` becomes the single source of truth for derived
series. The grouping logic currently inside `getOutreachStats`
(`src/tools/stats.ts:30-73`) moves here as pure functions over
`{ interactions, campaigns, settings, people, targets, jobs, approvals, now }`,
and `getOutreachStats` is rewritten to call them. Two implementations of
"accept rate" that can drift is exactly the bug this avoids.

Functions (each pure, taking an explicit `now`):

- `funnel(state)` — discovered → invited → accepted → messaged → replied with
  counts and step conversion percentages.
- `ratesOverTime(state, { bucket: 'day' | 'week' })` — accept and reply rates
  per bucket.
- `groupRates(state, groupBy)` — the existing `variant | company | day`
  grouping, extracted unchanged in behavior.
- `scoreDistribution(state)` — histogram of target totals, plus a stacked split
  by `scoreBreakdown` parts (`functionRelevance`, `persona`, `degreeBonus`,
  `mutualBonus`, `unknownTitlePenalty`).
- `pacingStatus(state)` — invites and messages sent today and this week against
  `invitesPerDay`, `invitesPerWeek`, `messagesPerDay`, reusing
  `evaluatePacing` from `src/domain/pacing.ts` so the cap logic is not
  duplicated.
- `todayRungs(state)` — the action ladder defined below.
- `campaignRollup(state)` — per campaign: targets discovered, contacted,
  accepted, replied.

All of these are table-driven-testable with hand-built state objects.

## Part 3 — Today view (the action ladder)

One scrolling page, no pagination, no routing. Each rung renders cards; a
person card carries a photo, name, headline, company, score chip, and an
age-based "why it's here" line. Empty rungs render an explicit empty state
rather than disappearing, so the ladder's shape stays stable day to day.

A top strip shows sent, accepted, replied, accept rate, and pending approvals.
"Pending approvals" means unused (`usedAt` absent) *and* unexpired
(`expiresAt` later than now) — an expired-but-unused approval is dead work and
belongs in rung 3, not in the live count.

### Rung 1 — Accepted, not yet messaged

A target whose `status` is `connected` (set by `check_accepted_connections`
when it detects the relationship, `src/tools/discovery.ts:105-108`) with no
`message_sent` interaction for that person. Age from the `accept_detected`
interaction. Highest priority: this is the moment the whole flow exists for.

### Rung 2 — Replied, awaiting you

A person with a `reply_logged` interaction and no `message_sent` after it. Age
from the reply.

### Rung 3 — Drafted, never sent

People whose most recent invite/message-related interaction for a person is a
`message_prepared` or `invite_prepared` rather than an `invite_sent` /
`message_sent`. Deriving from interactions rather than from the `approvals`
array is deliberate: an approval can be consumed (`usedAt` set) yet have
produced no `*_sent` event, and the interaction is what actually records that
the send did not happen. The matching approval, when one exists, supplies its
expiry for the card.

Approvals expire after `APPROVAL_TTL_MS` (15 minutes, `src/config.ts:15`), so
by the time you look this work is almost always dead — today, 8 drafts
produced 4 sends and 2 prepared invites produced 0. The card states the draft
exists and that a fresh approval is needed, so the thinking is not redone.
This rung is the reason the `approvals` collection is worth showing at all.

### Rung 4 — New jobs, unapplied

Jobs with `status === 'new'`, newest `postedAt` first, with company logo,
title, location, workplace type, and recency. Today this is 19 cards and the
largest single pile in the store, which is precisely why it belongs on the
first screen.

### Rung 5 — High score, never contacted

Targets with `status === 'new'` at or above a per-campaign score threshold,
ordered by score. The threshold is the campaign's 70th-percentile target
score, but a percentile is meaningless in a campaign with a handful of
targets, so it applies only when the campaign has at least 5 targets; below
that the rung uses a flat default of `score >= 20`. Computed per campaign so a
weak campaign does not vanish. Rendered collapsed by default: it is a pool to
dip into, not a to-do list.

## Part 4 — Performance view

Charts, each tied to data that actually exists:

| Chart | Data |
|---|---|
| Funnel bars with step conversion | `funnel()` — discovered 48 → invited 0 → accepted → messaged 4 → replied |
| Accept/reply rate over time (line) | `ratesOverTime()` by day |
| By variant (bar) | `groupRates('variant')` — **empty today**: needs a real "no variants yet" state, not a broken axis |
| By company (bar) | `groupRates('company')` |
| Target score histogram | `scoreDistribution()` |
| Score composition (stacked bar) | `scoreBreakdown` parts — shows *why* people rank where they do |
| Pacing vs caps (bar + cap line) | `pacingStatus()` against 10 invites/day, 40/week, 25 messages/day |

Plus **Campaigns** (11) and **Jobs** (19) tables — logos, sortable columns,
status filters — and a campaign detail view listing targets ranked by score
with status colors and their score breakdown.

## Part 5 — Media capture

### Store additions

New `media` collection in `StateDoc`, defaulting to `[]`:

```ts
interface MediaRecord {
  id: string;
  kind: 'person' | 'company';
  /** profileSlug for people; the normalized company name for companies. */
  key: string;
  /** Path relative to the data dir, e.g. media/people/<key>.png */
  file: string;
  capturedAt: string;
  source: 'search' | 'profile' | 'company_page' | 'backfill';
}
```

Unique on `(kind, key)`; a later capture replaces the file and refreshes
`capturedAt`. Reads tolerate a missing file and missing `media` array — an old
`state.json` loads unchanged, since `StateFile.doc()` already merges parsed
values over `defaultState()`.

**Why these keys, and what it costs.** The browser layer knows a profile *slug*
and a company *name*; it does not know internal `person.id` or a campaign's
`companyId`, and inventing that plumbing to key files by internal ids would buy
nothing for a single-user tool. Keying companies by normalized name means a
company reached through a campaign and the same company reached through a job
posting resolve to one shared logo. The cost is a real limit: two different
companies with the same normalized name share one logo, and a company renamed
between captures gets a second logo. Both are cosmetic failures on a personal
dashboard, and both are accepted deliberately rather than discovered later.

Files live at `<dataDir>/media/people/<key>.png` and
`<dataDir>/media/companies/<key>.png`: directories `0700`, files `0600`, the
same treatment as the existing `screenshots/` diagnostics. They sit in the
private data dir, outside the repo, so nothing is committed and nothing needs
gitignoring.

### Opportunistic capture — zero extra page loads

Every hook rides on HTML a call was already fetching:

| Existing call | Captures | Why free |
|---|---|---|
| `browser.searchPeople` (`src/browser/adapter.ts:92`) | each result card's avatar | cards are already parsed on that page |
| `browser.resolveCompanyId` (`src/browser/adapter.ts:72`) | the company logo | it already loads the company page to read the org id, so every new campaign gets a logo at no cost |
| `browser.getProfile` (`src/browser/adapter.ts:120`) | the avatar | profile page already loaded |
| `browser.searchJobs` (`src/browser/adapter.ts:134`) | the job card's logo — **deferred** | the modern job card's image markup is unconfirmed, so this hook is not implemented |

Job cards fall back to the company logo captured in `resolveCompanyId`; a
company that appears only in a job posting is covered by the backfill tool's
company pass, which visits it by name. When neither exists, the UI shows a
placeholder monogram, so the jobs rung is useful regardless.

### Locating the image element

Selectors in this codebase have been fragile and have been fixed repeatedly
(see the DOM-parser commits). Locating a photo is therefore done by attribute,
not by class name: within a parsed card's element scope, prefer the first
`<img>` whose `src` matches LinkedIn's media CDN (`media.licdn.com` /
`licdn.com/dms/`), else the first `<img>` with a non-`about:blank` `src`. If
nothing matches, record no media and move on.

Capture is `elementHandle.screenshot({ path })`, which crops to the element's
rendered box. Avatars render 32–48px and logos 48–56px, so the files are
already small and no image processing is needed — the UI scales them up with
CSS. Largest-necessary-size normalization is explicitly not done: it would add
an image dependency for no visual gain at these dimensions.

### `capture_media` tool

```
capture_media(campaignId?, kinds?: ['person','company'], limit?: number = 10)
  -> { captured, skipped, failed, remaining }
```

Behavior:

- Walks stored people and companies that lack a `media` record. Companies are the
  union of campaign companies and job-posting companies, so a company that only
  ever showed up in a job search still gets a logo. `campaignId` narrows to one
  campaign's people and company.
- Loads one page per missing entity, captures, and paces every load with the
  existing `awaitDelay(settings, sleep, random)` — the same 3–9s spacing in
  `src/domain/pacing.ts:77` that every other multi-page operation uses.
- Bounded by `limit` (default 10). Batching is the caller's job, so one call
  never turns into an unbounded sweep.
- Resumable: it re-reads which entities still lack media on each call, so
  `remaining` shrinks and nothing is recaptured.
- Reports per-entity failures without failing the call. A page that will not
  load counts in `failed`, not as an error.
- Never runs automatically, never loops, never runs in the background.

Scale, honestly: 48 people ≈ 48 page loads ≈ 5 minutes at 3–9s spacing. That
is why it is explicit and batched rather than opportunistic-only.

### Failure is always best-effort

Media capture must never fail the operation that was doing real work. A changed
selector, a missing image, an unwritable directory, or a capture timeout is
swallowed and the parent call proceeds — the same philosophy already documented
in `captureArtifacts` (`src/browser/artifacts.ts:28-40`). Concretely: a
`searchPeople` run that cannot find avatars still returns its people.

## Part 6 — Read API

Read-only, token-gated, JSON:

| Route | Returns |
|---|---|
| `GET /api/summary` | top-strip counts, funnel, and the fully computed `todayRungs` payload |
| `GET /api/jobs` | jobs with status, workplace type, and media keys |
| `GET /api/people` | people with score, status, campaign, and media keys |
| `GET /api/campaigns` | campaigns with `campaignRollup()` |
| `GET /api/campaign/:id` | one campaign plus its targets ranked by score |
| `GET /api/perf?groupBy=` | chart series from `analytics.ts` |
| `GET /media/:kind/:key` | image bytes, or `404` when absent |

`/api/summary` does the derivation server-side so the UI stays dumb: it
fetches JSON and renders it. The UI owns no business logic about statuses,
thresholds, or rates.

## Part 7 — UI implementation

- `src/ui/app.ts` — native ES module, fetches JSON, renders by
  `innerHTML`-from-template-strings, handles the Today/Performance/Campaigns/
  Jobs switching. No framework, no virtual DOM.
- `src/ui/charts.ts` — **DOM-free**, returns SVG markup strings. This is a
  deliberate choice: charts become unit-testable in plain node with no jsdom,
  no canvas, and no chart library. A test asserts on the string.
- `web/index.html`, `web/styles.css` — static shell and styles. Dark and light
  via CSS variables and `prefers-color-scheme`, a single accent color, no
  theming system.
- Deliberately minimal interaction: tab switching, table sorting, and filters.
  No drag, no animation, no state beyond the current view.

## Testing

- `analytics.ts`: table-driven unit tests over hand-built store states —
  funnel math, rate bucketing, empty-variants behavior, percentile threshold,
  score-composition sums, pacing boundaries (exactly-at-cap counts as
  blocked, per `evaluatePacing`).
- `todayRungs`: each rung's derivation, including the negative cases that
  matter — a `connected` target that *was* messaged must not appear in rung 1;
  a reply followed by a send must not appear in rung 2; an expired unused
  approval must still appear in rung 3.
- Media store: key derivation, `(kind, key)` dedupe and overwrite, file paths,
  permissions (`0700`/`0600`), and tolerance of a `state.json` with no `media`
  key.
- Image-locating logic: tested against `tests/fixtures/*.html`. **This needs a
  fixture refresh first** — today's fixtures contain only `img
  src="about:blank"` placeholders and no `media.licdn.com` markup, so the
  locator has nothing to match. Follow the existing fixture workflow
  (`scripts/capture-fixture.ts`, `tests/fixtures/raw/`) as recorded in the
  DOM-parser commits.
- Dashboard: route handlers tested against a temp `LINKEDIN_MCP_DATA_DIR`
  with a fixture `state.json`; token rejection tested; media 404 tested.
- Concurrency: a test that rewrites a temp `state.json` between two requests
  and asserts the dashboard serves the new data without error.
- Manual: `npm run dashboard` against the real store, including with the MCP
  running, and with zero media captured (placeholder path).

## Risks and limits

- **Avatar/logo sourcing rides on fragile DOM.** Mitigated by attribute-based
  location, best-effort failure, and the placeholder fallback. A selector
  change degrades to "no pictures", never to a broken search.
- **Media is personal data from logged-in pages.** It stays in the private
  data dir at `0700`/`0600`, outside the repo, served only to
  `127.0.0.1` behind the per-run token. Nothing publishes or shares it.
- **Every image is a page load against your account.** Backfill is
  human-triggered, paced, and bounded by `limit`; nothing runs on a timer.
- **Two processes, one file.** Safe by atomic rename. The dashboard must never
  write; if a future change wants UI-side writes, that is a new decision, not
  an extension of this one.
- **JS is served unbundled.** Fine at this size (a handful of small modules);
  if the UI grows to need a bundler, that is a deliberate later change.
- **The 15-minute approval TTL makes rung 3 mostly retrospective.** Accepted
  deliberately: the rung's value is "you already thought about this person",
  not "there is a live approval to use".

## Decomposition

Two deliverables, one spec, because the dashboard displays what capture
produces:

1. **Media capture** (store collection, opportunistic hooks, `capture_media`,
   fixture refresh) — lands first and independently.
2. **Dashboard** (analytics extraction, server, API, two views, tables) —
   consumes it.

The implementation plan should phase them in that order so the dashboard can
be built against real captured media rather than placeholders.

## Decisions log

| Decision | Choice | Rejected |
|---|---|---|
| UI role | Cockpit — "what do I do today" | funnel report first, job tracker first, explorer |
| Handoff to the MCP | Pure display, no handoff | copy-ready prompts, UI writes statuses, UI calls MCP tools |
| Action ladder | 5 rungs as specified | — |
| Media capture timing | Opportunistic + explicit paced backfill | opportunistic only, backfill only, no automation |
| Media kinds | Square avatars and logos | banners/cover images |
| Stack | Node `http` + vanilla TS + SVG strings | Vite/React/chart lib; static HTML snapshot |
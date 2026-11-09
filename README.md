# LinkedIn Outreach MCP

A local MCP server for job-hunting outreach on your own LinkedIn account. It finds
people at a target company, ranks them, prepares connection requests, and — after
someone accepts — hands your AI client the job context it needs to draft a specific
first message.

Nothing is sent without a prepared approval id. Over stdio nothing runs in the background; the optional [central service](#central-service-over-tailnet) runs read-only and draft-only scheduled routines.

## Features

**Outreach from an AI client**

| Area | What it does | Tools |
|---|---|---|
| Campaigns | A campaign per job you applied to; update, list, inspect | `create_campaign`, `create_campaign_from_job`, `add_campaign_for_job`, `update_campaign`, `archive_campaign`, `unarchive_campaign`, `list_campaigns`, `get_campaign`, `list_targets` |
| People | Search a company, rank by role fit, persona, degree and mutuals; notes | `search_people`, `list_connections`, `refresh_people`, `resolve_unknown`, `set_person_note` |
| Connection requests | With or without a note, sent only after approval | `prepare_connection_request(s)`, `send_connection_request`, `check_accepted_connections` |
| Messages | Drafting context, messages and follow-ups, sent only after approval | `get_outreach_context`, `prepare_message`, `prepare_follow_up`, `record_humanized`, `send_message`, `list_approvals`, `cancel_approval`, `log_reply` |
| Replies | Read the Focused inbox list without opening threads; read one chosen person's thread; rate it | `check_inbox`, `check_replies`, `rate_thread` |
| Jobs | Search postings (newest first, fully remote hidden), track the pipeline, score fit | `search_jobs`, `list_jobs`, `set_job_status`, `add_job_for_campaign`, `add_applied_job`, `score_job_fit` |
| Profile and variants | Candidate profile for fit and drafting; message variants | `save_my_profile`, `get_my_profile`, `save_variant`, `list_variants` |
| Photos and logos | On-demand capture, paced, 10 per call | `capture_media` |
| Stats, settings, data | Stats, pacing, quiet hours, daily goals, export and import | `get_outreach_stats`, `get_settings`, `update_settings`, `export_data`, `import_data` |
| Session and runtime | Sign-in, readiness, closing a stuck messaging overlay, standby and take-over | `auth_status`, `is_ready`, `close_overlay`, `mcp_status`, `take_over` |
| Scheduled tasks and notifications | Daily read/draft routines in the central service, review notifications | `create_scheduled_task`, `list_scheduled_tasks`, `cancel_scheduled_task`, `list_notifications`, `mark_notification` |

**Dashboard (J\*b Hunt)**: Board (kanban and list of applied jobs, archive with undo, restore, job drawer with fit and best contacts), Outreach (who replied, accepted or is due a follow-up; read thread and draft; edit; review; "Yes, send to <name>"), Campaigns, Insights (KPIs, send-time heatmap, pipeline, leaderboard) and Settings (daily goals, variants). It runs inside the MCP. `npm run dashboard` alone can edit local data (settings, campaigns, job stages, clearing Outreach rungs) but cannot read threads, draft or send.

**Safety**: single-use approvals with a 15 minute life; `[ ] < > { }` and look-alikes refused on every send path; placeholder, recipient, duplicate, pacing and quiet-hours checks at send time; a canceled approval is never sent; one MCP, one Chromium and one dashboard at a time; shutdown waits for a send in progress.

**Added in v2**: the J\*b Hunt dashboard redesign, inbox reading without opening threads (`check_inbox`, single-person `check_replies`, `rate_thread`), sending from the dashboard with review and confirm, the forbidden-character rule, stronger approval checks, and the one-MCP lock with standby, `mcp_status`, `take_over` and the Hand over banner.

## Install

The repository is also a Claude Code plugin named `jobhunt` (skills, a form-answer hook and the `jobhunt` command line tool). From inside Claude Code:

```
/plugin marketplace add misaid/linkedin-mcp
/plugin install jobhunt@jobhunt
```

From a shell the same steps are `claude plugin marketplace add misaid/linkedin-mcp` and `claude plugin install jobhunt@jobhunt`. Skills then run as `/jobhunt:setup`, `/jobhunt:search`, `/jobhunt:apply` and so on.

The repository does not commit `dist/` or `node_modules/`, so a fresh install has to be built once. `/jobhunt:setup` does this for you; by hand, in the plugin directory (`${CLAUDE_PLUGIN_ROOT}`, under `~/.claude/plugins/cache/jobhunt/jobhunt/<version>/`):

```bash
npm ci && npm run build
node dist/cli-main.js bootstrap   # fetches the Playwright Chromium browser
```

Until the build exists the form-answer hook does nothing: Claude Code treats a hook that cannot start as a non-blocking error and the browser keeps working. After a plugin update, `${CLAUDE_PLUGIN_ROOT}` points at a new directory, so run the build again there. To try the plugin from a checkout without installing it, run `claude --plugin-dir .` from the repository root.

## The jobhunt flow

Say it in plain words: "search for backend developer jobs in Edmonton and Calgary". The first time, `/jobhunt:setup` runs inline (build, LinkedIn sign-in, resume variants, preferences, interview, background service). Then:

1. **Search.** One request can name several titles and locations. Available sources run (the Indeed connector, the Indeed "Jobs for you" feed and hiring.cafe through Claude in Chrome, LinkedIn through the service) and every skipped source is listed with its reason. Each job is saved, fit-scored with `score_job_fit` and ranked, with its source and score on every row.
2. **Pick per job:** apply now, campaign first (look for a referral before applying), or skip.
3. **Campaign** (`/jobhunt:campaign`, if you chose campaign first): the job moves to the Campaign started stage, connection requests go out without a note within the caps (10 a day, 40 a week), and messages are drafted but sent only when you approve them.
4. **Apply** (`/jobhunt:apply`): the closest resume variant is tailored, a cover letter is written if the form wants one, and the form is filled in a tab the agent opens in your Chrome, up to the review page. The agent never clicks Submit and never ticks a privacy or consent box. You do both. Several jobs run in parallel; a blocked job is parked and revisited.
5. **Say "submitted".** `/jobhunt:submitted` records the job as applied (saying it twice duplicates nothing), starts the campaign if there was none, and leaves messages as drafts.

Prose written for you (resume edits, the cover letter body, open-ended answers, outreach messages) goes through the full humanizer once before use; facts and template fill-ins do not.

| Skill | Use it to |
|---|---|
| `/jobhunt:setup` | first-run setup, checks, service install |
| `/jobhunt:search` | find, score and rank jobs |
| `/jobhunt:campaign` | start outreach before applying |
| `/jobhunt:apply` | fill applications up to the review page |
| `/jobhunt:submitted` | log a submitted application and start its outreach |
| `/jobhunt:tailor-resume`, `/jobhunt:cover-letter` | run those steps on their own |
| `/jobhunt:humanizer` | the humanizer pass the others call |
| `/jobhunt:network-scan`, `/jobhunt:jobsearch-telegram` | carried over from the upstream skills, not part of the guided flow |

## Requirements

- Node >= 22.13 (SQLite state uses `node:sqlite`)
- A LinkedIn account you are willing to use for this (automation is against
  LinkedIn's User Agreement; low volume and human approval reduce, but do not
  remove, the risk of restriction)

## Setup

```bash
npm install
npx playwright install chromium
npm run login        # sign in once in the window that opens
npm test             # unit tests, no network
```

The session lives in `~/.local/share/linkedin-mcp/profile/` (override with
`LINKEDIN_MCP_DATA_DIR`). `state.json`, screenshots, and logs live beside it.

State file version is 2 (`state.json.v2`). An upgrade from v1 writes a `.v1.bak`
once; future versions will be rejected with `STATE_VERSION`.

New error codes: `APPROVAL_CANCELED` (approval was canceled before send),
`PROFILE_MISSING` (no saved profile for fit/draft), `NOT_DUE` (follow-up window
not open), `STATE_VERSION` (unsupported state version on import).

## Connect your MCP client

Claude Desktop / Claude Code style config:

```json
{
  "mcpServers": {
    "linkedin-outreach": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/linkedin-mcp/src/index.ts"],
      "env": {}
    }
  }
}
```

Or build once and point at `dist/index.js` with `node`.

## Typical session

1. "I applied to Staff Engineer at Acme. Here is the job description: ..."
   → `create_campaign`
2. "Find people there and rank them." → `search_people`
3. "Connect with Dana and Sam, mention the platform team." → two
   `prepare_connection_request` previews, then `send_connection_request` after you
   approve each one
4. Later: "Check if anybody accepted." → `check_accepted_connections`
5. "Draft an advice-first message for Dana." → `get_outreach_context`, then
   `prepare_message`, then `send_message` after approval

Messages and connection notes are locked in two layers. First, the characters
`[ ] < > { }` (and look-alikes such as `〈 〉 ‹ › 【 】 ❴ ❵ ⟦ ⟧ ⟪ ⟫ 《 》 « »`) are never
sent, so a leftover `{{name}}`, `[name]` or `[company]` is refused with
`FORBIDDEN_CHARACTERS`. Second, a template token written without brackets, such as
`%first_name%` or `__company__`, is refused with `UNRESOLVED_PLACEHOLDER`. Both fire in
`prepare_message`, `prepare_connection_request` and again on the send path, before any
approval exists. Variants can keep tokens — fill them with this person's real details
when you write the draft.

Connection requests work with or without a note: when `prepare_connection_request`
gets no note, `send_connection_request` clicks Send directly and never opens the
note box. When a note is supplied but LinkedIn withholds the box (for example,
you are out of free custom notes), it raises `NOTE_UNAVAILABLE` before sending
anything; retry without a note if you still want to connect.

### Job search

- `search_jobs` — search LinkedIn job postings by role and location. Sorted most recent
  first; fully-remote postings are hidden and hybrid and on-site are kept. Read-only
  on LinkedIn, and records what it finds.
- `list_jobs` — list stored job records, newest first, optionally filtered by status or company.
- `set_job_status` — move a stored job through `new` → `applied` → `phone_screen` →
  `onsite` → `offer` / `rejected`, or `skipped`, with an optional note.
- `add_job_for_campaign` — create a job record for a campaign that has none, so a
  job you applied to directly (never found through `search_jobs`) can still be
  tracked through the interview pipeline. Fields default from the campaign; call
  it again for the same campaign and you get the existing job back, unchanged.

`search_jobs` looks for postings matching a role in a place you name, and hides
postings that are fully remote — hybrid and on-site are both welcome. Results come
back ordered by how recently they were posted, and each one is stored so you can
track it with `set_job_status` later. Searching is read-only: it never applies to
anything.

**Form-fill hook.** The plugin registers a `PreToolUse` hook (`hooks/hooks.json`,
running `jobhunt hook form-gate`) on Claude in Chrome's `form_input` tool. A value of
20 or more words is blocked until it has been recorded with `record_humanized` (or
marked skipped by the user), so open-ended application answers go through the
humanizer first. Short values such as names, emails and addresses pass. A broken hook
never blocks the browser: unreadable input or an internal error allows the call and
prints a one-line warning. `JOBHUNT_REQUIRE_HUMANIZER=0` turns the hook off.

Known gap: text typed through `javascript_tool` is not inspected.

### Profile photos and logos

Picture capture is off until you ask for it. Any browser work the server already
does — a people search, a profile read, resolving a campaign's company — also
screenshots the photo or logo that was already on screen, at no extra page load.

To fill in the pictures for people and companies already stored:

> "Backfill profile photos for the Acme campaign." → `capture_media`

`capture_media` visits at most 10 entities per call by default, pacing every
page load the same way sends are paced, and reports what it captured, what
failed, and what is left. Call it again to continue; it never revisits something
it already has, and it never runs on its own.

Images live in `media/people/` and `media/companies/` inside the data directory
(`~/.local/share/linkedin-mcp/`), mode `0600`, alongside `state.db`. Nothing is
copied into this repository.

## Central service over Tailnet

`npm run serve` turns the MCP into one always-on service on your desktop that your laptop's Claude
Code, Codex and the Muse app all talk to. They share one database, one scheduler and one guarded
browser profile. It binds to `127.0.0.1`; Tailscale Serve publishes it on your Tailnet over HTTPS.

```text
Claude / Codex on laptop ─┐
Muse personal app ────────┼─ Tailnet-only HTTPS ─┐
                           │                      v
                           └──────── workstation MCP service
                                                    |- shared database
                                                    |- scheduler + notifications
                                                    `- one guarded browser profile
```

```bash
LINKEDIN_MCP_ALLOWED_HOSTS=<host>.<tailnet>.ts.net npm run serve
tailscale serve --bg --https=443 http://127.0.0.1:8788
```

Guides: [Tailscale Serve and tokens](docs/connect/tailscale-serve.md) (includes a manual laptop to
desktop checklist), [Claude Code](docs/connect/claude.md), [Codex](docs/connect/codex.md),
[Muse](docs/connect/muse.md).

| Variable | Default | Meaning |
|---|---|---|
| `LINKEDIN_MCP_HTTP_PORT` | `8788` | Loopback port of the MCP endpoint |
| `LINKEDIN_MCP_ALLOWED_HOSTS` | empty | Extra accepted `Host` names (comma-separated), e.g. `<host>.<tailnet>.ts.net` |
| `LINKEDIN_MCP_TAILSCALE_LOGINS` | empty | When set, requests need a matching `Tailscale-User-Login` header |
| `LINKEDIN_MCP_DATA_DIR` | `~/.local/share/linkedin-mcp` | State, `clients.json`, `audit.log`, profile |
| `LINKEDIN_MCP_BROWSER_WAIT_MS` | `180000` | How long a browser request queues behind the running one before `BROWSER_BUSY` |
| `JOBHUNT_DIR` | `~/.jobhunt` | Job-search data folder (resume variants, preferences, `humanized.json`), separate from `LINKEDIN_MCP_DATA_DIR` |
| `JOBHUNT_REQUIRE_HUMANIZER` | `1` | Set `0` to let `prepare_message` and `prepare_follow_up` accept text that was not recorded with `record_humanized` |

**Security model**

- The server binds to loopback only; the only way in from another device is Tailscale Serve on your Tailnet.
- Every request needs a per-client bearer token (`claude`, `codex`, `muse`) from `clients.json` (mode 0600).
  Tokens are read on each request, so `npm run clients -- rotate|revoke <name>` applies immediately.
  `list` never prints a token.
- The `Host` header is checked against loopback plus `LINKEDIN_MCP_ALLOWED_HOSTS`, and optionally the
  Tailscale login against `LINKEDIN_MCP_TAILSCALE_LOGINS`.
- Every authenticated request is appended to `audit.log` with the client name, method and tool (never the token). Refused requests (401/403/404) are not logged.
- Muse cannot see or call `send_message`, `send_connection_request`, `auth_status`, `close_overlay`,
  `capture_media`, `export_data`, `import_data` or `update_settings` (it can still read them with
  `get_settings`). No HTTP client gets `take_over`.
- Scheduled tasks never send. Every send still needs a fresh approval and your explicit go-ahead.
- Tailscale's own header and `Host` behaviour is covered by the manual checklist, not by automated tests.

**SQLite state.** State lives in `state.db` (WAL). On first start an existing `state.json` is migrated
and kept as `state.json.migrated`. Rotating backups (`.bak-N`) and snapshots are written beside it, and
JSON export/import still work. This needs Node >= 22.13.

**Scheduled routines** (run only inside `npm run serve`, under the browser lock; interactive work has priority).
Nothing is scheduled by default: the owner or Muse creates a task with `create_scheduled_task`, at most one
enabled task per routine, each on a daily schedule.

| Routine | Effect of one run |
| --- | --- |
| connection review | checks up to 10 pending invitations, least recently checked first; summary + notification on acceptances |
| reply review | needs `marks_thread_read`; reads up to 10 threads with new replies and flags those needing an answer (bounded packet + notification). It does not draft |
| follow-up review | due list + notification; no browser work |
| daily briefing | pacing, pending approvals, active tasks and failed or delayed runs |
| draft generation | drafts first messages and due follow-ups (at most 5) as approvals for review; skips people with an unsent draft; never drafts replies |

Replies are drafted in the dashboard (Outreach, "Read & draft") or by asking an AI client; no routine drafts them.
Opening a thread can mark it read, so `reply_review` must be created with
`acknowledgeSideEffects: ["marks_thread_read"]`. Notifications appear through `list_notifications` and the
dashboard's notifications strip.

## Commands

| command | purpose |
|---|---|
| `npm run login` | one-time interactive sign-in; refreshes an expired session |
| `npm run mcp` | run the server over stdio (what the client launches) |
| `npm run serve` | run the central Streamable HTTP service with the scheduler (see below) |
| `npm run clients -- list\|rotate <name>\|revoke <name>` | manage per-client bearer tokens |
| `npm test` | unit and fixture tests, no network |
| `npm run typecheck` | strict TypeScript check |
| `LINKEDIN_SMOKE=1 npm run smoke -- --company "Acme"` | read-only live search, never sends |
| `npm run smoke` | refuses to run without the `LINKEDIN_SMOKE=1` env var by design |
| `npm run dashboard` | cockpit UI over the local state file (local edits only; no browser, no sending) |

## Dashboard

```bash
npm run dashboard      # http://127.0.0.1:8787 — prints a tokenised URL
```

A cockpit over the same `state.json`. It never opens a browser, so it is safe to
run while the MCP server is running. `LINKEDIN_MCP_DASHBOARD_PORT` moves it off 8787.

Tabs (each has its own URL hash, so a reload or the Back button returns you to it,
including an open campaign or person): **Board** (applied jobs as a kanban or list,
archive with undo, job drawer with fit and best contacts), **Outreach** (who replied,
accepted or is due a follow-up; read thread and draft; review; send), **Campaigns**
(archive and restore with undo), **People**, **Insights** (KPIs, send-time heatmap,
pipeline, leaderboard, funnel, rates, pacing against your caps) and **Settings**
(caps, goals, quiet hours, variants).

The standalone dashboard writes local data only: settings, archiving and restoring
campaigns, adding a job and moving it between stages, and clearing a stale Outreach rung.
Clearing an accepted person sets their target to `not_reached_out`, clearing a reply
sets the replied target to `messaged`, and clearing a draft appends a `draft_cleared`
marker so a prepared draft that is no longer worth sending stops waiting on you. None
of them records a send, so the funnel and pacing stay accurate. Entries whose reply was
logged outside a campaign have no target to move and are reported as skipped.

High-scoring people render as cards; **see all N in People** opens the People tab
scoped to exactly those people, with a "show everyone" link to drop the scope.

People and Campaigns each have an **export CSV** button next to their
filter bar — it exports exactly the rows the current filters and search leave on
screen, not the whole table.

Everything is computed server-side from the store; the page only renders. Access
requires the token in the URL it prints. The token is stored in `dashboard-token` in the
data directory, so the URL is stable across restarts and can be bookmarked; set
`LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN=1` for one start to issue a new one. The page keeps
the token for its tab, sends it as a header (never in an API URL, and `?t=` is accepted
only on reads) and removes it from the address bar. The server also checks the `Host`
header (loopback and its own port only), requires a matching `Origin` on every write,
and sends a Content-Security-Policy, `nosniff` and `no-referrer`. Together that is a guard
against another web page reading or changing your outreach data through your browser;
it is not a defence against another program running as you.

## Dashboard actions

When the MCP server is running, the dashboard on its URL can act on **Replied** and
accepted people, not just show them. Everything goes through the same checks as the
`send_message` tool.

- **Read thread and draft** opens that one person's LinkedIn thread, saves it, and has
  Claude draft a reply. The draft is a suggestion only; nothing is sent.
- **Edit or write your own** in the box. Live checks show problems as you type
  (forbidden characters, repeated text, quiet hours, pacing).
- **Review** prepares an approval for exactly that text. The button then reads
  "Yes, send to <name>", and the send is refused if the text, person, or approval no
  longer match what you reviewed.
- The characters `[ ] < > { }` are never sent. Text containing them cannot be reviewed.
- Claude drafting runs through your local `claude` CLI with no tools, so it can only
  return text.
- The standalone `npm run dashboard` cannot do any of this (it has no browser): the
  buttons answer "start the MCP to use this".

## One MCP at a time

Only one MCP server may drive the browser profile. The server that starts first takes
a lock (`mcp.lock` in the data directory) and stays active. A second one starts in
**standby**: it serves `mcp_status` but refuses browser tools until it is active.

- `mcp_status` reports whether this server is active or on standby and where the
  dashboard is.
- A server that starts on standby announces itself, and the active dashboard shows a
  pinned banner with **Hand over** (confirm; the active server closes its browser and
  dashboard, the lock is released and the waiting one activates) or **Keep this one**
  (decline; the waiter stays on standby). After a hand-over the old dashboard says it
  has been disconnected.
- `take_over` is the other route, for when the owner already agreed in chat: it signals
  the active server to shut down and waits up to ten seconds for it to exit. It does
  not offer Keep/Hand over; a busy owner is refused, and if the owner is still running
  after the wait the call reports that and the server stays on standby.
- `npm run login` and `npm run smoke` refuse to run while an MCP server is running.

## Manual end-to-end check

Run once with a real account, in order; stop at the first failure.

1. `npm run login` — complete sign-in; the command prints "Session stored."
2. `npm run mcp` in one terminal; it must not crash before the client connects.
3. In the client, call `auth_status` → `{ok: true}`.
4. Create a campaign with a real JD.
5. `search_people` → ranked people with score breakdowns.
6. `prepare_connection_request` → preview, char count, expiry. Do **not** send yet.
7. `send_connection_request` with that id → status `sent`; confirm on LinkedIn.
8. Call `send_connection_request` again with the same id → `APPROVAL_USED`.
9. `check_accepted_connections` → returns `stillPending` for that person.
10. `get_outreach_context` → includes the stored JD and prior note.
11. Set `invitesPerDay` to 0 via `update_settings`, then `prepare_connection_request`
    → `RATE_LIMITED`; then set it back to `10`.
12. Confirm `state.json` is mode `0600`, `logs/actions.jsonl` has one line for the send with
    `outcome: "ok"` (and one with `code: "AMBIGUOUS_WRITE"` if any step failed that way), and
    `screenshots/` only contains entries if a step actually failed.
13. `search_jobs` for a real role and city → recent postings, none of them fully
    remote. Run it again → `discovered` is 0 and no duplicates appear in `list_jobs`.

## Parsing and fixtures

LinkedIn serves search and profile results from a client-rendered page whose CSS
class names are generated per build, so the parsers key on stable structure
instead: `role="listitem"` result cards, `componentkey="job-card-component-ref-<id>"`
job cards, and the `aria-label="… Verified Profile <degree>"` profile label. When a
page yields no cards and shows no explicit no-results marker, the call fails with
`SELECTOR_FAILED` and a screenshot rather than reporting an empty success — a layout
change must never look like "no results". To refresh the fixtures after such a
change, capture a live page with `tsx scripts/capture-fixture.ts <search|profile|jobs>`,
sanitize a copy into `tests/fixtures/`, and commit it.

## Safety model

- Reads are free to call. Writes require an approval id that expires in 15 minutes
  and can be used once.
- Pacing caps default to 10 invites/day, 40/week, 25 messages/day with 3–9s jitter.
- Quiet hours are off by default; once enabled via `update_settings`
  (`quietHoursEnabled`, `quietHoursStartHour`, `quietHoursEndHour`, local time),
  preparing or sending a connection request or message inside the window fails
  with `QUIET_HOURS` instead of jittering into the middle of the night.
- An ambiguous send marks the target `unknown` and is never retried automatically —
  check LinkedIn manually.
- Everything is stored locally. Nothing is sent anywhere except LinkedIn.

## Credits

The packaged skills in `skills/` are built on two MIT licensed open source projects:

- [proficiently-claude-skills](https://github.com/proficientlyjobs/proficiently-claude-skills): the job search, tailor-resume, cover-letter, apply, network-scan, setup and Telegram skills.
- [humanizer](https://github.com/blader/humanizer): the writing skill behind the humanizer gate.

Both are MIT licensed, see `LICENSES/`. The exact upstream commits are recorded in `skills/UPSTREAM.json`.

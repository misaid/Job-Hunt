# Outreach tools and reference

This page documents the outreach server that jobhunt runs: its tools, session examples and error codes. The dashboard, safety rules and remote access have their own pages.

Nothing is sent without a prepared approval id. The installed service runs read-only and draft-only scheduled routines, and none is scheduled by default.

## Features

**Outreach from an AI client**

| Area | What it does | Tools |
|---|---|---|
| Campaigns | A campaign per job you applied to; update, list, inspect | `create_campaign` (returns the existing campaign for the same company and role), `create_campaign_from_job`, `add_campaign_for_job`, `update_campaign`, `archive_campaign`, `unarchive_campaign`, `list_campaigns`, `get_campaign`, `list_targets` |
| People | Search a company, rank by role fit, persona, degree and mutuals; notes | `search_people`, `list_connections` (a live LinkedIn search, not a stored read), `get_person` (stored data only), `refresh_people`, `resolve_unknown`, `set_person_note` |
| Connection requests | With or without a note, sent only after approval | `prepare_connection_request`, `prepare_connection_requests`, `send_connection_request`, `check_accepted_connections` (20 profiles per call by default), `clear_accepted_connection` |
| Messages | Drafting context, messages and follow-ups, sent only after approval | `get_outreach_context`, `prepare_message`, `prepare_follow_up`, `record_humanized`, `send_message`, `list_approvals`, `cancel_approval`, `clear_follow_up`, `log_reply` |
| Today | Read the Today list from stored data, clear one person off a rung (a cleared draft also loses its approval), snooze or unsnooze someone | `get_today`, `clear_today_item`, `snooze_person`, `unsnooze_person` |
| Replies | Read the Focused inbox list without opening threads; read one chosen person's thread (it logs the reply for the stats, once per message); rate it | `check_inbox`, `check_replies`, `rate_thread` |
| Jobs | Search postings (newest first, fully remote hidden), track the pipeline, score fit | `search_jobs`, `save_discovered_job`, `save_job_description`, `list_jobs`, `get_job` (stored data only), `score_job_fit`, `set_job_status`, `restore_job`, `record_submission`, `add_job_for_campaign`, `add_applied_job` (deprecated: use `save_discovered_job` and `record_submission`) |
| Profile and variants | Candidate profile for fit and drafting; message variants | `save_my_profile`, `get_my_profile`, `save_variant`, `list_variants` |
| Apply copilot | Local Apply Profile (contact, location, work authorization, citizenship, clearance and the voluntary EEO answers; no government ids or secrets), narrative answers queued for Claude to draft and humanize (`needs_review` until you accept them in the Chrome panel), applications being prepared. Nothing is submitted for you | `get_apply_profile`, `upsert_apply_profile`, `enqueue_apply_draft_request`, `list_apply_draft_requests`, `resolve_apply_draft`, `fail_apply_draft`, `save_apply_application`, `list_apply_applications`, `queue_for_apply`, `list_apply_queue`, `remove_from_apply_queue` |
| Photos and logos | On-demand capture, paced, 10 per call | `capture_media` |
| Stats, settings, data | Stats, pacing (`get_settings` also shows the sends left today and this week), quiet hours, daily goals, export and import. Caps have ceilings on write: 25 connection requests a day, 100 a week, 50 messages a day | `get_outreach_stats`, `get_settings`, `update_settings`, `export_data`, `import_data` |
| Session and runtime | Sign-in, readiness, closing a stuck messaging overlay, who owns the browser, and a no-browser health view in `mcp_status` (data version, pending drafts, caps left, scheduler and action errors). `jobhunt serve` drives the owned Chrome tab. | `auth_status`, `is_ready` (deprecated: use `auth_status`), `close_overlay`, `mcp_status` |
| Scheduled tasks and notifications | Daily read/draft routines in the central service, review notifications | `create_scheduled_task`, `list_scheduled_tasks`, `cancel_scheduled_task`, `delete_scheduled_task`, `list_notifications`, `mark_notification` |

**Dashboard (J\*b Hunt)**: Board (kanban and list of applied jobs, archive with undo, restore, job drawer with fit and best contacts), Outreach (who replied, accepted or is due a follow-up; read thread and draft; edit; review; "Yes, send to <name>"), Campaigns, Insights (KPIs, send-time heatmap, pipeline, leaderboard) and Settings (daily goals, variants). It runs inside the service.

**Safety**: single-use approvals that stay valid until sent or canceled; `[ ] < > { }` and look-alikes refused on every send path; placeholder, recipient, duplicate, pacing and quiet-hours checks at send time; a canceled approval is never sent; one MCP, one owned browser session and one dashboard at a time; shutdown waits for a send in progress.

**Added in v2**: the J\*b Hunt dashboard redesign, inbox reading without opening threads (`check_inbox`, single-person `check_replies`, `rate_thread`), sending from the dashboard with review and confirm, the forbidden-character rule, stronger approval checks, and the one-MCP lock with standby and `mcp_status`.

State file version is 4 in the current build (any other version is rejected with `STATE_VERSION`).

New error codes: `APPROVAL_CANCELED` (approval was canceled before send),
`PROFILE_MISSING` (no saved profile for fit/draft), `NOT_DUE` (follow-up window
not open), `STATE_VERSION` (unsupported state version on import), `HUMANIZER_REQUIRED`
(text not recorded as humanized), `BROWSER_BUSY` (waited for the browser and it stayed busy).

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

## Job search

- `search_jobs` — search LinkedIn job postings by role and location. Sorted most recent
  first; fully-remote postings are hidden and hybrid and on-site are kept. Read-only
  on LinkedIn, and records what it finds.
- `list_jobs` — list stored jobs, newest posting first. Filters: `status` (one or several), `company`, `query` (title, company or location), `workplaceType`, and dates (`postedWithinDays`, `postedAfter`, `postedBefore`, `addedWithinDays`, `addedAfter`, `addedBefore`). Returns at most 50 summary rows by default (`limit` up to 100), with `total` and `nextOffset` for paging; `detail: "full"` adds the posting text and history.
- `set_job_status` — move a stored job through `new` → `campaign_started` → `applied` → `phone_screen` →
  `onsite` → `offer` / `rejected`, or `skipped`, with an optional note.
- `add_job_for_campaign` — create a job record for a campaign that has none, so a
  job you applied to directly (never found through `search_jobs`) can still be
  tracked through the interview pipeline. Fields default from the campaign; call
  it again for the same campaign and you get the existing job back, unchanged.

`search_jobs` looks for postings matching a role in a place you name, and hides
postings that are fully remote — hybrid and on-site are both welcome. The place
is looked up with LinkedIn's own location lookup and the one actually searched is
returned as `searchedLocation` (an unknown place is an error, not a silent search
of some other city; "Austin, TX" works, "Springfield, IL" is never matched to a
different state). Results come
back ordered by how recently they were posted, and each one is stored so you can
track it with `set_job_status` later. Searching is read-only: it never applies to
anything. The `/jobhunt:search` skill adds the other sources and the fit ranking.

**Form-fill hook.** See [Humanizer](Humanizer-and-Variants#humanizer): the plugin's `PreToolUse` hook gates long values typed with Claude in Chrome's `form_input`.

## Profile photos and logos

Picture capture is off until you ask for it. Any browser work the server already
does — a people search, a profile read, resolving a campaign's company — also
screenshots the photo or logo that was already on screen, at no extra page load.

To fill in the pictures for people and companies already stored:

> "Backfill profile photos for the Acme campaign." → `capture_media`

`capture_media` visits at most 10 entities per call by default, pacing every
page load the same way sends are paced, and reports what it captured, what
failed, and what is left. Call it again to continue; it never revisits something
it already has, and it never runs on its own.

Images live in `media/people/` and `media/companies/` inside the outreach data
directory (`~/.local/share/linkedin-mcp/`), mode `0600`, alongside `state.db`. Nothing is
copied into this repository.

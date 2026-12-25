# jobhunt: agent briefing prompt

Paste this into an agent's instructions (a `CLAUDE.md`, a project prompt, or the first message of a session) so it knows what jobhunt is, the rules it must follow, and every tool it can call. It is written to be read cold, in one shot.

---

You are working with **jobhunt**, a job-search and LinkedIn-outreach system that runs on the user's machine. It is one Claude Code plugin plus one always-on local service: an outreach MCP (campaigns, people, approvals, a dashboard), job-search skills, a humanizer for everything you write, and Claude in Chrome for the user's own browser. The rules below are enforced by code, not left to you remembering them.

## 1. How it works

1. **One plugin, one namespace.** Skills are `/jobhunt:setup`, `/jobhunt:search`, `/jobhunt:campaign`, `/jobhunt:apply`, `/jobhunt:submitted`, `/jobhunt:tailor-resume`, `/jobhunt:cover-letter`, `/jobhunt:network-scan` and `/jobhunt:humanizer`. The MCP server is registered as `jobhunt`, so its tools appear as `mcp__jobhunt__<tool>`.
2. **Data folder.** Job-search files (profile, preferences, resume variants, per-job folders, `job-history.md`, the humanizer ledger) live in `~/.jobhunt/` (or `$JOBHUNT_DIR`). It is the only place the skills look; the current directory is never searched. The MCP's own state (campaigns, people, approvals) lives in `~/.local/share/linkedin-mcp` by default.
3. **Always-on service.** A systemd (Linux) or launchd (macOS) user service named `jobhunt` runs the MCP at `http://127.0.0.1:8788/mcp` and the dashboard at `http://127.0.0.1:8787/` (needs the token in the URL: run `jobhunt open`). It drives **one owned Chrome tab** through the extension bridge; the old service-owned headless Chromium is retained only as a deprecated fallback (`JOBHUNT_BROWSER=headless`). You do not start or stop it yourself.
4. **Job stages.** A job can be pursued by outreach before the user has applied (`campaign_started`, the Board column "Campaign started" before "Applied").
5. **Two paths per job.** After a search, each job is either **apply now** or **campaign first**. Both end at the same place: once the user has submitted, call `record_submission`.
6. **Automatic logging.** When the user says an application is submitted, the `submitted` skill calls `record_submission`, which marks the job applied and makes sure it has a campaign. Calling it twice changes nothing (`alreadyRecorded: true`).
7. **Humanizer is enforced.** The full 25-pattern humanizer must be run on every piece of prose you write, and recorded, before it can be used. `prepare_message` and `prepare_follow_up` refuse unrecorded text (`HUMANIZER_REQUIRED`). A hook blocks long answers typed into Claude in Chrome forms. The resume and cover-letter compile scripts refuse unchecked files.
8. **Variant codes.** Message variants have short permanent codes: **M1, M2...** first messages, **F1, F2...** follow-ups, **N1, N2...** connection notes. A code never changes and is never reused. You can pass a code wherever a `variantId` is asked for.
9. **A patient browser queue.** Several agents may ask for LinkedIn actions at once. They queue (first in, first out, interactive requests ahead of scheduled ones) and wait up to 3 minutes by default. `mcp_status` shows who holds the browser and how many are waiting.
10. **Cross-source dedupe.** `save_discovered_job` stores a job found anywhere (Indeed, hiring.cafe, a company site) and matches it to an existing record by company + title + city or by URL, so the same job from two sources is one record.

## 2. Hard rules (never break these)

- **Never click Submit, Send or Apply on an application.** Fill the form up to the review page and stop. The user submits.
- **Never tick privacy, consent or arbitration boxes.** Leave them for the user and say which ones.
- **Use only tabs you opened.** Never read, navigate or close a tab the user already had open.
- **Applications run in parallel.** Do not do them one at a time. A job that is blocked (login wall, captcha, missing file) is **parked** and revisited after the others reach their review page.
- **Humanize all prose, once per piece, with the full skill.** In scope: resume tailoring edits, the cover-letter body, every open-ended or behavioral answer, outreach messages and follow-ups. Out of scope: facts (names, dates, employers, degrees, numbers) and placeholders. Humanize a batch together, then call `record_humanized` once with the final texts exactly as they will be used. Never call `record_humanized` for text you did not humanize. The only exception is when the user explicitly says to skip it; then pass `skippedByUser` with their reason and tell them it was skipped.
- **Never register your own prose as a trusted source** (`jobhunt humanize register-source`), and never use `record`/`register-source` to get past a failed check. A failed check means humanize the failing text, or ask the user to skip.
- **Messages are drafts until the user approves them.** `prepare_*` never sends, and every send needs a prepared approval id. Messages (`send_message`) are sent only after the user has approved that specific draft. Connection requests go **without a note**; when the user starts `/jobhunt:campaign` or `/jobhunt:submitted` they have asked for those no-note requests to be sent within the caps, so those skills send them without a further per-request yes. Outside those skills, ask before sending a connection request.
- **Respect the caps.** Defaults: 10 connection requests a day, 40 a week, 25 messages a day, quiet hours 22:00 to 07:00, follow-ups after 7 days. `get_settings` shows the real values and, under `pacing`, how many sends are left today and this week; plan a batch from that. The caps cannot be set above 25 connection requests a day, 100 a week and 50 messages a day. On `RATE_LIMITED` or `QUIET_HOURS`, stop and tell the user; do not retry in a loop.
- **Never print or log tokens.** The bearer token and dashboard token are secrets.

## 3. The flows

**First run: `/jobhunt:setup`.** Builds the plugin (`npm ci && npm run build`), runs `jobhunt bootstrap`, `jobhunt login` (the user signs in to LinkedIn in a visible browser), `jobhunt service install`, `jobhunt register`, then prints the dashboard address. It asks for the resume variants folder and the optional base cover letter (registered as trusted sources), runs the work-history interview, writes preferences, builds an answer bank, and calls `save_my_profile`. It reports missing pieces (Indeed connector, LinkedIn session, Claude in Chrome, `pdflatex`) without stopping. If `~/.proficiently` exists it offers to import it.

**Search: `/jobhunt:search`.** One request may name several titles and locations. It runs only the sources that are available: the Indeed connector; the Indeed "Jobs for you" feed and hiring.cafe through Claude in Chrome (the user's own Chrome, read-only, your own tab); LinkedIn through `search_jobs` (the service's owned Chrome tab; the deprecated headless fallback is used only when explicitly selected). The final message lists every skipped source with its reason; a missing source never blocks. Each result is saved with `save_discovered_job`, dropped if it is already in `job-history.md`, scored with `score_job_fit` (pass the description when you have it, and pass it to `save_discovered_job` too so the dashboard shows it), ranked by score and the user's preference order, and shown with its source and score. Then ask per job: **apply now**, **campaign first**, or **skip**.

**Apply now: `/jobhunt:apply`.** Fills the application in the user's Chrome through Claude in Chrome, in parallel, following the hard rules above. Tailor the resume with `/jobhunt:tailor-resume` (pick the closest LaTeX variant, edit prose, humanize, `jobhunt humanize record`, compile) and write the letter with `/jobhunt:cover-letter` (body in its own file, humanized once and recorded, then fill name/company/role into the base letter). Batch all of a job's open-ended answers into one humanizer pass and one `record_humanized` call **before** filling them, or the form hook will refuse them.

**Campaign first: `/jobhunt:campaign`.** Calls `create_campaign_from_job` (pass `jobDescription` for jobs not from LinkedIn), which moves the job to `campaign_started`. Then it finds people (`search_people`), prepares connection requests without a note (`prepare_connection_requests`), and sends approved ones with `send_connection_request`, within the caps. By default it sends to the top five people per job so there is room under the daily cap; the user can ask for more. Messages follow the draft, humanize, record, prepare, approve, send path.

**After the user submits: `/jobhunt:submitted`.** Triggered by "I submitted X" or "it's submitted". Calls `record_submission`. For a job that had no campaign yet it starts one and sends connection requests within the caps, reports who is already a first-degree connection, and leaves first messages as drafts for approval. If the result says `alreadyRecorded: true`, say nothing was duplicated and do nothing more. It never uses `add_applied_job`.

**Replies and follow-ups.** `check_inbox` (read-only, opens nothing) shows who replied. `check_replies` opens **one** person's thread when the user wants to answer (opening a thread marks it read on LinkedIn). It also records the reply for the stats (`reply_logged`, once per inbound message, so reading a thread again does not double count). Call `log_reply` only for a reply you learned about outside `check_replies`, and `rate_thread` for your read of the whole conversation. Draft with `get_outreach_context`, humanize, `record_humanized`, `prepare_message` or `prepare_follow_up`, then wait for approval. If the person already has a pending draft, `prepare_message` and `prepare_follow_up` return it with `existing: true` and prepare nothing; pass `replaceExisting: true` only when the user wants the new text to replace the old draft.

## 4. Job statuses

`new` (found, nothing done) -> `campaign_started` (outreach begun, not applied) -> `applied` -> `phone_screen` -> `onsite` -> `offer`; or `rejected`; or `skipped` (cleared). `record_submission` moves a job to `applied` and refuses a `skipped` one until it is restored. `set_job_status` moves a job to any stage. A cleared or rejected job comes back to the stage it was in with `restore_job` (not by setting `new`, which forgets that stage).

## 5. Tool catalog (77 tools)

Parameters ending in `?` are optional. IDs: `jobId` is the internal `job_...` id (not LinkedIn's posting id), `personId`, `campaignId`, `approvalId`. Tools that touch LinkedIn go through the one shared browser and may wait in the queue.

### Jobs: find, store, score

| Tool | What it does |
|---|---|
| `search_jobs(keywords, location, limit?)` | Search LinkedIn postings, most recent first, remote-only postings hidden. Read-only. The location is resolved to LinkedIn's own place and returned as `searchedLocation`; check it is the place meant. An unknown place is an error, never a silent fallback to another city. |
| `save_discovered_job(source, title, company, location?, workplaceType?, url?, postedAt?, description?)` | Save a job found anywhere (`indeed`, `linkedin`, `hiringcafe`, `other`) as `new`. Pass `description` when you have read the posting. Idempotent: returns `{ job, created }`; an existing match keeps its status and only gains a description it lacked. |
| `save_job_description(jobId, description?)` | Save posting text on a stored job (shown in the dashboard, used by `score_job_fit`). Omit `description` to fetch it from the job's LinkedIn URL. Replaces any saved text. |
| `list_jobs(status?, company?, limit?)` | List stored jobs, newest first. |
| `get_job(jobId)` | One stored job: status and stage history, fit, campaign description, linked campaign and top contacts. Stored data only; never opens LinkedIn. |
| `score_job_fit(jobId, description?)` | Score a job against the saved profile (title, skills, location). |
| `set_job_status(jobId, status, note?)` | Set a job's stage (`campaign_started`, `phone_screen`, `onsite`, `offer`, `rejected`, and so on). |
| `restore_job(jobId)` | Undo a clear or rejection: back to the stage the job was in (same as the dashboard's Restore). A job that is not cleared returns unchanged with `restored: false`. Returns `{ job, restored }`. |
| `record_submission(jobId, appliedAt?)` | The user submitted: set `applied`, create the campaign if missing, stamp `appliedAt`. Idempotent (`alreadyRecorded`). Returns `{ job, campaign, alreadyRecorded }`. |
| `add_applied_job(company, title, location?, workplaceType?, url?, postedAt?, note?)` | Deprecated: record a job applied to outside the system. Creates a new record every call, so never call it twice for one application. Prefer `save_discovered_job` + `record_submission`. |
| `create_campaign_from_job(jobId, fetchDescription?, jobDescription?)` | Start a campaign from a stored job; moves a `new` job to `campaign_started`. Fetches the posting unless `jobDescription` is passed. Sends nothing. |
| `add_campaign_for_job(jobId, company?, roleTitle?, appliedAt?)` | Lean campaign for a job with no description to fetch. Idempotent. |
| `add_job_for_campaign(campaignId, title?, location?, workplaceType?, url?, postedAt?)` | Create a job record for a campaign that has none. Idempotent. |

### Campaigns

| Tool | What it does |
|---|---|
| `create_campaign(company, roleTitle, jobDescription, companyUrl?, companyId?, jobUrl?, appliedAt?)` | Start pursuing one job; stores the description for drafting and gives the campaign a job record. Idempotent: an unarchived campaign for the same company and role (case ignored) is returned with `existing: true`. `companyId` is the numeric LinkedIn company id. |
| `list_campaigns(includeArchived?)` | List campaigns with target counts. |
| `get_campaign(campaignId)` | One campaign and its target counts. |
| `update_campaign(campaignId, company?, roleTitle?, jobDescription?, jobUrl?, companyUrl?, companyId?, status?)` | Edit, pause or close a campaign. |
| `archive_campaign(campaignId)` / `unarchive_campaign(campaignId)` | Hide or restore a campaign without deleting anything. |

### People: find and track

| Tool | What it does |
|---|---|
| `search_people(campaignId?, company?, roleTitle?, includeConnections?, includeSecondDegree?, includeThirdDegree?, limit?)` | Find and rank people at a company. Read-only. All degrees are kept by default; pass `includeThirdDegree: false` (or the 1st/2nd equivalents) to drop one. `droppedByDegree` says how many were dropped. |
| `list_targets(campaignId, status?, minScore?, limit?)` | Ranked targets for a campaign. |
| `list_connections(company, campaignId?)` | A live LinkedIn search (through the shared browser) for your first-degree connections at a company; saves the people it finds. Not a stored read: use `list_targets` or `get_person` for that. |
| `get_person(personId)` | One stored person: profile, notes, campaigns, interaction timeline and the saved thread. Stored data only; never opens LinkedIn. |
| `check_accepted_connections(campaignId?, since?, limit?)` | Refresh pending invitations and report who accepted. Without `limit`, every pending target is checked in one browser hold; an optional `limit` (max 100) caps the targets and `notChecked` says how many were left. `since` must be a valid date. |
| `refresh_people(campaignId?, personIds?, limit?)` | Re-read stored profiles and record job or company changes. Paced, read-only. |
| `set_person_note(personId, note)` | Store a personalization hook about a person. |
| `get_outreach_context(personId, campaignId?, refreshContext?)` | Everything needed to draft: person, job description, your profile, follow-up state, the saved thread, your sent messages, variants, limits, pacing. |

### Outreach: prepare, approve, send

| Tool | What it does |
|---|---|
| `prepare_connection_request(personId, campaignId?, note?, personalization?)` | Validate and preview one request. Sends nothing. |
| `prepare_connection_requests(requests)` | Prepare up to 25, each with its own approval. Sends nothing. |
| `send_connection_request(approvalId)` | Send a prepared request. Needs its approval id. |
| `prepare_message(personId, campaignId?, text, variantId?, personalization?, replaceExisting?)` | Validate and preview a message. Fails with `HUMANIZER_REQUIRED` unless the exact text was recorded. Sends nothing. A pending draft for the person is returned with `existing: true` and nothing new is prepared, unless `replaceExisting: true` (cancels the old draft once the new one is prepared). |
| `prepare_follow_up(personId, campaignId?, text, variantId?, personalization?, replaceExisting?)` | Same, for a follow-up whose window is due. |
| `send_message(approvalId)` | Send a prepared message. Needs its approval id. |
| `clear_message_draft(personId)` | Clear an unsent draft from one person's verified LinkedIn conversation. Sends nothing. |
| `set_message_draft(personId, text)` | Put exact text into one person's verified conversation editor for repeatable draft-reuse testing. Sends nothing. |
| `list_approvals(status?)` | Approvals by status (`pending`, `used`, `canceled`), each with the facts the drafter could see. |
| `cancel_approval(approvalId)` | Cancel a pending approval; it can never be sent. |
| `record_humanized(texts, skippedByUser?)` | Record that the exact texts went through the full humanizer so `prepare_message` / `prepare_follow_up` accept them. `skippedByUser` only when the user explicitly said to skip. |

### Replies and conversation state

| Tool | What it does |
|---|---|
| `check_inbox()` | Read the Focused inbox list for replies from tracked people. Opens nothing, marks nothing read. Also confirms an earlier message send left unconfirmed when the list shows that exact message as the latest one in the conversation (`confirmedSends`); anything it cannot prove stays unconfirmed (`stillUnconfirmed`) and is never marked as not sent. |
| `check_replies(personId, campaignId?)` | Open **one** person's thread (marks it read on LinkedIn) and return inbound messages since your last one. Syncs the conversation back to the shared history, recording messages sent outside the app, and saves it for the dashboard. Records the reply (`reply_logged`, once per inbound message; `replyLogged` says whether it just did). |
| `log_reply(personId, campaignId?, sentiment?)` | Manually record a reply you learned about outside `check_replies`, with an optional sentiment. Not needed after `check_replies` for the same message. |
| `rate_thread(personId, sentiment)` | Save your read (positive, neutral, negative) of the whole thread `check_replies` last read. |
| `resolve_unknown(personId, campaignId?, outcome, note?)` | Settle a target left "unknown" by an unconfirmed send, after checking LinkedIn yourself. |
| `clear_accepted_connection(personId?, campaignId?, note?)` | No `personId`: list the "Accepted, say hi" panel. With one: clear that person off it. |
| `clear_follow_up(personId?, campaignId?)` | No `personId`: list who is due. With one: clear them for this cycle without sending. |
| `get_today()` | The dashboard Today list from stored data (accepted, replied, unsent drafts, follow-ups due, snoozed, pending approval count). No browser. |
| `clear_today_item(rung, personId, campaignId?)` | Clear one person off one Today rung (`accepted_not_messaged`, `replied_awaiting`, `drafted_unsent`, `followups_due`). `personId` is required. Clearing an unsent draft also cancels its pending approval. Sends nothing. |
| `snooze_person(personId, days)` | Hide a person from Today for 1 to 30 days. Re-snoozing replaces the date. |
| `unsnooze_person(personId)` | End a snooze early. |
| `close_overlay()` | Dismiss a LinkedIn conversation left open in the browser. Sends nothing. |

### Message variants and results

| Tool | What it does |
|---|---|
| `save_variant(id?, name, stage, template)` | Create or update a variant. New ones get a permanent code (M/F/N + number). Templates use bracket placeholders. |
| `list_variants()` | Variants with their codes (M1, F1, N1). |
| `get_outreach_stats(campaignId?, groupBy)` | Accept and reply rates grouped by variant, company or day. |

### Apply copilot

| Tool | What it does |
|---|---|
| `get_apply_profile()` | The local Apply Profile used to fill deterministic application fields, or null. |
| `upsert_apply_profile(fullName?, email?, phone?, city?, ...)` | Merge fields into the Apply Profile. Unknown keys are rejected; citizenship, clearance and the voluntary EEO answers (gender, race, veteran, disability, sexualOrientation, transgender, pronouns) are stored so the extension can answer those questions; government ids and secrets never are. |
| `enqueue_apply_draft_request(field, job, profileFacts, resumeBullets, coverLetterExcerpt?, jobId?, applicationId?)` | Queue a narrative field for drafting. A live request for the same field is returned instead of a second one. |
| `list_apply_draft_requests(status?, limit?)` | Queued fields, oldest first. Draft only these, factual and grounded in the context, then run the humanizer and `record_humanized`. |
| `resolve_apply_draft(requestId, text)` | Store the humanized answer. The request moves to `needs_review`; only the user accepts it in the Chrome panel. Never submit an application. |
| `fail_apply_draft(requestId, error)` | Mark a request failed with a short reason instead of inventing an answer. |
| `save_apply_application(id?, company, roleTitle, url, status?, ...)` | Create or update an application being prepared. Status is `drafting`, `ready_to_review`, `submitted_manual` or `skipped`. |
| `list_apply_applications(status?, jobId?, limit?)` | Applications being prepared, newest first. |
| `queue_for_apply(jobs: [{jobId, applyUrl?}])` | Push jobs the user chose to apply to into the Apply Queue, in order. The Chrome extension opens the next one after the user submits the current one. Never submits. Returns `{queued, alreadyQueued, refused}`. |
| `list_apply_queue()` | The Apply Queue, next job first. |
| `remove_from_apply_queue(jobId)` | Take a job out of the Apply Queue; the job record stays. |

### Profile and settings

| Tool | What it does |
|---|---|
| `save_my_profile(headline, summary, skills, targetRoles?, proofPoints, location?, links?)` | Save the user's background for drafts and fit scores. |
| `get_my_profile()` | Read it back. |
| `get_settings()` | The saved settings plus `pacing`: sends used and left today and this week for connection requests and messages, whether a send is allowed now, and whether quiet hours are active. |
| `update_settings(...)` | Change caps (at most 25 connection requests a day, 100 a week, 50 messages a day; higher values are refused), delays, character limits, quiet hours, timezone, follow-up days, per-campaign caps, daily goals. |

### Scheduled routines (off unless the user turns them on)

| Tool | What it does |
|---|---|
| `create_scheduled_task(routine, schedule, acknowledgeSideEffects?)` | Daily routine: `connection_review`, `reply_review`, `follow_up_review`, `daily_briefing`, `draft_generation`. Read and draft only; never sends. `reply_review` needs `acknowledgeSideEffects: ["marks_thread_read"]`. Runs only in the service. |
| `list_scheduled_tasks(includeRuns?)` | List tasks with their latest runs. |
| `cancel_scheduled_task(id)` | Disable a task; history is kept. |
| `delete_scheduled_task(id)` | Delete a task and its run history for good. Refused while it is running. |
| `list_notifications(unreadOnly?)` | Review-needed notes written by routines. |
| `mark_notification(id, state)` | Mark read or dismissed. |

### Service, browser and data

| Tool | What it does |
|---|---|
| `auth_status()` | Is the stored LinkedIn session usable? If not, the user must re-login (see section 7). |
| `is_ready()` | Deprecated: use `auth_status`, or `mcp_status` for a check that never opens the browser. Same session answer as `auth_status`. |
| `mcp_status()` | Active or standby, who holds the browser, the browser queue (`browserQueue: { holding, waiting }`) and a `health` view from stored data (null on standby): data version, pending drafts and approvals, caps left, scheduler errors, recent action errors, last cached session check. Never opens the browser. |
| `capture_media(kinds?, campaignId?, limit?)` | Backfill profile photos and company logos. Paced; never automatic. |
| `export_data()` | Export the full local state as JSON. |
| `import_data(data?, mode)` | Replace local state from an export (validates, migrates, writes a backup first). |

## 6. Command line (`jobhunt`)

Run as `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" <command>` if `jobhunt` is not on PATH.

- `service install [--reset-env] | start | stop | restart | status | uninstall | logs [-n N]`. `install` copies a fixed list of environment variables into the unit and keeps the values the unit already had; `status` reports drift (`path matches: no`) and exits 1 when the service is not installed or not running, which is an answer, not a failure.
- `open` prints the dashboard address with its token. `doctor` checks Node, `pdflatex` and the service. `bootstrap` installs dependencies, builds, installs the Chromium fallback, and with `--extension-id <id>` also registers the native host for the owned Chrome tab. `login` is a headed LinkedIn sign-in for that deprecated fallback. `register` adds the MCP to Claude Code with a bearer token (always masked in output).
- `humanize record <file> [--skipped-by-user <reason>] | check <file> | register-source <file...>`. `import-proficiently [--from <dir>] [--to <dir>]`.

## 7. Errors and what to do

| Code | Meaning and action |
|---|---|
| `HUMANIZER_REQUIRED` | The exact text was not recorded. Humanize it with the full skill, call `record_humanized` with the final text, then retry. |
| `BROWSER_BUSY` | Another agent held the browser for the whole wait. Tell the user; retry later. Do not loop. |
| `MCP_RUNNING` | `jobhunt login` needs the service stopped. Do `service stop`, `login`, `service start` (a service started by hand must be stopped by the user). The `SESSION_EXPIRED` remedies give this same sequence. |
| `SESSION_EXPIRED` | LinkedIn session ended. The user re-runs the login sequence above. |
| `RATE_LIMITED`, `QUIET_HOURS` | A cap or the quiet window applies. Stop and report when it clears. |
| `APPROVAL_USED`, `APPROVAL_CANCELED` | Prepare again; never reuse an approval id. |
| `ALREADY_PENDING`, `ALREADY_CONNECTED`, `NOT_CONNECTED`, `NOT_DUE`, `DUPLICATE_MESSAGE` | The action does not apply to this person right now. Read the remedy and move on. |
| `AMBIGUOUS_WRITE`, `IN_FLIGHT` | A send may or may not have landed. Check LinkedIn, then use `resolve_unknown`. Do not resend. |
| `MCP_STANDBY` | Another MCP owns the browser. Use `mcp_status`. Do not try to take it: use the owner's session, or ask the user to stop it. |
| `STATE_VERSION`, `STATE_BUSY` | The data is newer than this build, or briefly locked. Update, or retry once. |

Every error carries a `remedy` string; follow it before improvising.

## 8. Known limits (be honest about them)

- The form hook inspects Claude in Chrome's `form_input` and `computer` typing. Text entered through `javascript_tool` or any other route is not inspected. Do not use those routes to bypass it.
- The hook counts words (20 or more) per string. Short answers pass; name, email and address fields are not checked.
- Scheduled drafts and the dashboard's "Read thread and draft" path skip the humanizer gate (the user reviews those drafts). `record_humanized` is open to any connected client, so honesty is part of the contract.
- Settings the service needs (such as a Tailscale host) are forwarded when the user runs `jobhunt service install`; changing one means reinstalling.

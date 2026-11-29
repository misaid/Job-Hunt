---
name: campaign
description: Start an outreach campaign for a job before applying, to look for a referral. Use when the user says "start a campaign for this job", "campaign first", "look for a referral at [company]", or picks "campaign first" after a job search. Creates the campaign, finds people at the company, sends connection requests without a note, and drafts messages for approval.
argument-hint: "job id from the search results, a job URL, or company and title"
---

# Campaign Skill

> **Priority hierarchy**: See `skills/shared/references/priority-hierarchy.md` for conflict resolution.

The campaign-first path: build the outreach campaign for a job the user has not applied to yet, so they can look for a referral first. The job moves to the Board stage `campaign_started` ("Campaign started"). It is not counted as applied; it becomes Applied only when the user says it is submitted (the submitted skill).

## Quick Start

- `/jobhunt:campaign` - ask which job
- `/jobhunt:campaign job_... ` - a job id from the search results
- `/jobhunt:campaign https://...` - a job posting URL

## Data Directory

Resolve the data directory using `skills/shared/references/data-directory.md`.

## Rules that do not bend

- Connection requests go WITHOUT a note. Never pass `note`. They stay within the caps: 10 a day and 40 a week (the `invitesPerDay` and `invitesPerWeek` values from `get_settings`). Every send still needs its single-use approval id from the prepare call.
- Messages and follow-ups are never sent on your own. You draft them, run the full humanizer, record them, prepare them, and then stop. They send only after the user approves them.
- LinkedIn work (people search, connection requests, threads) runs through the service's one owned Chrome tab by default, queued behind other work. The service-owned headless Chromium is retained only as a deprecated fallback when explicitly selected. Reading the job posting for a non-LinkedIn job is the only Chrome step, and it uses your own tab.

---

## Workflow

### Step 0: Check Prerequisites

1. Resolve the data directory. If it is missing, run the setup skill inline first.
2. Call `auth_status`. If `valid` is not `true`, the service holds the browser, so `login` refuses while it runs. Tell the user to sign in again with this sequence: `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service stop`, then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" login` (a visible browser window opens on the user's screen, so it needs a display; the user signs in to LinkedIn and the command exits by itself, printing "Session stored."), then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service start`. Then stop: a campaign needs the LinkedIn session. If the login fails, still start the service again.
3. Call `get_my_profile`. If `profile` is null, run the setup skill's profile step (`save_my_profile`) first: drafts and fit scores need it.

### Step 1: Identify the Job

- A `job_...` id from search: use it as `jobId`.
- A URL or a company and title: call `save_discovered_job` (`source` `other`, `title`, `company`, `url`) and use `job.id`. It returns the existing job with `created: false` if it is already stored.
- If `list_jobs` shows the job is already `applied` or further along, tell the user and stop: use the submitted skill, not a campaign-first flow.

### Step 2: Get the Description

- A LinkedIn job: leave `jobDescription` out. `create_campaign_from_job` fetches the posting through the service's browser.
- A non-LinkedIn job (Indeed, hiring.cafe or anything else): the service cannot fetch it, so pass the description in as `jobDescription`. Read it from the saved `DATA_DIR/jobs/[folder]/posting.md` if the search skill saved it; otherwise open the posting in a NEW tab of your own in Claude in Chrome (see `skills/shared/references/browser-setup.md`) and pull just the posting text with `javascript_tool`, never `get_page_text`. If Claude in Chrome is not connected, ask the user to paste the description.

### Step 3: Create the Campaign

Call `create_campaign_from_job` with `jobId` and, for a non-LinkedIn job, `jobDescription`. It returns `{ campaign, job, descriptionFetched, existing }`. The job's status is now `campaign_started` and nothing has been sent. Keep `campaign.id`.

If `existing` is `true` the job already had a campaign: do not start over. Call `list_targets` with `campaignId` and continue from what is already there; only people with status `new` get a request below.

Make sure the job folder `DATA_DIR/jobs/[company-slug]-[date]/` exists with `posting.md` carrying the line `Store job id: [jobId]`.

### Step 4: Find People

Call `search_people` with `campaignId`. It returns `people`, each with a `person` (including `degree`) and a `score`. Tell the user who is a first-degree connection (`degree` 1): name, headline, and that they can be messaged directly. First-degree connections never get a connection request.

### Step 5: Connection Requests, WITHOUT a Note

1. Call `get_settings` to read the caps (`invitesPerDay` 10 and `invitesPerWeek` 40 by default) and what is left of them: `pacing.invites.remainingToday` and `remainingWeek`. Plan the batch to fit what is left. The prepare call refuses when a cap is hit, and that refusal is the real limit.
2. Pick the best-ranked people who are not first-degree connections and have no request pending. By default take the top five for this job so one job does not use the whole day's cap. Tell the user the others are held back by the default of five per job and that they can ask for more; a later pass can send the rest.
3. Call `prepare_connection_requests` with `requests` of `{ personId, campaignId }` and no `note`. It returns `prepared` (each with an `approvalId`) and `failed` (each with a `code`).
4. For each prepared request call `send_connection_request` with its `approvalId`, one at a time.
5. When a call fails with `RATE_LIMITED`, stop sending. Report the cap that was hit and the `nextSlotAt` the error gives. `QUIET_HOURS` is the same: stop and say when sending resumes. Do not raise a cap with `update_settings` unless the user explicitly asks.

Report: how many were sent, how many were held back by the default of five per job (and how many more a cap stopped, if a `RATE_LIMITED` stop happened), and who was skipped and why. Say the user can ask for more and that a later pass can send the rest.

### Step 6: Messages (drafts only)

A message is only for someone already connected: a first-degree connection from Step 4, or a person who accepted a request (find them with `check_accepted_connections` on a later visit). Never message anyone else. For each person the user wants to write to:

1. Call `get_outreach_context` with `personId` and `campaignId`. Read the conversation, the campaign description, the profile, the variants and the limits.
2. Choose a variant. Variants are used by short code: `M<n>` for a first message, `F<n>` for a follow-up, `N<n>` for a connection note (rarely used, because requests go without a note). Call `list_variants` to see the codes; the user can say "use M2". A code is assigned when a variant is saved, never changes and is never reused, so old stats stay on the right variant.
3. Write the draft with the person's real details filled in (no brackets, braces or leftover tokens, which are refused).
4. Run the full humanizer skill over the draft: all 25 patterns, not a light pass. One pass covers all the drafts you wrote in this batch together. Facts such as names and company are not rewritten.
5. Call `record_humanized` with `texts` set to the final text of each draft, exactly as it will be sent. If the user explicitly told you to skip the humanizer, pass `skippedByUser` with what they said and tell them it was skipped; never skip on your own.
6. Call `prepare_message` with `personId`, `campaignId`, `text` and `variantId` (for example `"M1"`). For a follow-up whose window is due, call `prepare_follow_up` with an `F` code instead. Without step 5 these fail with `HUMANIZER_REQUIRED`: go back and humanize, do not work around it. Any change to the wording after recording needs another pass and another record. If the person already has a pending draft, the call returns it with `existing: true` and prepares nothing: show that draft instead, and pass `replaceExisting: true` only when the user wants the new wording to replace it.
7. Stop. The message now waits in the approvals queue (`list_approvals` with status `pending`, or the Outreach view in the dashboard). Show the user the exact text and the person.
8. Call `send_message` with the `approvalId` only after the user approves that message. "Looks good, send it" about a specific draft counts; silence does not.
9. Replies: when the user wants to answer someone who replied, call `check_replies` for that one person (`check_inbox` shows who replied without opening threads). `check_replies` records the reply for the stats itself, once per message, so do not call `log_reply` for the same message; use `log_reply` only for a reply you learned about elsewhere. Then rate the whole thread with `rate_thread` and draft the answer with steps 1 to 8.

### Step 7: Report

Tell the user:
- The job is now in the Campaign started stage, not applied.
- Connection requests sent, held back by the default of five per job or by a cap, and first-degree connections found.
- Drafts waiting for approval, with the variant code of each.
- Next: when they are ready to apply, `/jobhunt:apply [url]`; after they submit, say "submitted" and the job moves to Applied without a second round of requests.

---

## Response Format

1. **Campaign** - job, company, stage
2. **People** - first-degree connections, requests sent and deferred
3. **Drafts** - waiting for approval, with variant codes
4. **Next** - apply, or check back for accepted connections

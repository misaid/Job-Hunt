---
name: submitted
description: Log a submitted application and start its outreach. Use when the user says "I submitted the application for [company]", "it's submitted", "I applied to [job]", or "done, submitted". Records the job as applied, starts or continues its campaign, sends connection requests within the caps, and leaves messages as drafts for approval.
argument-hint: "company or job, or leave empty for the job just applied to"
---

# Submitted Skill

> **Priority hierarchy**: See `skills/shared/references/priority-hierarchy.md` for conflict resolution.

Runs when the user tells you a job is submitted. You do not try to detect a submission yourself, and you never submit anything: the user already did. Do everything below without asking further questions.

## Data Directory

Resolve the data directory using `skills/shared/references/data-directory.md`.

---

## Workflow

### Step 1: Find the Job

In this order:
1. The job the user named. Find its folder in `DATA_DIR/jobs/` (company slug) and read the `Store job id:` line in `posting.md`.
2. If they said "it's submitted" with no name: the job folder you most recently applied to in this conversation, or else the most recently modified folder in `DATA_DIR/jobs/`. Confirm in one line ("Logging Acme, IT Support Analyst").
3. No folder or no id: call `list_jobs` with `company`. If the job is still not stored (the user applied to something outside the search flow), call `save_discovered_job` with `source` `other`, `title`, `company` and `url`; it returns the existing job when there is one. Use `job.id`.

If the job's `status` is `skipped` (cleared), `record_submission` refuses it. Tell the user it was cleared and ask whether to reopen it (call `restore_job` with its `jobId`, or use Restore on the dashboard's Board; both put it back in the stage it was in; do not use `set_job_status`, which forgets that stage); only record the submission after they say yes. Then call `record_submission`.

Never use `add_applied_job` here: it has no de-duplication and would create the job twice.

Before recording, note the job's current `status` from `list_jobs`: `new` means it never had a campaign; `campaign_started` means a campaign-first flow already sent its connection requests.

### Step 2: Save the description, then record the submission

`record_submission` is gated on a saved posting description and does **not** create a campaign.

1. Make sure the job has a saved description. Check the job (`get_job`/`list_jobs`) and the local `posting.md`. If the description is missing, use the posting text already in saved job data/local files when present; otherwise navigate to the job URL and read the posting, then call `save_job_description` with `jobId` and the `description` you read (or call `save_job_description` with just `jobId` to fetch a LinkedIn posting URL). Do **not** ask the user to paste the posting text.
2. Call `record_submission` with `jobId` (and `appliedAt` only if the user gave another date). It returns `{ job, campaign, alreadyRecorded }` (`campaign` is the existing linked campaign, or `undefined`; it never creates one). It sets the job to `applied` and is safe to call twice.

- If `alreadyRecorded` is `true`: the job was already applied or further along. Tell the user plainly that it was already recorded and nothing was duplicated: no new job, no new campaign. Make sure the job folder log in Step 3 exists, then stop. No second round of connection requests, no new drafts.
- If `alreadyRecorded` is `false`: continue.

### Step 3: Log the Folder

Create or update `DATA_DIR/jobs/[company-slug]-[date]/applied.md`:

```markdown
# Application Log

- **Date**: YYYY-MM-DD
- **ATS**: Greenhouse/Lever/Workday/Other
- **Status**: Submitted
- **Store job id**: [jobId]
- **Notes**: [any relevant notes]
```

Update the job's entry in `DATA_DIR/job-history.md` with the status and date.

### Step 4: Start or Continue the Campaign

**The job was `campaign_started` before / already has a campaign:** the connection requests were sent when the campaign was created. The job simply moves to Applied; this skill sends no second round of requests. Go to Step 5.

**The job had no campaign:** `record_submission` does not create one. Start outreach only as an explicit, separate step:

1. Call `auth_status`. If `valid` is not `true`, the job is still logged as applied, so say so. The service holds the browser, so `login` refuses while it runs; tell the user to sign in again with this sequence: `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service stop`, then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" login` (a visible browser window opens on the user's screen, so it needs a display; the user signs in to LinkedIn and the command exits by itself, printing "Session stored."), then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service start`. If the login fails, still start the service again. Then stop here.
2. Create/link a campaign explicitly (do not rely on `record_submission`). Prefer `create_campaign_from_job` with `jobId` (it fetches/saves the description when needed). If the description is already saved and you need the lean path, `add_campaign_for_job` is fine. The campaign must carry the posting description.
3. Call `search_people` with `campaignId`. Report the first-degree connections (the people whose `degree` is 1): name and headline.
4. Send connection requests WITHOUT a note, within the caps of 10 a day and 40 a week by default (`get_settings` shows the real caps and what is left today and this week), exactly as the campaign skill does in its connection request step: `prepare_connection_requests` with `{ personId, campaignId }` for the best-ranked people who are not already connected (default top five per job; tell the user the rest are held back by that default and a later pass can send them), then `send_connection_request` with each `approvalId`, one at a time. Stop on `RATE_LIMITED` or `QUIET_HOURS` and report when sending resumes.

### Step 5: Leave Drafts, Send Nothing

First call `list_approvals` with status `pending`. A person who already has a pending draft (the campaign skill may have queued one) gets no second draft: mention the existing one instead. (`prepare_message` also returns an existing pending draft with `existing: true` rather than preparing a second one.) For the remaining first-degree connections and anyone who has already accepted, draft the first message the way the campaign skill's message step does: `get_outreach_context`, write the draft, run the full humanizer skill (all 25 patterns), `record_humanized`, then `prepare_message` with a variant code such as `M1`. The drafts wait in the approvals queue. They are sent only after the user approves them, one by one, with `send_message`.

If the user does not want drafts now, skip this step and say the campaign is ready for them.

### Step 6: Report

```
Logged [Role] at [Company] as applied.
- Board: Applied (campaign started on [date])    or:    already recorded, nothing was duplicated
- Connection requests: [n] sent, [n] left for the caps
- First-degree connections: [names, or none]
- Drafts waiting for your approval: [n], [variant codes]
```

---

## Response Format

1. **Logged** - the job, now Applied, or "already recorded, nothing was duplicated"
2. **Outreach** - requests sent, first-degree connections
3. **Drafts** - waiting for approval

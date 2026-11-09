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

Never use `add_applied_job` here: it has no de-duplication and would create the job twice.

Before recording, note the job's current `status` from `list_jobs`: `new` means it never had a campaign; `campaign_started` means a campaign-first flow already sent its connection requests.

### Step 2: Record the Submission

Call `record_submission` with `jobId` (and `appliedAt` only if the user gave another date). It returns `{ job, campaign, alreadyRecorded }`. It sets the job to `applied`, creates its campaign if it has none, and is safe to call twice.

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

**The job was `campaign_started` before:** the connection requests were sent when the campaign was created. The job simply moves to Applied; this skill sends no second round of requests. Go to Step 5.

**The job had no campaign (status was `new`):** `record_submission` just created an empty campaign. Do the campaign work now:

1. Call `auth_status`. If `valid` is not `true`, tell the user to run `jobhunt login`; the job is still logged as applied, so say so, and stop here.
2. Give the campaign its description so drafts use it: call `update_campaign` with `campaignId` (from the result) and `jobDescription` (from `DATA_DIR/jobs/[folder]/posting.md`). If there is no saved posting, ask the user for the description or the URL; skip the update only if they have neither.
3. Call `search_people` with `campaignId`. Report the first-degree connections (the people whose `degree` is 1): name and headline.
4. Send connection requests WITHOUT a note, within the caps of 10 a day and 40 a week, exactly as the campaign skill does in its connection request step: `prepare_connection_requests` with `{ personId, campaignId }` for the best-ranked people who are not already connected (default top five), then `send_connection_request` with each `approvalId`, one at a time. Stop on `RATE_LIMITED` or `QUIET_HOURS` and report when sending resumes.

### Step 5: Leave Drafts, Send Nothing

For first-degree connections and anyone who has already accepted, draft the first message the way the campaign skill's message step does: `get_outreach_context`, write the draft, run the full humanizer skill (all 25 patterns), `record_humanized`, then `prepare_message` with a variant code such as `M1`. The drafts wait in the approvals queue. They are sent only after the user approves them, one by one, with `send_message`.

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

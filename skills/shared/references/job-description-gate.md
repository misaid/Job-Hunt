# Job description gate (hard stop)

Tailoring a resume, writing a cover letter, drafting an answer or filling a form without the posting text is guesswork. Before any of that, the job must be stored with its description.

## The gate

Run this before tailoring, writing a cover letter, drafting queued answers, or applying. Do not skip it, do not reason around it, and do not continue until it passes.

1. Find the stored job. Use the `jobId` you already have (from the search skill), or `save_discovered_job` with the posting URL to get one. A job with no stored record fails the gate.
2. Call `get_job` with that `jobId` and read `description`.
3. If `description` is empty or only whitespace, save it:
   - The posting text is in front of you, or the user pasted it: call `save_job_description` with `jobId` and that text as `description`.
   - It is a LinkedIn job and you have no text: call `save_job_description` with only `jobId`; it fetches the posting from the job's URL.
   - Any other site, no text: read the posting (own Chrome tab per `skills/shared/references/browser-setup.md`) or ask the user to paste it, then call `save_job_description` with that text.
4. Call `get_job` again. The gate passes only when `description` is now non-empty.
5. If it still fails (page won't load, user has nothing to paste), STOP. Tell the user: "No job description saved for [company] [role]. I won't tailor or draft without it. Paste the posting, or tell me to skip this job." Do not tailor from the job title, do not write a generic letter, do not fill the form.

## Say it once

When the gate passes, say one line: `Job description saved (N chars) for [company] [role].` When it was already saved, say `Job description already saved.` Nothing more.

## Why

The Jobhunt apply panel also refuses to queue written answers for a job with no saved description, and `record_submission` already refuses one. This gate makes the same rule hold earlier, before any tokens are spent on a resume or letter that cannot be targeted.

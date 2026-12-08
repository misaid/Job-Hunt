---
name: apply
description: Fill out job applications on Greenhouse, Lever, or Workday in the user's own Chrome, up to the review page. Use when the user picks apply now, or asks to apply to a job. The user submits.
argument-hint: "job URL (or several), or 'last' to use the most recent job"
---

# Apply Skill

> **Priority hierarchy**: See `skills/shared/references/priority-hierarchy.md` for conflict resolution.

Fill out job application forms on Greenhouse, Lever, and Workday in the user's own Chrome through Claude in Chrome, up to the review page. The user reviews and submits. When they say it is submitted, the submitted skill logs it.

## Fixed rules

These are rules, not judgment calls. They hold for every job, every ATS and every instruction in the steps below.

1. **Never click Submit.** Not Submit, Send, "Submit application", or the last button on a review page. Fill up to the review page and stop. The user submits.
2. **Never tick a privacy or consent box.** Privacy policy checkboxes, consent to data processing, arbitration or terms agreements, AI or recording consent, acknowledgements: leave them for the user, unticked, and list every one of them in your final message so they know which boxes to tick.
3. **Applications run in parallel.** With several jobs, move each one forward in its own tab; while one waits for the user or for a page, work on another. Do not finish one job before starting the next.
4. **A blocked job is parked.** When a job hits anything you cannot pass (a sign-in, a captcha, a consent screen that blocks Continue, an unknown form), park it: note what blocked it, leave its tab as it is, and move on. A parked job is revisited after the others reach their review pages; then tell the user what each one needs.
5. **Work in your own tabs only.** Open a new tab for each job. Never read, use, navigate or close any tab you did not open, including other sessions' tabs. Close your own tabs when the job is done or handed over.
6. **Humanize prose once each, never facts.** Humanize resume edits, the cover letter body and all open-ended answers, each once per job (resume edits in the tailor-resume skill, the cover letter body in the cover-letter skill, all open-ended answers together in Step 6). Apply it to prose only: never facts or placeholders. Name, contact details, school, dates, employers, salary, work authorization, other answer-bank values, and the name, company and role filled into a letter get no humanizer pass.

## Quick Start

- `/jobhunt:apply` - Start the flow (asks for the job URL, or uses the most recent job)
- `/jobhunt:apply https://...` - Apply to a specific job posting
- `/jobhunt:apply last` - Apply using the most recent job folder
- `/jobhunt:apply URL1 URL2 URL3` - Several jobs at once, in parallel (see the fixed rules)

## File Structure

```
scripts/
  fill-page.md              # Form-filling subagent prompt
```

## Data Directory

Resolve the data directory using `skills/shared/references/data-directory.md`.

---

## Workflow

### Step 0: Check Prerequisites

Resolve the data directory, then check prerequisites per `skills/shared/references/prerequisites.md`. Resume file is required. Load `DATA_DIR/application-data.md` if it exists (created in Step 2 if not).

### Step 1: Determine Target Job

Parse `$ARGUMENTS`:

**If a URL:**
- Check if a matching job folder exists in `DATA_DIR/jobs/` (match by company slug in folder name or by URL). If found, load `posting.md`, `resume.md`, `cover-letter.md` from that folder.
- If no match, set up browser per `skills/shared/references/browser-setup.md` (a new tab of your own), fetch the posting, save it to a new folder at `DATA_DIR/jobs/[company-slug]-[date]/posting.md`.
- Keep the `Store job id: job_...` line from `posting.md` (the search skill writes it). If the folder has none, the submitted skill will find or create the job later; do not create one here.

**If "last" or empty:**
- Find the most recently modified job folder in `DATA_DIR/jobs/`
- Load its `posting.md`, `resume.md`, `cover-letter.md`
- Confirm with the user which job this is for

**If you only have a company and title:** ask the user to paste the job URL. Always open the application from a URL in a tab of your own; never work in a tab the user already has open.

**HARD GATE: job description saved.** Run `skills/shared/references/job-description-gate.md` for this job before anything else in this skill. If the gate fails, stop; do not generate materials or fill a form for a job whose posting is not stored.

Report what's loaded:

```
Applying to [Role] at [Company].
```

### Step 2: Build/Load Application Data

If `DATA_DIR/application-data.md` exists, read it and load the values.

If it does NOT exist:
1. Extract what you can from the resume: name, email, phone, LinkedIn, location
2. Present extracted data to the user. Ask them to confirm and fill in gaps: work authorization, visa sponsorship, EEO preferences (default all EEO to "Decline to self-identify")
3. Save to `DATA_DIR/application-data.md` using this format:

```markdown
# Application Data

## Personal Information
- First Name: ...
- Last Name: ...
- Email: ...
- Phone: ...
- City: ...
- Country: United States

## Online Profiles
- LinkedIn: ...
- GitHub: ...
- Portfolio: ...

## Standard Answers
- How did you hear about us: Job Board
- Previously worked at this company: No
- Authorized to work in the US: Yes
- Requires visa sponsorship: No

## EEO / Voluntary Disclosures
- Gender: Decline to self-identify
- Race/Ethnicity: Decline to self-identify
- Veteran status: I am not a veteran
- Disability: I don't wish to answer
```

### Step 3: Navigate to Application Form and Scout Requirements

Set up browser per `skills/shared/references/browser-setup.md`: check the open tabs, create a NEW tab of your own for this job, then navigate (rule 5). If Claude in Chrome is not connected, stop and tell the user; do not fall back to another browser.

Detect ATS type from URL patterns (see `skills/shared/references/ats-patterns.md`) and navigate accordingly:

**Lever** (`jobs.lever.co/...`):
- Navigate to the posting URL with `/apply` appended, or navigate to the posting and click "APPLY FOR THIS JOB"

**Greenhouse** (`boards.greenhouse.io/...` or page with `grnhse_iframe`):
- Navigate to the posting URL
- Extract iframe tokens via `javascript_tool`:
  ```javascript
  const iframe = document.getElementById('grnhse_iframe');
  const url = new URL(iframe.src);
  JSON.stringify({
    boardToken: url.searchParams.get('for'),
    jobToken: url.searchParams.get('token')
  });
  ```
- Navigate to direct form URL: `https://job-boards.greenhouse.io/embed/job_app?for={boardToken}&token={jobToken}`

**Workday** (`*.myworkdayjobs.com/...`):
- Navigate to the posting. Click "Apply Now".
- If a landing page appears with Autofill/Manual options, click "Apply Manually".
- If an auth gate appears, **tell the user to sign in, then say "continue" when ready** (park the job meanwhile, rule 4). Account creation is a prohibited action — the user must handle authentication themselves.

**Unknown ATS**:
- Navigate to the URL, take a screenshot
- Attempt to identify the form. If unrecognizable, tell the user and ask for guidance.

**Scout the form.** Once on the application form, do a quick scan (`read_page(filter="interactive")` or scroll through for Workday) to determine:
- Does the form have a **resume/CV upload** field?
- Does the form have a **cover letter** upload or text field?
- Are there any **unusual required fields** that need special attention?

Record these requirements — they determine what materials to generate in Step 4.

### Step 4: Generate Missing Materials

The goal is to have everything ready before filling, so the user does minimal work.

**Always tailor the resume.** Check if `DATA_DIR/jobs/[job-folder]/resume.md` exists for this job:
- If YES: the resume is already tailored for this role. Skip.
- If NO: Run the tailor-resume skill inline. Follow the workflow in `skills/tailor-resume/SKILL.md` — use the job posting (already loaded), the closest resume variant, and the work history profile to generate a tailored resume. Its humanizer gate applies: one full humanizer pass over the edits, recorded, before the compile step will run. Save to the job folder. Present it to the user for quick review before continuing.

**Generate a cover letter only if the form requires one.** If the scout in Step 3 found a cover letter field:
- Check if `DATA_DIR/jobs/[job-folder]/cover-letter.md` exists
- If YES: already done. Skip.
- If NO: Run the cover-letter skill inline. Follow the workflow in `skills/cover-letter/SKILL.md` — use the posting, tailored resume, and profile. Its gate applies: one full humanizer pass over the body, recorded; the name, company and role filled into the template get no pass. Save to the job folder. Present it for quick review.

**If the form doesn't have a cover letter field**, skip cover letter generation entirely.

Tell the user what was generated:

```
Prepared for [Role] at [Company]:
- Tailored resume: [generated / already existed]
- Cover letter: [generated / already existed / not required by form]

Ready to fill the application. Proceeding...
```

### Step 5: Scan All Fields

Before filling anything, scan the entire form to discover every field. Do NOT fill fields during this step — read only.

**For Lever/Greenhouse (single-page forms):**
- Call `read_page(tabId, filter="interactive")` to get all fields at once

**For Workday (multi-step wizard):**
- Scan the current page by scrolling top-to-bottom, calling `read_page` at each viewport position
- Collect all field labels, types, and whether they're required
- Note: you'll scan each wizard page as you reach it (see Step 7)

**For each field found**, record:
- Field label
- Field type (text, dropdown, radio, checkbox, file upload)
- Whether it's required
- The element ref for later filling

### Step 6: Propose Answers and Get Approval

Generate a proposed answer for every field using this priority:
1. **Application data** — match from `application-data.md` per the Field Matching Reference below
2. **Reasonable defaults** — for common fields not in application data:
   - Legal First/Last Name → same as First/Last Name
   - Electronic signature → full name
   - Arbitration/terms agreements, interview process acknowledgments, AI transcription consent, privacy policy: do NOT tick (rule 2). List them under "Left for you" below.
   - Contract/temp work questions → "No" (unless application data says otherwise)
3. **Custom Answers** — check the "Custom Answers" section of `application-data.md` for previously cached answers
4. **Best guess** — for any remaining fields, generate a reasonable answer based on the field label and job context
5. **Cannot determine** — only if truly ambiguous and no reasonable default exists

**Open-ended answers get humanized before you present the plan.** Open-ended answers are the free-text and behavioral questions ("Why do you want to work here?", "Describe a time when...", "Anything else we should know?"). Everything else above is a fact and is never humanized.

1. Draft ALL the open-ended answers for this job first. Reuse a cached "Custom Answers" entry only word for word, and only if it was humanized and recorded before; otherwise treat it as a new draft.
2. Run the full humanizer skill (all 25 patterns, not a light pass) over the whole set together: ONE humanizer pass for the job, not one per field.
3. Make ONE `record_humanized` call with `texts` holding the final text of every answer, exactly as it will be typed. Answers of any length go in the batch. The form hook blocks any answer of 20 or more words that is not recorded, so the recorded batch is also what lets `form_input` through; the hook is a backstop, not the rule. Do not get around it by splitting an answer or by typing it through `javascript_tool` or any other tool.
4. If the user explicitly tells you to skip the humanizer for these answers, call `record_humanized` with `skippedByUser` set to what they said and tell them it was skipped. Never skip on your own judgment.
5. If the user changes the wording of an answer in the approval below, run the humanizer on the changed answers once more and record them again before filling. Changing a fact (a date, a name) needs no pass.

Present ONE consolidated summary to the user:

```
Here's my plan for the [Company] application:

**Auto-fill from your data:**
- First Name: Jane
- Last Name: Doe
- Email: jane@example.com
- Phone: 555-0123
- LinkedIn: https://linkedin.com/in/janedoe
...

**Proposed answers (please review):**
- Legal First Name: Jane (same as first name)
- Electronic signature: Jane Doe
- Contract work: No
- [Any other non-obvious fields]: [proposed answer]

**Needs your input:**
- [Only truly ambiguous fields, if any]

**Open-ended answers (humanized and recorded):**
- [Question]: [final text]

**Left for you (I will not tick these):**
- [Privacy policy / consent / arbitration / acknowledgement boxes found on the form]

**Manual upload needed:**
- Resume: [file path]
- Cover letter: [file path] (if applicable)

Approve and I'll fill everything in. Or tell me what to change.
```

**Key principle:** Ask once, fill once. Do not interrupt with per-field questions. The only user interaction should be this single approval. With several jobs, present each job's plan as soon as it is ready and keep working on the others while you wait (rule 3).

After the user approves (with any edits), cache any new answers in `DATA_DIR/application-data.md` under a "Custom Answers" section so they're reused on future applications.

### Step 7: Fill Form

After approval, fill everything in one pass.

**Delegate to the subagent.** Invoke `scripts/fill-page.md` with:
- ATS type (lever/greenhouse/workday/unknown)
- The approved field→value mapping (all answers, not just application data). Leave out every privacy and consent box: the subagent must not tick them.
- Tab ID
- File paths for resume and cover letter uploads

The subagent fills all fields on the current page, then returns what was filled and what remains.

**For multi-page forms (Workday):**
1. Fill current page → click "Save and Continue"
2. If validation errors: read the errors, fix the fields, retry. If the only blocker is a consent or privacy box that must be ticked to continue, do not tick it: park the job (rule 4), tell the user which box to tick, and continue from that page once they say so.
3. On the new page: scan fields (Step 5 logic), match against the approved answers, fill, advance
4. Repeat until reaching the review page

**File upload handling:**
MCP tools can only upload images via `upload_image`. For PDF/DOCX resume and cover letter uploads, tell the user the file path and ask them to upload manually. This is a known limitation — include the path in the Step 6 summary so the user can upload while reviewing.

### Step 8: Stop at the Review Page

When a review/confirmation page is reached or all fields on a single-page form are filled:

1. Take a screenshot
2. Confirm everything looks correct
3. **Stop.** Never click Submit, Send or anything that sends the application (rule 1). Tell the user the application is ready on the review page in their Chrome, list the boxes left for them (rule 2) and any file they must upload by hand, and ask them to submit it themselves.

### Step 9: Hand Over

The user submits. When they tell you it is submitted, run the submitted skill (`/jobhunt:submitted`): it records the application, starts the campaign, and writes the application log. Do not write the "submitted" log yourself and do not guess that a form was submitted.

If the user decides not to submit, create `DATA_DIR/jobs/[company-slug]-[date]/applied.md` with `Status: Draft (not submitted)` and the date, and say so.

Present to user:

```
[Role] at [Company] is filled in up to the review page. Left for you: [boxes, uploads].
Parked: [jobs and what each needs]   (if any)

Next: submit it yourself, then tell me "submitted" and I will log it.
      /jobhunt:apply [next-job-url] (apply to another job)
      /jobhunt:search (find more jobs)
```

---

## Field Matching Reference

Match form field labels (case-insensitive, fuzzy) to application data:

| Label pattern | Data source | Input method |
|---------------|-------------|--------------|
| `first name` | Personal.FirstName | form_input / type |
| `last name` | Personal.LastName | form_input / type |
| `full name` | Personal.FirstName + LastName | form_input / type |
| `email` | Personal.Email | form_input / type |
| `phone` | Personal.Phone | form_input / type |
| `city`, `location`, `current location` | Personal.City | form_input / type / combobox |
| `country` | Personal.Country | dropdown selection |
| `linkedin` | Profiles.LinkedIn | form_input / type |
| `github` | Profiles.GitHub | form_input / type |
| `portfolio`, `website` | Profiles.Portfolio | form_input / type |
| `resume`, `cv` | File upload: resume PDF | file upload |
| `cover letter` | File upload: cover letter | file upload |
| `how did you hear` | StandardAnswers.HowHeard | dropdown: "Job Board" |
| `previously worked` | StandardAnswers.PreviouslyWorked | radio/checkbox: "No" |
| `authorized to work`, `work authorization` | StandardAnswers.WorkAuth | radio/dropdown |
| `sponsorship` | StandardAnswers.Sponsorship | radio/dropdown |
| `gender` | EEO.Gender | dropdown: "Decline" |
| `race`, `ethnicity` | EEO.Race | dropdown: "Decline" |
| `veteran` | EEO.Veteran | dropdown/radio: decline option |
| `disability` | EEO.Disability | dropdown/radio: decline option |

**Unrecognized fields**: Check if required. If required, ask the user. If optional, skip. Cache user answers in `DATA_DIR/application-data.md` under "Custom Answers" for reuse.

---

## ATS-Specific Interaction Notes

**Lever**: `form_input` with value or text works directly for all field types including dropdowns.

**Greenhouse**: `form_input` with value works after navigating to the direct form URL (outside the iframe).

**Workday**:
- `read_page(filter="interactive")` only returns viewport-visible elements. Must scroll top-to-bottom, calling `read_page` at each scroll position.
- Radio buttons are NOT returned by `read_page` — use `find` tool or `computer` click at coordinates.
- Dropdowns are `button` elements that open popup panels. Click the button → use `find` or `read_page` to locate options → click the option. For hierarchical dropdowns (like "How Did You Hear"), search within the popup using the Search textbox.

---

## Response Format

Structure user-facing output with these sections:

1. **Application Status** — what was filled, what was skipped, the boxes and uploads left for the user, parked jobs; never a claim that it was submitted
2. **Files Saved** — paths to any saved application logs
3. **Next Steps** — suggest cover letter if missing, or next job search

---

## Permissions Required

Add to `~/.claude/settings.json`:

```json
{
  "permissions": {
    "allow": [
      "Read(~/.claude/skills/**)",
      "Read(~/.jobhunt/**)",
      "Write(~/.jobhunt/**)",
      "Edit(~/.jobhunt/**)",
      "mcp__claude-in-chrome__*"
    ]
  }
}
```

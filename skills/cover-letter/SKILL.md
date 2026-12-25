---
name: cover-letter
description: Write a tailored cover letter for a specific job posting
argument-hint: "job URL, or 'last' to use the most recent job"
---

# Cover Letter Skill

> **Priority hierarchy**: See `skills/shared/references/priority-hierarchy.md` for conflict resolution.

Write natural, persuasive cover letters that sound like a real professional wrote them.

## Data Directory

Resolve the data directory using `skills/shared/references/data-directory.md`.

## Prerequisites

The base cover letter is a near-empty LaTeX template. At setup, register the TEMPLATE once as a source:

```
jobhunt humanize register-source <base-letter.tex>
```

(`jobhunt` is defined in `skills/shared/references/humanizer-gate.md`.) If the user changes the template, register it again. Never register a file that holds a body you wrote.

---

## Workflow

### Step 0: Check Prerequisites

Resolve the data directory, then check prerequisites per `skills/shared/references/prerequisites.md`. Resume is required; profile is recommended but not blocking.

### Step 1: Get Job Details

**If `$ARGUMENTS` is "last" or empty:**
- Check `DATA_DIR/jobs/` for the most recently modified folder
- If found, read `posting.md` and `resume.md` from that folder
- Confirm with the user which job this is for
- If no job folders exist, ask the user for a job URL

**If `$ARGUMENTS` is a URL:**
- Check if a job folder already exists for this company in `DATA_DIR/jobs/`
- If yes, read the existing `posting.md` and `resume.md`
- If no, use Claude in Chrome MCP tools to fetch the job posting per `skills/shared/references/browser-setup.md`
- Save the posting to `DATA_DIR/jobs/[company-slug]-[date]/posting.md` if not already saved

If the page can't be loaded, ask the user to paste the job description directly.

**HARD GATE: job description saved.** Before Step 2, run `skills/shared/references/job-description-gate.md` for this job. The posting text must be stored on the job (`save_job_description`) and confirmed by `get_job`. If the gate fails, stop; never write a cover letter without the posting.

### Step 2: Gather Materials

For the target job folder, check what exists:
- `posting.md` - the job description (required)
- `resume.md` - a tailored resume (optional, improves quality significantly)

If no tailored resume exists, use the original resume and work history profile directly.

### Step 3: Write the Cover Letter

Follow the framework in `scripts/write-cover-letter.md`. Use:
- The work history profile (or original resume if no profile)
- The tailored resume for this role (if available)
- The job posting

The cover letter must:
- Be 250-350 words
- Start with "Dear Hiring Manager,"
- End with "Regards, [Name]"
- Use ONLY hyphens, never em dashes
- Sound like a real human wrote it
- Never fabricate or exaggerate any detail
- Connect 2-3 specific, measurable achievements to the employer's needs

Write the **body** (the paragraphs the letter is about) into its own file, `DATA_DIR/jobs/[company-slug]-[date]/cover-letter-body.tex`, as plain paragraphs separated by blank lines, with LaTeX specials already escaped (`\&`, `\%`) so the text can later be inserted without any change. The greeting, the closing and the name are not part of the body; with a LaTeX base letter they come from the base letter, so the start and end rules above apply to the assembled letter.

### Step 3b: Humanize and Record the Body (MANDATORY gate)

Follow `skills/shared/references/humanizer-gate.md` steps 1 and 2 for `DATA_DIR/jobs/[folder]/cover-letter-body.tex`. Any body wording changed after recording goes back through this step.

### Step 3c: Build the Letter and Compile

Fill in the placeholders only after the body is recorded.

1. Copy the user's base letter template (`DATA_DIR/cover-letter/base-letter.tex`, registered as a source during setup) to `DATA_DIR/jobs/[folder]/cover-letter.tex`.
2. Insert the body exactly as recorded, inline (no `\input` or `\include`).
3. Fill in the placeholders (name, company, role, date). These are fill-ins, not prose, and need no second humanizer pass.
4. Write only the filled-in lines to `DATA_DIR/jobs/[folder]/fills.tex`: every whole line of the letter that holds a filled-in value (the greeting with the company, the role line, the closing with the name), copied exactly, each as its own paragraph, with no body prose. Then run `jobhunt humanize register-source DATA_DIR/jobs/[folder]/fills.tex`.
5. Compile as in the gate file, with `DATA_DIR/jobs/[folder]/cover-letter.tex` and the name `Firstname_Lastname_Cover_Letter.pdf`.

A user without LaTeX who has a plain base letter follows the same steps with `cover-letter.md`; the compile step is skipped.

### Step 4: Present and Save

Save to `DATA_DIR/jobs/[company-slug]-[date]/cover-letter.tex` (`cover-letter.md` if the user has no LaTeX base letter), after Steps 3b and 3c.

Present the cover letter to the user with:
- The full text
- A brief note on which achievements were highlighted and why
- The file path where it's saved

Offer to adjust tone or emphasis.

### Step 5: Iterate

Ask if the user wants to adjust:
- Tone (more formal, more casual, more technical)
- Which achievements to highlight
- Specific phrasing
- Length

Apply changes to the body file and re-save. Changed body wording goes back through Step 3b (full humanizer, record) and then Step 3c; changing a name, company or role placeholder does not.

---

Permissions: `skills/shared/references/permissions.md`.

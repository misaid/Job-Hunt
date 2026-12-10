---
name: cover-letter
description: Write a tailored cover letter for a specific job posting
argument-hint: "job URL, or 'last' to use the most recent job"
---

# Cover Letter Skill

> **Priority hierarchy**: See `skills/shared/references/priority-hierarchy.md` for conflict resolution.

Write natural, persuasive cover letters that sound like a real professional wrote them.

## Quick Start

- `/jobhunt:cover-letter` - Start the flow (will ask for a job URL)
- `/jobhunt:cover-letter https://...` - Write a cover letter for a specific job posting
- `/jobhunt:cover-letter last` - Write a cover letter for the most recent job

## File Structure

```
scripts/
  write-cover-letter.md       # Cover letter writing agent prompt
  compile-latex.sh            # Humanizer check, then pdflatex (refuses if the check fails)
```

## Data Directory

Resolve the data directory using `skills/shared/references/data-directory.md`.

## Prerequisites

The base cover letter is a near-empty LaTeX template. At setup, register the TEMPLATE once as a source:

```
jobhunt humanize register-source <base-letter.tex>
```

(`jobhunt` means `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js"` when it is not on `PATH`.) If the user changes the template, register it again. Never register a file that holds a body you wrote.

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

1. **Run the full humanizer skill once** over the body file. It is the full humanizer, all 25 patterns, not a light pass. One pass covers the whole body; do not run it again per paragraph or after later steps.
2. **Record it:** `jobhunt humanize record DATA_DIR/jobs/[folder]/cover-letter-body.tex` (`jobhunt` means `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js"` when it is not on `PATH`). Record the final wording; any later wording change needs another pass.
3. **If the user explicitly says to skip the humanizer**, record with `jobhunt humanize record <file> --skipped-by-user "<what the user said>"` and tell the user plainly that it was skipped. Never skip on your own judgment.

### Step 3c: Build the Letter and Compile

Placeholders are filled in only after the body is recorded. With the body recorded, work on the base letter:

1. Copy the user's base letter template (`DATA_DIR/cover-letter/base-letter.tex`, registered as a source during setup, see Prerequisites) to `DATA_DIR/jobs/[folder]/cover-letter.tex`.
2. Insert the body exactly as recorded, with no edits. Inline it; do not use `\input` or `\include` for the body, because the check reads only the file it is given.
3. Fill in the placeholders (name, company, role and similar). These are fill-ins, not prose: they get no humanizer pass, and the letter needs no second pass.
4. Write ONLY the filled-in lines to a small file, `DATA_DIR/jobs/[folder]/fills.tex`: every whole line of the letter that holds one of the values filled into the template (name, company, role, date), such as the greeting with the company, the role line and the closing with the name, copied exactly as it appears in the letter, each as its own paragraph, with NO body prose in it. Then run `jobhunt humanize register-source DATA_DIR/jobs/[folder]/fills.tex`.
5. Compile: `"${CLAUDE_PLUGIN_ROOT}/skills/cover-letter/scripts/compile-latex.sh" DATA_DIR/jobs/[folder]/cover-letter.tex Firstname_Lastname_Cover_Letter.pdf`, with the first and last name from the user's profile (no spaces, accents removed, for example `Jane_Doe_Cover_Letter.pdf`). The script runs `jobhunt humanize check` first and exits 1 without compiling if any text was not recorded or registered.

**Never run `register-source` (or `record`) on a file that contains body prose to get past a failed check.** A failed check means go back and humanize the failing text, or ask the user whether to skip the humanizer. If you touched any body wording after recording, return to Step 3b.

**How the ledger reads LaTeX.** It works on the raw text of the file: the whole file, each blank-line paragraph, and each line (an `\item` marker is stripped). Lines under 20 characters (`\begin{document}`, `\closing{Regards,}`) are ignored. Keep each body paragraph on one line or leave it exactly as recorded; any rewording after recording makes the check fail on purpose. A user without LaTeX who has a plain base letter follows the same steps with `cover-letter.md`, and the compile step is skipped.

### Step 4: Present and Save

Save to `DATA_DIR/jobs/[company-slug]-[date]/cover-letter.tex` (`cover-letter.md` if the user has no LaTeX base letter), after Steps 3b and 3c.

Present the cover letter to the user with:
- The full text
- A brief note on which achievements were highlighted and why
- The file path where it's saved

### Step 5: Iterate

Ask if the user wants to adjust:
- Tone (more formal, more casual, more technical)
- Which achievements to highlight
- Specific phrasing
- Length

Apply changes to the body file and re-save. Changed body wording goes back through Step 3b (full humanizer, record) and then Step 3c; changing a name, company or role placeholder does not.

---

## Response Format

Structure user-facing output with these sections:

1. **Cover Letter** — the full cover letter text
2. **Writing Notes** — which achievements were highlighted and why, any tradeoffs made
3. **What's Next** — suggest iterating on tone/emphasis, or using other skills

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

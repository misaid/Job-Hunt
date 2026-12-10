---
name: tailor-resume
description: Tailor your resume for a specific job posting
argument-hint: "job URL"
---

# Resume Tailoring Skill

> **Priority hierarchy**: See `skills/shared/references/priority-hierarchy.md` for conflict resolution.

Create compelling, tailored resumes that make it obvious you're the right candidate for a specific job.

## Quick Start

- `/jobhunt:tailor-resume` - Start the flow (will ask for a job URL)
- `/jobhunt:tailor-resume https://...` - Tailor resume for a specific job posting

## File Structure

```
scripts/
  tailor-resume.md        # Resume tailoring subagent prompt
  compile-latex.sh        # Humanizer check, then pdflatex (refuses if the check fails)
```

The profile template is at `skills/shared/templates/profile.md`.

## Data Directory

Resolve the data directory using `skills/shared/references/data-directory.md`.

## Prerequisites

Resumes are a collection of LaTeX variants, one per kind of role. Setup registers every variant as a source, so an unedited variant already counts as fine:

```
jobhunt humanize register-source <variant1.tex> <variant2.tex> ...
```

(`jobhunt` here means `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js"` when the command is not on `PATH`.) If a variant is added or replaced later, register it the same way. `register-source` is for the user's own variants and templates only, never for text you wrote. A user without LaTeX who gave a plain resume file follows the same flow with that file; only the compile step is skipped.

---

## Workflow

### Step 0: Check Prerequisites

Resolve the data directory, then check prerequisites per `skills/shared/references/prerequisites.md`. Resume is required; profile is strongly recommended. If the user proceeds without a profile, set a flag to present all assumptions for verification (see Step 3a below).

If `$ARGUMENTS` is a URL, continue to Step 1.
Otherwise, ask for a job URL.

### Step 1: Get Job Details

Accept a job URL from the user (from `$ARGUMENTS` or by asking).

Use Claude in Chrome MCP tools to fetch the job posting per `skills/shared/references/browser-setup.md`.

Parse and extract:
- **Job title** and level (IC vs. manager, seniority)
- **Company** name and what they do
- **Responsibilities** - what the job actually involves day-to-day
- **Requirements** - must-have qualifications
- **Nice-to-haves** - preferred qualifications
- **Keywords** - industry terms, tools, methodologies mentioned
- **Team context** - who they report to, team size, cross-functional partners
- **Company stage/size** indicators

**Create a job folder** at `DATA_DIR/jobs/[company-slug]-[date]/` and save the parsed job posting to `posting.md`.

If the page can't be loaded or parsed, ask the user to paste the job description directly.

**HARD GATE: job description saved.** Before Step 2, run `skills/shared/references/job-description-gate.md` for this job. The posting text must be stored on the job (`save_job_description`) and confirmed by `get_job`. If the gate fails, stop; never tailor from the title or from memory of similar roles.

### Step 2: Analyze Match

Before writing, map the candidate's experience to the job:

1. **Level match**: Confirm the candidate's experience level matches the role. A VP-level candidate applying for a Director role should lean on strategic impact. A Director applying for VP should emphasize scope and leadership growth.

2. **Requirement mapping**: For each job requirement, identify the strongest evidence from the work history profile:
   - Direct experience ("Led SEO strategy" → job asks for SEO experience)
   - Analogous experience ("Scaled marketplace from 1M to 10M users" → job asks for growth experience)
   - Transferable skills ("Managed 30-person team" → job asks for leadership)

3. **Gap identification**: Note any requirements where the candidate has no clear match. These should NOT be fabricated - instead, find adjacent experience that demonstrates capability.

4. **Keyword alignment**: Identify the job posting's language and terminology to mirror in the resume.

5. **Compelling narrative**: Determine the 2-3 sentence story of why this person is the obvious choice. What's the throughline?

### Step 3: Generate Tailored Resume

Create the tailored resume following these principles:

**Structure:**
- **Header**: Name, contact info, LinkedIn (same as original)
- **Summary/Profile**: 2-3 sentences positioning the candidate specifically for THIS role. Not generic - reference the company and role context directly.
- **Experience**: All roles from the resume, but with bullet points rewritten, reordered, and selectively emphasized
- **Skills**: Reorganized to lead with what the job asks for
- **Education**: Same as original

**Bullet point principles:**
- Lead each role with the bullets most relevant to the target job
- Rewrite bullets to mirror the job posting's language where authentic
- Include metrics and quantified impact (from work history profile)
- Remove or de-emphasize bullets that aren't relevant to this specific role
- Add bullets from the work history profile that weren't on the original resume but ARE relevant to this job
- Each bullet should start with a strong action verb
- Each bullet should show: what you did → how you did it → what the impact was

**Level-matching:**
- For executive roles: emphasize strategy, P&L ownership, board interaction, team building, cross-functional leadership
- For director roles: emphasize program ownership, team management, operational excellence, stakeholder management
- For IC roles: emphasize hands-on execution, technical depth, individual contributions, collaboration

**Writing rules (CRITICAL — target Flesch score above 90):**
- Write like a sharp executive, not a language model. Short sentences. Plain words.
- Every sentence gets one idea. If a sentence has "and" connecting two unrelated clauses, split it.
- Never use emdashes. Use commas, periods, colons, semicolons, or parentheses instead.
- Vary sentence structure. Not every bullet should follow the exact same pattern.
- No preamble clauses. Bad: "Leveraging deep expertise in marketplace dynamics, led..." Good: "Led..."
- No stacking adjectives. Bad: "cross-functional, data-driven, customer-centric approach". Pick one.
- No filler phrases: "demonstrating ability to", "showcasing expertise in", "with a track record of", "needed to drive", "spanning", "leveraging", "utilizing"
- No compound noun piles: "AI-driven product opportunity identification and execution" — just say what you did
- Summaries must be 2-3 SHORT sentences. Each sentence under 20 words. No run-on sentences connecting multiple capabilities with commas and "and".

**Strict accuracy rules (CRITICAL):**
- ONLY use information explicitly stated on the resume or in the work history profile
- NEVER assume business model (B2B vs B2C), revenue type, or company stage unless stated
- NEVER infer scope beyond what's written (e.g., don't add "P&L ownership" if resume says "revenue targets")
- NEVER add responsibilities, skills, or functional areas the candidate didn't mention
- NEVER assume cross-functional partnerships that aren't listed
- When the resume is ambiguous, use conservative language or omit the detail entirely
- If you need to frame experience differently for the target role, only reframe what IS there, never invent what ISN'T

**What NOT to do:**
- Don't fabricate experience or skills the candidate doesn't have
- Don't use generic buzzwords that aren't backed by specific experience
- Don't make the resume longer than 2 pages
- Don't change job titles or dates
- Don't remove roles (gaps look suspicious)
- Don't assume anything about the candidate's business, scope, or responsibilities that isn't explicitly documented

### Step 3b: Critique and Rewrite (MANDATORY — do this before presenting)

Before showing the resume to the user, review every line and fix AI-sounding writing. Go sentence by sentence and ask:

1. **Is this sentence doing too much?** If it has more than one comma-separated clause, split it into separate sentences or bullet points.
2. **Would a real person say this?** Read it out loud. If it sounds like a LinkedIn post or a ChatGPT response, rewrite it.
3. **Is there filler?** Cut any phrase that doesn't add information. "Demonstrating ability to identify and execute on AI-driven product opportunities from ideation through production" → "Built an AI product from idea to production."
4. **Are there stacked buzzwords?** "Cross-functional, data-driven, customer-centric leadership" → pick the one that matters for this job and give a concrete example.
5. **Is the summary under control?** Max 3 sentences. Each under 20 words. No sentence should list more than 2 things.

**Common AI patterns to kill:**
- "I combine X with Y, Z, and the W needed to..." → Split into separate statements
- "...demonstrating [abstract quality]" → Delete or replace with the actual result
- "...spanning [long list]" → Pick the most relevant 1-2 items
- "Led [action], [action], and [action] across [scope]" → One action per bullet
- Any bullet over 2 lines is probably trying to do too much — split it
- Gerund clauses tacked onto the end: "...delivering X while maintaining Y" → Two sentences

**Test:** After rewriting, re-read the summary and first 3 bullets. If any sentence takes more than one breath to read out loud, it's too long. Shorten it.

### Step 3a: Verify Assumptions (if no profile exists)

If no work history profile was available, present the user with a list of every assumption made:

```
Before we finalize, here are the assumptions I made. Please correct
any that are wrong:

1. [Company] - I assumed [X]. Is that right?
2. [Role scope] - I described your scope as [Y]. Accurate?
3. [Business model] - I framed this as [Z]. Correct?
...
```

Wait for the user to verify or correct before finalizing. Apply all corrections to the resume AND save them to `DATA_DIR/profile.md` so they persist.

### Step 3c: Humanize, Record, Compile (MANDATORY gate)

Pick the closest registered variant for the role (the files are in `DATA_DIR/resume/variants/`, and `DATA_DIR/resume/variants.md` says what each is for) and copy it to `DATA_DIR/jobs/[company-slug]-[date]/resume.tex`. Edit only the prose that needs tailoring: the summary, bullet wording, skill emphasis. Then:

1. **Run the full humanizer skill once** over all the edited prose together (one pass for the whole resume, not one per bullet). It is the full humanizer, all 25 patterns, not a light pass and not the Step 3b self-critique alone. Step 3b is a drafting aid; it does not count.
2. **Record it:** `jobhunt humanize record DATA_DIR/jobs/[folder]/resume.tex`, after the final wording is in the file. Any later wording change needs another pass and another record.
3. **Compile:** `"${CLAUDE_PLUGIN_ROOT}/skills/tailor-resume/scripts/compile-latex.sh" DATA_DIR/jobs/[folder]/resume.tex Firstname_Lastname_Resume.pdf`, with the first and last name from the user's profile (no spaces, accents removed, for example `Jane_Doe_Resume.pdf`). Every resume PDF uses this name; never `resume.pdf` or a name with the company or a version in it. The script runs `jobhunt humanize check` first and exits 1 without compiling if the check fails. Do not work around a failure; humanize and record the failing text, then compile again.

Exempt from the humanizer: facts (names, dates, employers, titles, degrees, contact details), placeholders, choosing a variant, and recompiling with no wording change. If only a fact changed (a date, a title, a contact detail) and no prose was touched, write ONLY the changed fact line into a tiny file (for example `fact.tex`) and run `jobhunt humanize register-source fact.tex`. Never run `register-source` (or `record`) on the whole resume, or on any file that contains reworded prose, to get past a failed check. A failed check means go back and humanize the failing text, or ask the user whether to skip.

**Keep all prose in the named file.** Do not move bullets or summary text into `\input` or `\include` files: the check reads only the file it is given, so inline everything.

**How the ledger reads LaTeX.** It works on the raw text of the file: the whole file, each blank-line paragraph, and each line with its `\item` marker stripped. Lines under 20 characters (`\begin{itemize}`, `\section{Skills}`) are ignored. Longer lines must match something recorded or registered, character for character apart from whitespace and curly quotes. So:
- Put each `\item` on one line; do not hard-wrap bullets.
- Humanize the words, never the markup. Keep commands, braces, `\&`, `\%` and macros as they were, and keep the file compiling.
- Untouched lines come from the registered variant and pass. Edited lines pass because `record` stores every line of the final file.

**If the user explicitly says to skip the humanizer**, record with `jobhunt humanize record <file> --skipped-by-user "<what the user said>"` and tell the user plainly that the humanizer was skipped for this resume. Never skip on your own judgment.

### Step 3d: Save and Present

Only after Step 3c has passed, present the tailored resume. It lives at `DATA_DIR/jobs/[company-slug]-[date]/resume.tex` (`resume.md` if the user has no LaTeX variants).

Present the resume to the user with a brief explanation:

```
Here's your tailored resume for [Role] at [Company].

**Key changes I made:**
- [What was reordered/emphasized and why]
- [What bullets were rewritten and why]
- [What was added from your work history]

**The narrative:** [2-3 sentence pitch for why you're the right person]

The resume is saved to: DATA_DIR/jobs/[folder]/resume.tex
```

### Step 4: Iterate

Ask if the user wants to adjust anything:
- Tone (more technical, more strategic, more metrics-heavy)
- Emphasis (highlight certain roles or skills more)
- Length (condense to 1 page, expand detail in certain areas)
- Specific bullet points to rephrase

Apply changes and re-save. Any change to wording goes back through Step 3c (full humanizer, record, compile); a change to a fact does not need a new humanizer pass.

### Step 5: Update Profile (ALWAYS)

**Every time the user corrects a factual detail**, update `DATA_DIR/profile.md` immediately:
- Business model corrections (e.g., "Acme is B2C, not B2B")
- Scope corrections (e.g., "I had revenue targets, not P&L ownership")
- Responsibility corrections (e.g., "I didn't manage candidate workflows")
- Any other clarification about roles, teams, or accomplishments

This prevents the same mistakes on future resumes. If the profile is still a blank template, create a new one with whatever the user has told you so far. Use the structure from `skills/shared/templates/profile.md` but fill in only what you know for certain.

---

## Response Format

Structure user-facing output with these sections:

1. **Tailored Resume** — the full resume text
2. **Tailoring Notes** — key changes made (reordered bullets, rewritten sections, added content from profile) and the narrative pitch
3. **What's Next** — suggest iterating on tone/emphasis, or writing a cover letter with `/jobhunt:cover-letter`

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

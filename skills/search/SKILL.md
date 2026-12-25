---
name: search
description: Search for jobs. Use when the user says "search for backend developer jobs in Edmonton and Calgary", "search for IT support jobs", "find me jobs", or names one or more job titles and locations. Searches every available source, fit-scores and ranks the results, then asks per job whether to apply now, start a campaign first, or skip.
argument-hint: "job titles and locations, e.g. backend developer in Edmonton and Calgary"
---

# Job Search Skill

> **Priority hierarchy**: See `skills/shared/references/priority-hierarchy.md` for conflict resolution.

Turns a plain request into a ranked job list. It reads only: it never applies, never saves a job on a job board, and sends nothing.

## Quick Start

- `/jobhunt:search backend developer in Edmonton and Calgary`
- `/jobhunt:search IT support, systems administrator in Calgary`
- `/jobhunt:search` - use the target roles and locations from `preferences.md`

One request may name several job titles and several locations. Search every title / location pairing (for two titles and two locations that is four searches per source). If the request would be more than six pairings per source, say so and ask which to keep.

## File Structure

```
scripts/
  evaluate-jobs.md     # Subagent for parallel job evaluation
assets/
  templates/           # Format templates (committed)
```

## Data Directory

Resolve the data directory using `skills/shared/references/data-directory.md`. If it does not exist, run the setup skill inline first (`/jobhunt:setup`), then continue with this request.

---

## Sources

Only the sources that are available run. Check each one before searching and never block on a missing source: run the others and report the gap at the end.

| Source | Tool | Browser | Unavailable when |
|---|---|---|---|
| Indeed search | the Indeed connector: `mcp__claude_ai_Indeed__search_jobs` for results, `mcp__claude_ai_Indeed__get_job_details` for a description | none (a claude.ai connector) | those tools are not in this session: the connector is not enabled |
| Indeed "Jobs for you" feed | Claude in Chrome: open Indeed's signed-in home page in your own tab and read the "Jobs for you" feed | the user's own Chrome; read-only browsing, in a tab you opened | Claude in Chrome is not connected, or Indeed is not signed in |
| hiring.cafe | Claude in Chrome: search hiring.cafe in your own tab | the user's own Chrome; read-only browsing, in a tab you opened | Claude in Chrome is not connected |
| LinkedIn | `search_jobs` (`keywords`, `location`, optional `limit`), run by the service | the service's owned Chrome tab, queued behind other LinkedIn work; the deprecated headless fallback is used only when explicitly selected | `auth_status` returns `valid: false`, the owned tab is not Ready, or the jobhunt service is not reachable |

Rules for the Chrome sources:
- Start with the browser setup in `skills/shared/references/browser-setup.md`: look at the open tabs, then open a NEW tab and work only there. Never touch, reuse or close the user's other tabs. Close your own tabs when done.
- Read-only: look at listings, never click Apply, Save, Easy Apply or any button that changes something on the site, and never sign in or create an account.
- If Claude in Chrome reports the extension is not connected, do not retry. Mark every Chrome source skipped and carry on.

Keep a list while you go: each skipped source with its reason. The final message must show it, for example:

> Skipped hiring.cafe: Claude in Chrome is not connected.
> Skipped Indeed (connector): the Indeed connector is not enabled in this session. Turn it on in your claude.ai connector settings.
> Skipped LinkedIn: the LinkedIn session is not valid. To sign in again run `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service stop`, then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" login` (a visible browser window opens on the user's screen, so it needs a display; the user signs in to LinkedIn and the command exits by itself, printing "Session stored."), then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service start` (the service must be stopped while `login` runs).

If every source is skipped, say so plainly with the reasons; there is nothing to rank.

---

## Workflow

### Step 0: Check Prerequisites

Resolve the data directory, then check prerequisites per `skills/shared/references/prerequisites.md`. Resume and preferences are both required. `score_job_fit` also needs the saved profile: if it fails with `PROFILE_MISSING`, run the setup skill's profile step (`save_my_profile`) first.

### Step 1: Load Context

Read these files:
- `DATA_DIR/resume/` (`variants.md` and the variant files, or the single plain resume: the candidate profile)
- `DATA_DIR/preferences.md` (preferences, including the order of target roles)
- `DATA_DIR/job-history.md` (to avoid duplicates)
- `DATA_DIR/linkedin-contacts.csv` (if it exists, for network matching)

Extract the titles and locations from `$ARGUMENTS`, or from the target roles and location in preferences. The order in which the user lists target roles in `preferences.md` is their preference order (the first role is the one they want most).

### Step 2: Check Sources

Work out which sources are available (see the table above) and which are skipped, with the reason for each skip. Call `auth_status` once for LinkedIn.

### Step 3: Search

For every available source, run every title / location pairing.

**Indeed connector**: call the connector's search tool for each pairing; use its job details tool for the description of a job you will score.

**Claude in Chrome sources (hiring.cafe, Indeed "Jobs for you")**: navigate in your own tab, enter the query and apply relevant filters (date posted, location).

**Extracting results - IMPORTANT:** Do NOT use `get_page_text` on hiring.cafe, Indeed or any large listing page. It returns the whole page and will blow out the context window. Pull only structured rows with `javascript_tool`:

```javascript
Array.from(document.querySelectorAll('[class*="job"], [class*="listing"], [class*="card"], tr, [role="listitem"]'))
  .slice(0, 50)
  .map(el => el.innerText.trim())
  .filter(t => t.length > 20 && t.length < 500)
  .join('\n---\n')
```

If that selector does not match, take a screenshot to understand the page, then write a targeted selector. The goal is the listing rows only (title, company, location, salary, link). Fallback: `read_page`, never `get_page_text`.

**LinkedIn**: call `search_jobs` with `keywords` and `location` for each pairing. Write the place in full ("Edmonton, Alberta", "Calgary, Alberta"): the tool resolves it to LinkedIn's own place and returns it as `searchedLocation`. Check that `searchedLocation` is the place the user meant, and say it in the results ("LinkedIn, Edmonton, Alberta, Canada"). If it is not, search again with a fuller name; never keep results for the wrong city. If the tool errors because LinkedIn does not know the place, retry once with "City, Province, Country" and otherwise list LinkedIn as skipped with that reason. It already limits results to the last 7 days (LinkedIn no longer sorts by most recent), so do not add a date filter yourself; pass `postedWithinDays` only when the user asks for another window. The result also reports `droppedStale` (older postings it left out) and `undated` (kept postings whose age could not be read): mention `undated` when it is not zero. It stores what it finds and returns `jobs` with their `id` values, so these jobs need no `save_discovered_job`. They arrive without a description: call `save_job_description` with the `jobId` for the ones you shortlist (it fetches the posting from the job's URL).

Hiring.cafe is only a search tool. Never show hiring.cafe links to the user: resolve the direct employer URL for the jobs you present (Step 6).

### Step 4: Merge, De-duplicate and Save

1. Merge the results of all sources and pairings. Drop jobs whose company, title and location (or URL) already appear in `DATA_DIR/job-history.md`.
2. For each job from Indeed or hiring.cafe, call `save_discovered_job` with `source` (`indeed`, `hiringcafe` or `other`), `title`, `company`, `location` (when known), `workplaceType` (`on_site`, `remote`, `hybrid` or `unknown`), `url`, `postedAt` and `description` (the posting text, whenever you have read it, so the dashboard can show it). It returns `{ job, created }` and is safe to call repeatedly: the same job found on another source, or already stored by `search_jobs`, comes back with `created: false`. Use `job.id` as the `jobId` from here on. Jobs from `search_jobs` already have one.
3. De-duplicate across sources by `job.id`: one row per job, keeping every source it was found on.
4. If a stored job's `job.status` is not `new` (it is already `campaign_started`, `applied` or further along), leave it out of the new list and mention it in one line ("already in your pipeline").

### Step 5: Score

For each remaining job call `score_job_fit` with `jobId`, passing the `description` when known (the Indeed connector's job details, or the posting text you read in Chrome). It returns `{ job, fit }`; use `fit.total` (0 to 100) as the score. `fit.partial` is `true` when no description was given, so the score is title and location only: say so in the row ("title only") rather than hiding it. Also apply the dealbreakers and must-haves from `preferences.md` per `skills/shared/references/fit-scoring.md`, and drop any job with a dealbreaker.

For the best few jobs, read the posting description (the connector's job details, or the employer page in your own Chrome tab with `javascript_tool`, never `get_page_text`) and rescore with it. Save the posting for jobs the user chooses (Step 7), not for every row.

### Step 6: Rank and Present

Rank the list by the user's preference order first and `fit.total` second: group jobs by the target role from `preferences.md` that their title matches (earlier roles ahead of later ones; jobs that match none go last), then sort each group by `fit.total`, highest first. If `preferences.md` gives no order, sort by `fit.total` alone.

If LinkedIn contacts were loaded, cross-reference each result's company against the "Company" column (fuzzy match: "Google" matches "Google LLC") and add the contact's name and title.

Resolve the direct employer URL for the jobs you show where you can (for hiring.cafe results, click through in your own tab). If you cannot, name the company so the user can find it. Never show hiring.cafe links.

Show how old each posting is (LinkedIn's own wording, such as "2 days ago", from `postedText`) in the Notes column, so a stale posting is never mistaken for a fresh one. Show one row per job, each with its source and score:

```markdown
## Results for [DATE]: [titles] in [locations]

| # | Title | Company | Location | Source | Score | Notes |
|---|-------|---------|----------|--------|-------|-------|
| 1 | IT Support Analyst | Acme | Calgary | LinkedIn, Indeed | 82 | Network: you know Dana Lee (IT Manager) |
```

Then the skipped-sources list from the Sources section, every skipped source with its reason (or "No sources were skipped").

Append ALL the jobs you found, shown or not, to `DATA_DIR/job-history.md` using `assets/templates/job-entry.md`, putting the source in Notes.

### Step 7: Ask Per Job

Ask per job (or per batch). For example: "apply now to 1 to 3, campaign first on 4, skip the rest". The options are:

- **Apply now**: run the apply skill, `/jobhunt:apply [url]`. When the user picks several, apply to the first and push the rest, in the order chosen, with `queue_for_apply` (`jobs: [{ jobId, applyUrl? }]`; pass `applyUrl` when the employer's application page differs from the stored job url). The Jobhunt Chrome extension opens the next queued job in the same tab after the user submits the current one, so the user does not have to ask for each. The queue never submits anything; the user still presses Submit and records it with `/jobhunt:submitted`. `list_apply_queue` shows what is waiting and `remove_from_apply_queue` takes a job out.
- **Campaign first**: run the campaign skill, `/jobhunt:campaign [jobId]`. This looks for a referral before applying.
- **Skip**: call `set_job_status` with `jobId` and `status` `skipped`.

For both apply now and campaign first, first run the job description gate in `skills/shared/references/job-description-gate.md` for each chosen job: the posting text must be saved on the stored job (`save_job_description`) before anything else. Then create `DATA_DIR/jobs/[company-slug]-[date]/posting.md` with the employer URL at the top, the line `Store job id: [jobId]` and the posting text, and pass the `jobId` on. The submitted skill uses that line to find the job again. A job that fails the gate is not passed on; tell the user why.

**IMPORTANT**: Do NOT tailor resumes, write cover letters, fill applications, draft messages or contact anyone from this skill. Those are separate skills with their own gates.

### Step 8: Learn from Feedback

If the user gives feedback, update `DATA_DIR/preferences.md`:
- "No agencies" -> add to dealbreakers
- "Prefer AI companies" -> add to nice-to-haves
- "Minimum $350k" -> update the salary threshold

---

## Response Format

1. **Results** - the ranked table with source and score on every row
2. **Skipped sources** - every skipped source and why
3. **Next** - the apply now / campaign first / skip question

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

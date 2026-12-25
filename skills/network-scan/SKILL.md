---
name: network-scan
description: Scan your LinkedIn contacts' companies for matching job openings
argument-hint: "number of contacts (default 25) or 'all'"
---

# Network Scan Skill

> **Priority hierarchy**: See `skills/shared/references/priority-hierarchy.md` for conflict resolution.

Proactively check whether companies where you know someone are hiring for roles that match you. First run builds a cache of company careers page URLs. Subsequent runs reuse the cache, making weekly checks fast.

Arguments: a contact count (default 25) or `all` (slow with 1500+ contacts). Subagent prompts are in `scripts/resolve-careers.md` and `scripts/evaluate-company.md`. The cache is `DATA_DIR/company-careers.json` and the running log is `DATA_DIR/network-scan-history.md`.

---

## Workflow

### Step 0: Check Prerequisites

Resolve the data directory, then check prerequisites per `skills/shared/references/prerequisites.md`. Resume, preferences, and linkedin-contacts.csv are all required.

Load these files for use in later steps:
- `DATA_DIR/preferences.md` (target roles, must-haves, dealbreakers, nice-to-haves)
- `DATA_DIR/resume/*` (candidate profile)
- `DATA_DIR/profile.md` (work history, if it exists)

### Step 1: Select Contacts & Extract Companies

Parse `$ARGUMENTS`:
- If a number (e.g., `50`): use that as the contact limit
- If `all`: use all contacts (warn user this may be slow if > 200)
- If empty/missing: default to 25

Read `~/.jobhunt/linkedin-contacts.csv`. Sort by "Connected On" descending (most recent first). Take the first N contacts based on the limit.

Extract unique company names from the selected contacts. Skip companies with empty or blank names.

Group contacts by company into a lookup:
```
{
  "Google": [{"name": "Jane Smith", "position": "PM Director", "url": "https://linkedin.com/in/janesmith"}, ...],
  "Stripe": [{"name": "John Doe", "position": "Eng Manager", "url": "https://linkedin.com/in/johndoe"}]
}
```

Report to user: "Found X unique companies from Y contacts. Checking careers pages..."

### Step 2: Resolve Careers Pages (Parallelized)

Load `~/.jobhunt/company-careers.json` if it exists (the cache). If it doesn't exist, start with an empty object.

Split companies into three groups:
- **Cached (fresh)**: `last_checked` within last 7 days - use as-is, no work needed
- **Cached (stale)**: `last_checked` older than 7 days - needs re-verification
- **Uncached**: not in cache, or `type` is `"not_found"` and stale - needs full resolution

Report: "X companies from cache, Y need resolution..."

**Parallel resolution using subagents:**

Take all companies needing resolution (stale + uncached) and split them into batches of 10. Spawn one subagent per batch using the Task tool (`subagent_type: "general-purpose"`). Run all batches in parallel.

Each subagent receives:
- A batch of company names to resolve
- Instructions from `scripts/resolve-careers.md`

Each subagent uses `WebSearch` (NOT the browser) to find careers pages:
1. Search: `"[Company Name]" careers jobs site:[company domain if known]`
2. From the search results, identify the careers/jobs page URL
3. Classify the URL type:
   - `"direct"` - company's own careers page (e.g., careers.google.com)
   - `"greenhouse"` - Greenhouse ATS (boards.greenhouse.io/company or company.greenhouse.io)
   - `"lever"` - Lever ATS (jobs.lever.co/company)
   - `"workday"` - Workday ATS (company.wd5.myworkdayjobs.com)
   - `"other_ats"` - other ATS platforms (Ashby, BambooHR, etc.)
   - `"not_found"` - no careers page could be found (set `careers_url` to null)
4. Return results for the batch

Collect results from all subagents and merge into the cache. Save `~/.jobhunt/company-careers.json`. Format:
```json
{
  "Company Name": {
    "careers_url": "https://careers.example.com",
    "type": "direct",
    "last_checked": "YYYY-MM-DD",
    "last_found_roles": 0
  }
}
```

Report progress: "Resolved X new careers pages, Y from cache, Z not found."

### Step 3: Scan for Matching Jobs (Parallelized)

Take all companies with a valid `careers_url` (skip `not_found` and `ignored` entries). Split them into batches of 5 companies each.

**Spawn parallel subagents** using the Task tool (`subagent_type: "general-purpose"`). Run all batches in parallel (up to 5 concurrent subagents to avoid overwhelming the browser).

Each subagent receives:
- A batch of companies (name, careers_url, ATS type, network contacts)
- Candidate profile summary (from resume)
- Preferences (target roles, must-haves, dealbreakers, nice-to-haves)
- Instructions from `scripts/evaluate-company.md`

Each subagent:
1. Creates its own browser tab (`tabs_context_mcp` then `tabs_create_mcp`)
2. For each company in its batch:
   a. Navigate to the careers page
   b. Search/browse for roles matching target roles and keywords
   c. For ATS pages, use platform search/filter functionality:
      - **Greenhouse**: search box or department filters
      - **Lever**: search bar or team filter
      - **Workday**: keyword search field
      - **Direct/other**: browse the page, use any search, scan listed roles
   d. Extract listings: title, location, URL
   e. Score each listing (High/Medium/Low/Skip per fit criteria)
   f. Return only High and Medium fits
3. Returns results for its entire batch

**Fit scoring criteria:** See `skills/shared/references/fit-scoring.md` for the canonical definitions.

Collect results from all subagents. Update `last_found_roles` count in the cache for each company scanned.

If a subagent fails or times out, log the companies it was processing and move on. Do not retry - the user can re-run with those companies next time.

### Step 4: Save Results

1. Update `last_checked` and `last_found_roles` in `company-careers.json` for every company scanned.
2. Append one section to `DATA_DIR/network-scan-history.md` (create the file with a `# Network Scan History` heading if it is missing): `## YYYY-MM-DD - Network Scan (N contacts, M companies)` and a table with the columns Company, Contact, Role Found, Fit, URL. Include every company scanned; a company with no match gets "No matching roles" and `-`.
3. For each High-fit match, put the job in the same pipeline the search skill uses:
   - Call `save_discovered_job` with `source` `other`, `title`, `company`, `location`, `workplaceType`, `url` and `postedAt` when known. It is safe to call twice.
   - Run the gate in `skills/shared/references/job-description-gate.md` with the returned `job.id` (it saves the description).
   - Create `DATA_DIR/jobs/[company-slug]-[YYYY-MM-DD]/posting.md` with the employer URL at the top, the line `Store job id: [jobId]`, the posting text, and the network contact (`Name (Position) - LinkedIn URL`), so the apply, campaign and submitted skills find it later.

### Step 5: Present Results

Show matches High first, then Medium, as a short numbered list. Each entry: title at company, fit, why it matches, location, your contact (name, position, LinkedIn link), and the apply URL. Then one line each for the companies checked with no match (with open-role counts) and the companies without a careers page.

If nothing matched, say so, list the companies checked, and suggest a wider scan (`/jobhunt:network-scan 100`).

Then ask per High-fit job, as the search skill does in its Step 7: apply now (`/jobhunt:apply [url]`), campaign first (`/jobhunt:campaign [jobId]`; the contact is a warm lead), or skip. A resume or cover letter can also be written first with `/jobhunt:tailor-resume [job URL]` and `/jobhunt:cover-letter [job URL]`. Do not tailor, apply or message anyone from this skill.

### Step 6: Learn from Feedback

If the user provides feedback after seeing results:

- **"Skip [company]"**: Add `"ignored": true` to that company's entry in company-careers.json. Future scans will skip it.
- **Corrects a careers URL**: Update the cache entry with the correct URL and type.
- **Adjusts preferences**: Update `~/.jobhunt/preferences.md` accordingly (e.g., "add fintech to nice-to-haves", "no crypto companies").

---

Permissions: `skills/shared/references/permissions.md`.

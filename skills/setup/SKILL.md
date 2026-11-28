---
name: setup
description: One-time jobhunt setup - build and install the service, sign in to LinkedIn, register resume variants and a base cover letter, set preferences, do a work history interview, and save the profile. Runs inline the first time any jobhunt skill finds no ~/.jobhunt folder.
argument-hint: "'interview' to skip to the interview portion"
---

# Setup Skill

> **Priority hierarchy**: See `skills/shared/references/priority-hierarchy.md` for conflict resolution.

One-time onboarding that gets the data, the background service and the checks in place before the other skills run. It is safe to run again: it checks what exists and does only what is missing. Missing pieces (the Indeed connector, a LinkedIn session, Claude in Chrome, a LaTeX compiler) are reported and never stop setup.

## Quick Start

- `/jobhunt:setup` - Full onboarding (checks what's missing, does only what's needed)
- `/jobhunt:setup interview` - Just the work history interview (if everything else is done)

Setup runs inline when `~/.jobhunt` (or `JOBHUNT_DIR`) does not exist: if the user's first request is "search for X jobs", do this first, then carry on with the request.

## File Structure

```
scripts/
  conduct-interview.md    # Work history interview guide
```

The profile template is at `skills/shared/templates/profile.md`.

## Data Directory

Resolve the data directory using `skills/shared/references/data-directory.md`. For setup, if no directory exists this is a fresh install: create it in Step 1.

## The jobhunt command

The plugin builds on first run, and the short `jobhunt` command may not be on `PATH` (it is only there if the package was installed globally). The first-run build is:

```
cd "${CLAUDE_PLUGIN_ROOT}" && npm ci && npm run build && node dist/cli-main.js bootstrap
```

After it, run the CLI as `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" <command>`. Everywhere below, `jobhunt <command>` stands for that full form. Use the full form when you run a command, and print it to the user in full the first time so they can copy it. Check `node --version` first: jobhunt needs Node 22.13 or newer.

---

## Workflow

### Step 0: Check What's Already Done

Resolve the data directory, then check which of these exist and have real content (not just templates): `dist/cli-main.js` under `${CLAUDE_PLUGIN_ROOT}`, resume (with variants), preferences, `application-data.md`, `linkedin-contacts.csv`, `profile.md`. Run only the missing phases, in order.

If `$ARGUMENTS` is "interview", skip to Step 5 (but check that a resume exists first).

If everything exists, tell the user they are good to go, run the status checks in Step 8, and list the skills.

### Step 1: Build, Data Folder and Old Data

1. If `dist/cli-main.js` is missing under `${CLAUDE_PLUGIN_ROOT}`, run the first-run build from "The jobhunt command". If a step fails, show the last lines of its output and stop; nothing else works without the build.
2. Create the data folder (`~/.jobhunt/`, or `JOBHUNT_DIR` if set) if it does not exist.
3. If `~/.proficiently` exists, offer to bring the old data over: `jobhunt import-proficiently`. It copies the old folder into the new one, skips files that already exist, and never deletes the old folder. Run it only if the user agrees, then redo Step 0 because resume, preferences and profile may now exist.

### Step 2: Resume Variants and Base Cover Letter

The user's resumes are a collection of variants, one per kind of role, ideally LaTeX. Ask for them in one question:

> "Where is your folder of resume variants (one file per kind of role, `.tex` if you use LaTeX)? Do you also have a base cover letter template? That is optional."

- Copy the variants into `DATA_DIR/resume/variants/`. Write `DATA_DIR/resume/variants.md`: one line per file with what kind of role it is for. Infer it from the file and confirm with the user in one message.
- A base cover letter (a near-empty template with placeholders) goes to `DATA_DIR/cover-letter/base-letter.tex` (`.md` for a plain-text one). It is optional; without one the cover letter skill writes a plain letter.
- A user without LaTeX can give one plain resume file (PDF, DOCX or Markdown) instead. Save it in `DATA_DIR/resume/` and say which path they are on: LaTeX variants with compile, or a plain file where the compile step is skipped.
- **Register the user's own files as humanizer sources**, so an unedited variant or template counts as already fine:

  ```
  jobhunt humanize register-source DATA_DIR/resume/variants/<each variant>.tex
  jobhunt humanize register-source DATA_DIR/cover-letter/base-letter.tex
  ```

  Resume variants are registered as sources, and the base cover letter is registered as a source too. Only files the user wrote: never register text you wrote, an edited copy or a letter body. Run it again whenever a variant or the template is added or replaced.
- If the variants are LaTeX, check for the compiler (`pdflatex` in the `jobhunt doctor` output of Step 7). Without it, tell the user how to install TeX Live (Linux) or MacTeX (macOS); it only matters when compiling PDFs.

Confirm what was saved and briefly summarize (number of variants, the roles they cover).

### Step 3: Preferences

Ask the user in one natural question:

> "What kind of jobs are you looking for? Tell me about target roles (in order of preference, best first), locations, salary expectations, and anything you'd want to filter out."

From their response, save `DATA_DIR/preferences.md`:

```markdown
# Job Preferences

## Target Roles
- [parsed from response, in the user's preference order]

## Location
[parsed from response]

## Compensation
[parsed from response]

## Must-Haves
- [parsed from response]

## Dealbreakers
- [parsed from response]

## Nice-to-Haves
- [parsed from response]
```

The order of Target Roles is the preference order the search skill uses to rank results. If they leave something out, that's fine: save what you have.

### Step 4: LinkedIn Contacts (optional)

If `DATA_DIR/linkedin-contacts.csv` doesn't exist, ask:

> "Want to import your LinkedIn contacts? This lets us flag when you know someone at a company that's hiring. You can skip this and add them later."

If they want to proceed, give these instructions:

> **How to export your LinkedIn connections:**
> 1. Go to linkedin.com/mypreferences/d/download-my-data
> 2. Select "Connections" and request the download
> 3. LinkedIn will email you a link (usually within minutes)
> 4. Download the ZIP and find `Connections.csv` inside
> 5. Upload or paste the path to that file here

Save the file as `DATA_DIR/linkedin-contacts.csv`. Confirm how many contacts were imported. If they skip, move on.

### Step 5: Work History Interview and Answer Bank

**Interview.** Have a conversational interview to build a work history profile, following `scripts/conduct-interview.md`. Go through each role on the resume, most recent first. For each role, ask:

1. "Tell me about [Company] — what did they do, and what was your role really about?"
2. "What were your biggest accomplishments? Let's get specific with numbers if you have them."
3. "Anything else — challenges, team building, why you moved on?"

**Keep it conversational.** Follow up when answers are vague ("Do you remember roughly what the numbers were?"), but don't interrogate. Spend more time on recent/impactful roles, less on older ones.

After the interview, save the profile to `DATA_DIR/profile.md` using this structure:

```markdown
# Work History Profile

*Last updated: [DATE]*

## Candidate Overview
**Name**: [Name]
**Core expertise**: [2-3 sentences]
**Career throughline**: [narrative arc]

---

## Role: [Title] at [Company]
**Dates**: [Start - End]
**Company context**: [what they do, stage, size]

### Key Accomplishments
1. **[Headline]**: [Situation → Action → Result with metrics]
2. **[Headline]**: [Situation → Action → Result with metrics]

### Other Details
- Team/leadership: [details]
- Tools/methods: [details]
- Why they left: [context]

---

## Cross-Role Patterns
**Superpower**: [what they do best]
**Recurring themes**: [patterns across roles]
```

**Answer bank.** The answer bank is what the apply skill fills application forms from. Ask for the facts in one go: legal name, email, phone, city and country, LinkedIn / GitHub / portfolio links, work authorization, whether they need sponsorship, salary expectation, notice period, and the EEO preferences (default every EEO answer to "Decline to self-identify"). Save them to `DATA_DIR/application-data.md` in the format given in Step 2 of `skills/apply/SKILL.md`. Keep it to short facts. Open-ended and behavioral answers are not stored here: the apply skill writes them fresh for each job and runs them through the humanizer.

### Step 6: Source Check (report gaps, never stop)

Check each source and keep a list of gaps with the fix for each. Do not stop for any of them.

- **Indeed connector**: check whether the Indeed tools (`mcp__claude_ai_Indeed__search_jobs`) are in this session. If not: "The Indeed connector is not enabled. Turn it on in your claude.ai connector settings; a plugin cannot do that for you."
- **Claude in Chrome**: check whether the `mcp__claude-in-chrome__*` tools are connected. If not: "Claude in Chrome is not connected. Install the extension and open Chrome. hiring.cafe, the Indeed 'Jobs for you' feed and filling applications need it."
- **LinkedIn session**: checked in Step 8 with `auth_status`, once the service is registered.
- **pdflatex**: from `jobhunt doctor` in Step 7.

### Step 7: Install the service

The background service owns the one LinkedIn browser session and serves the dashboard. By default that is an owned tab in the user's regular Chrome; the service-owned headless Chromium is retained only as an explicitly selected fallback. Run, in this order, using the full CLI form:

1. `jobhunt bootstrap` - installs dependencies and builds. It always installs Chromium for the deprecated fallback; running it again is safe and quick. For the default owned-tab bridge, first load `extension/` unpacked from `chrome://extensions`, copy the 32-character ID shown there, then run `JOBHUNT_BRIDGE_TOKEN=<client token> node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" bootstrap --extension-id <id>`. Use a registered client token from `jobhunt clients list` (that command prints the path, never the token); bootstrap pins the extension origin and stores the token in a `0600` file. Skip the extension setup only if the user explicitly wants the deprecated fallback.
2. `jobhunt doctor` - checks Node, `pdflatex`, the service, the MCP endpoint, the browser profile, Chromium for the deprecated fallback, and the Claude Code registration. Read every line: a `FAIL` is a problem to fix first (Node too old); a `warn` is a gap to report (no `pdflatex`, service not installed).
3. `jobhunt login` - fallback only. The default extension bridge uses the user's already-signed-in Chrome, so skip this when the owned-tab setup is active. If the legacy browser is being used instead, it opens a visible browser window on the user's screen (it needs a display) for them to sign in to LinkedIn once. It prints "Opening Chromium with profile ..." and waits up to five minutes; once the session is stored it prints "Session stored." and exits by itself. Skip it if the session is already valid (`auth_status` says so, when the tools are available). `login` refuses with `MCP_RUNNING` while a service holds the browser, so first run `jobhunt service status` and read what it prints:
   - Fallback, not installed, and nothing answers on the dashboard port 8787 or the MCP port 8788 (the normal first run): run `jobhunt login` directly. That is why login comes before the service install below when the fallback is used.
   - Fallback, installed and running (an earlier install, or a plugin update): use the stop, login, start sequence: `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service stop`, then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" login`, then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service start`. If the login fails or times out, still run `service start` again before doing anything else.
   - Fallback, a server the user started by hand answers (`npm run serve`) and no unit is installed: ask the user to stop it (Ctrl-C in its terminal), run `jobhunt login`, then start it again themselves.
4. Decide about the service yourself, from `jobhunt service status` and the dashboard address, not from `reusedExisting` alone (what `jobhunt register` reports). Run `jobhunt service status`, then look at the dashboard address (`jobhunt open` prints it once the service has run). Note that `jobhunt service status` exits 1 when the service is not installed (and when it is installed but not running); that is an answer, not a failure of the command. Read the printed lines (`installed:`, `running:`, `path matches:`), not the exit code:
   - `installed: yes` and `running: yes` and `path matches: yes`: the service is fine. Do not install a second one.
   - `installed: yes` but `path matches: no` (a path mismatch): the unit points at an older copy of the plugin, or this shell sets one of the forwarded settings to a value the unit does not have. Rerun the build and `jobhunt service install`; a reinstall keeps the settings the unit already carries, so do not add `--reset-env` unless the user asks to forget them.
   - `installed: yes` but `running: no`: `jobhunt service start`, then check the status again.
   - `installed: no`, and nothing answers on the dashboard port 8787 or the MCP port 8788: run `jobhunt service install`. It registers a systemd user service (Linux) or a launchd agent (macOS), starts it, and may print a note about `loginctl enable-linger`; pass that note on to the user.
   - `installed: no`, but something already answers on those ports (a service started by hand, or one the user set up earlier): do not install a second one, because only one browser profile can be driven at a time. Tell the user and carry on with that one.
   - A user who prefers no background service can run `npm run serve` by hand in `${CLAUDE_PLUGIN_ROOT}`; say so if they ask.
5. `jobhunt register` - adds the MCP endpoint to Claude Code with a client token. Its output may say Claude Code already has an entry or that a server already answers; that is information, and it is not the decision in point 4 (the register result's `reusedExisting` says only that something answers or an entry exists, not that the service is installed and running). If the `claude` command is not on `PATH`, `register` prints the exact command for the user to run.
6. `jobhunt open` - prints the dashboard address (with its access token) and opens it. Show the address to the user and say it can be bookmarked.

After a plugin update, `${CLAUDE_PLUGIN_ROOT}` points at a new directory and the installed service can drift. Run `jobhunt service status` (remember its exit 1 only means not installed or not running); if it reports a path mismatch (`path matches: no`), rerun the build and `jobhunt service install` (it keeps the settings the unit already has). Tell the user this once.

### Step 8: Save the Profile and Check the Session

These two steps use the jobhunt MCP tools, which appear in Claude Code once the service is registered. If they are not in this session yet, tell the user to restart Claude Code (or reconnect with `/mcp`) and run `/jobhunt:setup` again: it will skip everything done and finish here.

1. Call `save_my_profile` from the resume, preferences and `profile.md`: `headline` (up to 200 characters), `summary` (up to 4000), `skills` (up to 30, each up to 60), `targetRoles` (up to 10, in the user's preference order), `proofPoints` (up to 20 achievements, each up to 300 characters, from the interview), `location` and `links`. Only facts from the user's own material; never invent. This is what `score_job_fit` and message drafting use.
2. Call `auth_status`. If it reports the session is not valid, add "LinkedIn session is not valid" to the gaps and offer to fix it now. The service holds the browser, so `login` would refuse with `MCP_RUNNING`; use the stop, login, start sequence: `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service stop`, then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" login` (a visible window opens; the user signs in and it prints "Session stored."), then `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" service start`. If the login fails, still start the service again.

### Step 9: Summary

```
You're all set. Here's what we have:

- Resume: [n] variants in DATA_DIR/resume/variants/ ([LaTeX / plain file])
- Base cover letter: [path or "none"]
- Preferences: [target roles in order, key criteria]
- LinkedIn contacts: [number] imported (or "skipped")
- Work history profile: [number of roles covered]
- Service: [installed and running / reused existing]; dashboard: [address]

Gaps:
- [Each gap with its fix, or "none"]

Try: "search for [your top role] jobs in [your city]"
```

---

## Response Format

1. **Setup Summary** - what was configured, with brief details
2. **Gaps** - every gap found (Indeed connector, LinkedIn session, Claude in Chrome, `pdflatex`) with how to fix it
3. **What's Next** - the skills available: `/jobhunt:search`, `/jobhunt:campaign`, `/jobhunt:apply`, `/jobhunt:submitted`, `/jobhunt:tailor-resume`, `/jobhunt:cover-letter`

---

## Permissions Required

Add to `~/.claude/settings.json`:

```json
{
  "permissions": {
    "allow": [
      "Read(~/.jobhunt/**)",
      "Write(~/.jobhunt/**)",
      "Edit(~/.jobhunt/**)"
    ]
  }
}
```

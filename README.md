# jobhunt

**Run your whole job search from Claude Code, on your own machine.** Ask for jobs in plain words ("search for backend developer jobs in Edmonton and Calgary"). jobhunt searches several sources, scores each job against your profile, tailors your resume and cover letter, fills the application up to the review page, and runs LinkedIn outreach (connection requests, messages, follow-ups). **Nothing is submitted or sent without your approval.** A dashboard (J\*b Hunt) shows your board, outreach queue and stats.

> **Heads up:** automating LinkedIn is against LinkedIn's User Agreement. jobhunt keeps volume low (10 connection requests a day, 40 a week) and a human approves every message, which reduces but does not remove the risk of account restriction. Use an account you are willing to risk. It is not affiliated with LinkedIn, Indeed or any job board.

## Contents

[Try it without LinkedIn](#try-the-dashboard-in-two-minutes-no-linkedin-needed) · [Quick start](#quick-start) · [Requirements](#requirements) · [Install and first run](#install-and-first-run) · [The flow](#the-jobhunt-flow) · [Background service](#the-background-service) · [One browser, many agents](#one-browser-many-agents) · [Troubleshooting](#troubleshooting) · [Reference](#linkedin-outreach-reference)

## Try the dashboard in two minutes (no LinkedIn needed)

Want to see it first? This runs the dashboard on fake data. It never touches LinkedIn or your files.

```bash
git clone https://github.com/misaid/linkedin-mcp && cd linkedin-mcp
npm ci && npx vite build
npx tsx scripts/demo-dashboard.ts 8899
```

Open the address it prints (it ends in `?t=demo-token`) and try the tabs: Board, Outreach (turn on Triage mode), Campaigns, People, Insights, Settings. Press Ctrl/Cmd-K to search and jump to any tab, job, person or campaign (`?` lists the keyboard shortcuts). Press Ctrl+C to stop and delete the fake data.

## The flow in six lines

1. **Search**: one request, several titles and places; every job is saved, fit-scored and ranked.
2. **Pick** per job: apply now, campaign first (look for a referral before applying), or skip.
3. **Campaign first**: connection requests go out without a note within the caps; messages are drafted, never sent without your approval.
4. **Apply**: resume tailored, cover letter written, form filled in your own Chrome up to the review page. You tick the consent boxes and press Submit.
5. **Say "submitted"**: the job is recorded as applied (saying it twice duplicates nothing) and its campaign starts or continues.
6. **Approve outreach**: messages and follow-ups wait as drafts until you approve each one.

## Quick start

You need Node 22.13 or newer (22.22.2 or newer to run the tests) and [Claude Code](https://claude.com/claude-code). The full list is under [Requirements](#requirements).

1. In Claude Code, add the plugin:

   ```
   /plugin marketplace add misaid/linkedin-mcp
   /plugin install jobhunt@jobhunt
   ```

2. Run setup and answer its questions:

   ```
   /jobhunt:setup
   ```

   It builds the plugin, creates your jobhunt data folder (`~/.jobhunt`), asks for your resume variants, preferences and work history, signs you in to LinkedIn (a browser window opens once), installs the background service, connects Claude Code to it and prints your dashboard address.

3. Check it worked: `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" doctor` (or `jobhunt doctor` if the command is on your PATH) should report no errors, and the dashboard address from setup should open. If not, see [Troubleshooting](#troubleshooting).
4. Say **"search for IT support jobs in Calgary"**.

Setup is safe to run again: it checks what exists and does only what is missing. To verify an install end to end use the [smoke checklist](docs/jobhunt-smoke-checklist.md). To brief another agent on jobhunt and its tools, give it the [agent briefing prompt](docs/jobhunt-agent-prompt.md).

## Requirements

- **Node >= 22.13** (SQLite state uses `node:sqlite`). Running the test suite (dev dependencies such as jsdom) needs Node >= 22.22.2.
- **Claude Code**.
- **Claude in Chrome**, the Chrome extension that lets Claude Code drive your own Chrome. jobhunt uses it for hiring.cafe, the Indeed "Jobs for you" feed, reading postings that are not on LinkedIn, and filling applications. Without it those steps are skipped and reported.
- **The Indeed connector** (optional). A claude.ai connector you switch on yourself in your claude.ai connector settings; a plugin cannot do that for you. Without it Indeed search is skipped and reported.
- **A LaTeX distribution with `pdflatex`** for compiling resumes and cover letters (TeX Live on Linux, MacTeX on macOS). Only needed if your resume variants are LaTeX; a plain resume file works without it.
- **Linux (systemd user service) or macOS (launchd)** for the always-on service. Windows is not supported for the service; use WSL.
- A LinkedIn account you are willing to use for this. Automation is against LinkedIn's User Agreement; low volume and human approval reduce, but do not remove, the risk of restriction.

Missing optional pieces never stop setup. `/jobhunt:setup` reports each one with how to fix it.

## Install and first run

The repository is a Claude Code plugin named `jobhunt` (skills, a form-answer hook and the `jobhunt` command line tool). From inside Claude Code:

```
/plugin marketplace add misaid/linkedin-mcp
/plugin install jobhunt@jobhunt
```

From a shell the same steps are `claude plugin marketplace add misaid/linkedin-mcp` and `claude plugin install jobhunt@jobhunt`. Skills then run as `/jobhunt:setup`, `/jobhunt:search`, `/jobhunt:apply` and so on. To try the plugin from a checkout without installing it, run `claude --plugin-dir .` from the repository root.

Then run `/jobhunt:setup` (it also runs on its own, inline, the first time any jobhunt skill finds no data folder). It is safe to run again: it checks what exists and does only what is missing.

| Step | What it does |
|---|---|
| Build | The repository does not commit `dist/` or `node_modules/`, so a fresh install is built once in the plugin directory: `npm ci && npm run build`. |
| `jobhunt bootstrap` | Installs dependencies and builds if that has not happened, and fetches the Playwright Chromium browser (the headless browser the service uses for LinkedIn). Safe to repeat. |
| Data folder | Creates `~/.jobhunt` (or `JOBHUNT_DIR`). Offers to import an old `~/.proficiently` folder. |
| Interview and files | Your folder of resume variants (and an optional base cover letter), job preferences in your order of preference, optional LinkedIn contacts export, a work history interview and an answer bank for application forms. |
| `jobhunt doctor` | Checks Node, `pdflatex`, whether the service is installed and running, whether the MCP endpoint answers, the saved browser profile, Chromium and the Claude Code registration. It never launches a browser. A `FAIL` must be fixed; a `warn` is reported as a gap. |
| `jobhunt clients` | `list`, `rotate <claude\|codex\|muse>` or `revoke <name>` the per-client MCP tokens (the same as `npm run clients --`). |
| `jobhunt login` | Opens a visible Chromium window for you to sign in to LinkedIn once. Needs a display, and the service must not be running (see [The background service](#the-background-service)). |
| `jobhunt service install` | Installs and starts the always-on service. |
| `jobhunt register` | Adds the service's MCP endpoint to Claude Code with a client token. |
| `jobhunt open` | Prints the dashboard address with its access token and opens it. |
| Profile | Calls `save_my_profile` so fit scoring and drafting work, and `auth_status` to confirm the LinkedIn session. If the jobhunt tools are not in the session yet, restart Claude Code (or reconnect with `/mcp`) and run `/jobhunt:setup` again. |

By hand, the build is, in the plugin directory (`${CLAUDE_PLUGIN_ROOT}`, under `~/.claude/plugins/cache/jobhunt/jobhunt/<version>/`):

```bash
npm ci && npm run build
node dist/cli-main.js bootstrap   # fetches the Playwright Chromium browser
```

Until the build exists the form-answer hook does nothing: Claude Code treats a hook that cannot start as a non-blocking error and the browser keeps working.

### The jobhunt command

`jobhunt` is on your `PATH` only if the package was installed globally. Otherwise run the full form, which works everywhere:

```bash
node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" <command>
```

Everywhere this README writes `jobhunt <command>`, either form works. From a source checkout, `npm run jobhunt -- <command>` also works. Commands: `service`, `open`, `doctor`, `bootstrap`, `login`, `register`, `humanize`, `hook`, `import-proficiently`; `jobhunt help` lists them.

### Where your data lives

There are two folders, on purpose.

| Folder | Holds | Setting |
|---|---|---|
| `~/.jobhunt` | Your job-search files: resume variants, base cover letter, `preferences.md`, `profile.md`, `application-data.md`, `linkedin-contacts.csv`, per-job folders under `jobs/`, `job-history.md`, and the humanizer ledger `humanized.json`. Plain files you can read and edit. | `JOBHUNT_DIR` |
| `~/.local/share/linkedin-mcp` | The outreach server's own state: `state.db`, the LinkedIn browser profile (`profile/`), `clients.json` (client tokens), `dashboard-token`, `audit.log`, `logs/service.log`, `media/`, `screenshots/`. | `LINKEDIN_MCP_DATA_DIR` |

The outreach server existed before jobhunt, and its folder was not moved so that an existing install keeps its data, its signed-in session and its tokens. Never delete the second folder by hand: it holds the pipeline, campaigns and your LinkedIn session.

## The jobhunt flow

Say it in plain words: "search for backend developer jobs in Edmonton and Calgary". The first time, `/jobhunt:setup` runs inline. Then:

1. **Search.** One request can name several titles and locations. Available sources run (the Indeed connector, the Indeed "Jobs for you" feed and hiring.cafe through Claude in Chrome, LinkedIn through the service) and every skipped source is listed with its reason. Each job is saved, fit-scored with `score_job_fit` and ranked, with its source and score on every row.
2. **Pick per job:** apply now, campaign first (look for a referral before applying), or skip.
3. **Campaign** (`/jobhunt:campaign`, if you chose campaign first): the job moves to the Campaign started stage on the dashboard Board, connection requests go out without a note within the caps (10 a day, 40 a week), and messages are drafted but sent only when you approve them.
4. **Apply** (`/jobhunt:apply`): the closest resume variant is tailored, a cover letter is written if the form wants one, and the form is filled in a tab the agent opens in your Chrome, up to the review page. You submit (see [Fixed apply rules](#fixed-apply-rules)).
5. **Say "submitted".** `/jobhunt:submitted` records the job as applied (saying it twice duplicates nothing), starts the campaign if there was none, and leaves messages as drafts.

Prose written for you (resume edits, the cover letter body, open-ended answers, outreach messages) goes through the full humanizer once before use; facts and template fill-ins do not ([Humanizer](#humanizer)).

| Skill | Use it to |
|---|---|
| `/jobhunt:setup` | first-run setup, checks, service install |
| `/jobhunt:search` | find, score and rank jobs |
| `/jobhunt:campaign` | start outreach before applying |
| `/jobhunt:apply` | fill applications up to the review page |
| `/jobhunt:submitted` | log a submitted application and start its outreach |
| `/jobhunt:tailor-resume`, `/jobhunt:cover-letter` | run those steps on their own |
| `/jobhunt:humanizer` | the humanizer pass the others call |
| `/jobhunt:network-scan`, `/jobhunt:jobsearch-telegram` | carried over from the upstream skills, not part of the guided flow |

## The background service

One program owns the dashboard, the outreach MCP endpoint, the scheduler (empty by default) and the single headless Chromium. `jobhunt service install` registers it as a systemd user service on Linux or a launchd agent on macOS. It starts at login and restarts if it stops (`Restart=on-failure` after 5 seconds; launchd `KeepAlive`).

```bash
jobhunt service install     # write the unit, enable and start it
jobhunt service start
jobhunt service stop
jobhunt service restart
jobhunt service status      # installed / running / whether the unit points at this copy of the plugin
jobhunt service uninstall   # removes the unit only; your data and logs stay
jobhunt service logs        # last 100 lines of <data dir>/logs/service.log; -n 300 for more
jobhunt open                # print the dashboard address with its token and open it
```

`jobhunt service status` exits 1 when the service is not installed or not running. That is an answer, not a failure of the command.

**Addresses.** The dashboard is `http://127.0.0.1:8787/` (move it with `LINKEDIN_MCP_DASHBOARD_PORT`). The MCP endpoint is `http://127.0.0.1:8788/mcp` (`LINKEDIN_MCP_HTTP_PORT`). Both listen on this machine only. The dashboard needs an access token, which `jobhunt open` puts in the address it prints. The token is stored in `dashboard-token` in the data directory, so the address is the same after every restart and can be bookmarked.

**After a reboot.** The unit is enabled at login, so the service starts when you log in and the dashboard is there. On Linux a user service stops when your last session ends unless lingering is on. `jobhunt service install` prints a note when it is off; run this once so the service also survives logout and starts at boot:

```bash
loginctl enable-linger $USER
```

**After a plugin update.** The unit points at the versioned plugin cache folder (`.../jobhunt/jobhunt/<version>/dist/serve.js`), and an update creates a new folder. So after an update: run the build in the new plugin folder (`cd "${CLAUDE_PLUGIN_ROOT}" && npm ci && npm run build`), then `jobhunt service install`, then `jobhunt service status`. `service status` reports `path matches: no` when the unit still points at an older copy. Plugin updates only arrive when the version in `.claude-plugin/plugin.json` is bumped.

**Signing in again.** `jobhunt login` opens a visible browser, so it needs a display, and it refuses with `MCP_RUNNING` while the service holds the browser profile. Stop the service first:

```bash
jobhunt service stop
jobhunt login
jobhunt service start
```

If login fails or times out (five minutes), still run `jobhunt service start`.

**Not on Linux or macOS.** The service does not run on Windows. Use WSL, or start the server by hand with `npm run serve` in the plugin directory.

### Environment variables

| Variable | Default | Meaning |
|---|---|---|
| `JOBHUNT_DIR` | `~/.jobhunt` | Job-search data folder (resume variants, preferences, `humanized.json`), separate from `LINKEDIN_MCP_DATA_DIR` |
| `LINKEDIN_MCP_DATA_DIR` | `~/.local/share/linkedin-mcp` | State, `clients.json`, `audit.log`, browser profile, service log |
| `LINKEDIN_MCP_DASHBOARD_PORT` | `8787` | Dashboard port |
| `LINKEDIN_MCP_HTTP_PORT` | `8788` | Loopback port of the MCP endpoint |
| `LINKEDIN_MCP_BROWSER_WAIT_MS` | `180000` | How long a browser request queues behind the running one before `BROWSER_BUSY` |
| `JOBHUNT_REQUIRE_HUMANIZER` | `1` | Set `0` to turn the humanizer checks off |
| `LINKEDIN_MCP_ALLOWED_HOSTS` | empty | Extra accepted `Host` names (comma-separated), e.g. `<host>.<tailnet>.ts.net` |
| `LINKEDIN_MCP_TAILSCALE_LOGINS` | empty | When set, requests need a matching `Tailscale-User-Login` header |
| `LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN` | unset | `1` for one start issues a new dashboard token |

**Which variables reach the service.** `jobhunt service install` copies these variables from the shell you run it in into the unit, when they are set and not empty: `PATH`, `LINKEDIN_MCP_DATA_DIR`, `LINKEDIN_MCP_DASHBOARD_PORT`, `LINKEDIN_MCP_HTTP_PORT`, `LINKEDIN_MCP_BROWSER_WAIT_MS`, `LINKEDIN_MCP_ALLOWED_HOSTS`, `LINKEDIN_MCP_TAILSCALE_LOGINS`, `JOBHUNT_DIR` and `JOBHUNT_REQUIRE_HUMANIZER`. Nothing else is copied, and `LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN` never is (it would issue a new dashboard token on every restart; set it for a service you start by hand). A bad value in one of them makes `install` fail before it writes anything. To change one of them, export it in your shell and run `jobhunt service install` again: the unit is rewritten and a running service is restarted. A reinstall keeps the values the unit already has for the other variables, so reinstalling from a plain shell (for example after a plugin update) does not lose a setting such as `LINKEDIN_MCP_ALLOWED_HOSTS`; it prints which values it kept. A value set in your shell wins over the one in the unit. To forget the old values on purpose, run `jobhunt service install --reset-env`; it forgets all of them at once (there is no way to remove a single kept setting short of editing the unit). If a kept value is no longer valid (for example after an update tightens a setting), `install` stops before writing and tells you to fix it or reset. `jobhunt service status` prints `path matches: no` when the installed unit's program path differs, or when your shell sets one of these variables to a value the unit does not have. A setting that only the unit carries is not drift, and `PATH` is never compared (it depends on the shell you run `status` from). If you move `JOBHUNT_DIR`, set it for Claude Code too, so the service and the skills read the same humanizer ledger. The CLI, the hook and `jobhunt register` read these variables from the environment they run in.

## One browser, many agents

Only one headless Chromium may use the LinkedIn profile at a time, but several agents can ask for it: two Claude Code sessions, or a session and the dashboard.

- **The service owns the one Chromium.** Every Claude Code session connects to the service over HTTP and never starts a browser of its own.
- **Requests queue first in, first out**, with interactive requests ahead of routine (scheduled) ones. A running action is never interrupted.
- **Waiting is patient.** The default wait is 180 seconds, adjustable with `LINKEDIN_MCP_BROWSER_WAIT_MS` (in milliseconds). A waiting request says what it is queued behind, for example `browser busy: queued behind "reading a thread" (position 2)`. If the wait runs out the request fails with `BROWSER_BUSY` and nothing was started; ask again.
- **The queue is visible.** `mcp_status` returns a `browserQueue` with what is running and how many are waiting, and the dashboard status strip shows the same.
- **A second server never launches a second Chromium.** A stdio MCP goes to standby; `npm run serve` started by hand while the service runs exits with an error (see [One MCP at a time](#one-mcp-at-a-time)).

Claude in Chrome is a different browser: your own Chrome, driven by the agent session itself, not by the service. It is used for hiring.cafe, the Indeed feed, postings outside LinkedIn and filling applications, each in a tab the session opened itself. The service's queue does not hold those calls.

## Message variants: M, F and N codes

Message templates (variants) are used by short codes, assigned automatically when a variant is saved:

- **M1, M2, ...** first messages
- **F1, F2, ...** follow-ups
- **N1, N2, ...** connection notes

A code is never changed or reused, so old stats stay attached to the right variant. The long name stays as an optional label. Say "use M2" in chat; tools that take a variant (`prepare_message`, `prepare_follow_up`) accept a code as `variantId`, and the dashboard's variants list and Insights show the codes. `save_variant` and `list_variants` show them too. Existing variants got codes in creation order when the data was upgraded.

## Humanizer

Prose written for you must go through the full humanizer skill (all 25 patterns, no light mode) before it is used. The rule is checked in code, so the agent cannot quietly skip it.

**What is enforced:** resume tailoring edits, the cover letter body, open-ended and behavioral application answers, and outreach messages and follow-ups. **What is not:** facts (name, contact details, school, dates, employers, salary, work authorization, other answer-bank values) and the placeholders filled into a base cover letter. One pass per piece, not per field: one over the resume edits, one over the cover letter body, one over all open-ended answers together.

**How it is enforced:**

- A ledger, `humanized.json` in the jobhunt data folder, records the exact texts that passed. `record_humanized` (MCP tool) or `jobhunt humanize record <file>` adds to it. `jobhunt humanize register-source <file>` marks your own files (resume variants, base cover letter) as already fine.
- The MCP tools `prepare_message` and `prepare_follow_up` refuse text that is not in the ledger with `HUMANIZER_REQUIRED`.
- A Claude Code `PreToolUse` hook (`hooks/hooks.json`, running `jobhunt hook form-gate`) on Claude in Chrome's `form_input` tool and on `computer` typing (`action: type`) blocks text of 20 or more words until it has been recorded. For `form_input` every string value in the call is checked. Short values such as names, emails and addresses pass. A broken hook never blocks the browser: unreadable input or an internal error allows the call and prints a one-line warning.
- The resume and cover letter compile scripts run `jobhunt humanize check` before `pdflatex` and refuse to compile text that has not passed.

**To skip it:** only when you say so. The agent then records the text with `skippedByUser` set to what you said (`record_humanized`), or `jobhunt humanize record <file> --skipped-by-user "<reason>"`. A skip is recorded in the ledger. **To turn enforcement off entirely:** `JOBHUNT_REQUIRE_HUMANIZER=0`.

**Known gaps.** The check protects against a forgetful agent, not a hostile one.

- Text typed through `javascript_tool` (and any browser route other than form_input and computer typing) is not inspected.
- The form hook looks at values of 20 or more words; shorter free text passes.
- Drafts made by scheduled routines bypass the gate. The scheduler is off by default and no routine is turned on for you.
- The dashboard's "Read thread and draft" button calls prepareMessage with the humanizer gate skipped (you review the draft in the dashboard before anything is sent).
- In the cover letter flow, the `fills.tex` file of filled-in lines is honor-system: nothing verifies that it holds only your values and no body prose.
- `record_humanized` is open to any connected client, so a client can record text it did not humanize. Skips by the user are recorded but not surfaced anywhere.

## Fixed apply rules

These are rules in the apply skill (and in the Telegram skill, which fills to the review page and hands over), not judgment calls:

- The agent never clicks Submit. You do.
- The agent never ticks a privacy, consent, arbitration or acknowledgement box. It leaves each one unticked and lists them for you.
- Applications run in parallel, each in its own tab.
- A blocked job (sign-in, captcha, a consent screen that blocks Continue) is parked, and the agent moves on and returns to it after the others reach their review pages.
- The agent works in tabs it opened itself and never reads, uses or closes any other tab, including other sessions' tabs.

## Importing from the Proficiently plugin

If you used the Proficiently plugin before, `jobhunt import-proficiently` copies `~/.proficiently` into the jobhunt data folder (`--from` and `--to` choose other folders). It never overwrites an existing file and never deletes the old folder. `/jobhunt:setup` offers it when it finds the old folder. jobhunt replaces the Proficiently plugin; uninstall that one when you are happy. Their command names differ (`/proficiently:...` and `/jobhunt:...`), so nothing collides in the meantime.

## Troubleshooting

Start with `jobhunt doctor` (Node, `pdflatex`, the service, the endpoint, the session, Chromium and the registration) and `jobhunt service status`.

- **See what the service is doing:** `jobhunt service logs -n 200`. The log file is `<data dir>/logs/service.log`.
- **`MCP_RUNNING` on `jobhunt login`:** the service holds the browser profile. Stop it, log in, start it: `jobhunt service stop`, `jobhunt login`, `jobhunt service start`. If you started a server by hand with `npm run serve`, stop that one instead.
- **Port in use** (`Dashboard port 8787 is already in use`): something else listens there, often a hand-started `npm run serve` or `npm run dashboard`, or a second copy of the service. Stop it, or move the service with `LINKEDIN_MCP_DASHBOARD_PORT` and `jobhunt service install`. The MCP port is `LINKEDIN_MCP_HTTP_PORT`.
- **Hand-started `npm run serve` conflicts with the service:** only one server may own the browser, and it is never taken over. A second server stays on standby (it answers `mcp_status` but refuses browser tools) or exits. Stop the hand-started one and use `jobhunt service`.
- **"browser busy: queued behind ..." / `BROWSER_BUSY`:** another action held the browser for the whole wait. Ask again, or raise `LINKEDIN_MCP_BROWSER_WAIT_MS` (and see the note on which variables reach the service).
- **`dist/serve.js not found; run npm run build first`** from `service install`: the plugin directory is not built. Run `npm ci && npm run build` there.
- **`path matches: no`** in `service status`: the unit points at an older plugin copy, or you set an allowlisted environment variable in your shell that the unit does not have. Build the new copy if needed and run `jobhunt service install` again.
- **Missing `pdflatex`:** `jobhunt doctor` warns. Install TeX Live (Linux) or MacTeX (macOS). Only compiling LaTeX PDFs needs it.
- **The form hook does nothing:** it needs `dist/cli-main.js` in the plugin directory. Build first.
- **`HUMANIZER_REQUIRED`:** run the humanizer on that exact text, then `record_humanized` with the final text. Any later edit to the text needs a new pass.
- **401 from the MCP endpoint, or the jobhunt tools missing in Claude Code:** run `jobhunt register`, then restart Claude Code or reconnect with `/mcp`. See [Connect Claude Code](docs/connect/claude.md).
- **Linux without a display (headless, SSH):** `jobhunt login` opens a visible browser and cannot run there. Run it from a desktop session. A virtual display (for example `xvfb-run`) has not been tested; the [smoke checklist](docs/jobhunt-smoke-checklist.md) lists this as a caveat to confirm.
- **The service stops when you log out (Linux):** run `loginctl enable-linger $USER`.

## Updating and maintainers

- **Receiving updates:** users get a new plugin version only when `version` in `.claude-plugin/plugin.json` is bumped (keep `package.json` at the same version; a test checks they match). After updating, rebuild and reinstall the service (see [The background service](#the-background-service)).
- **Upstream skills:** the skills in `skills/` are copies of the Proficiently skills and the humanizer skill, with the upstream commits recorded in `skills/UPSTREAM.json`. `npm run vendor:upstream -- --update` never overwrites; it writes an `upstream-<name>.patch` for you to apply with `git apply --3way`. The vendored files carry local edits (listed in [docs/vendored-skills-local-edits.md](docs/vendored-skills-local-edits.md)); an upstream patch will conflict with those, so resolve it by hand and keep the local behavior.
- **Tests:** `npm test` (unit and fixture tests, no network), `npm run typecheck`, and the [manual smoke checklist](docs/jobhunt-smoke-checklist.md) for what automated tests cannot cover. The tests in `tests/plugin/gates.test.ts` run the built CLI in `dist/`, so rebuild (`npm run build`) after editing src/ before running the plugin tests; otherwise they run stale code and can fail or pass for the wrong reason.

## LinkedIn outreach (reference)

The rest of this file documents the outreach server that jobhunt runs: its tools, dashboard, safety rules and the optional Tailscale setup.

Nothing is sent without a prepared approval id. The installed service runs read-only and draft-only scheduled routines, and none is scheduled by default.

### Features

**Outreach from an AI client**

| Area | What it does | Tools |
|---|---|---|
| Campaigns | A campaign per job you applied to; update, list, inspect | `create_campaign` (returns the existing campaign for the same company and role), `create_campaign_from_job`, `add_campaign_for_job`, `update_campaign`, `archive_campaign`, `unarchive_campaign`, `list_campaigns`, `get_campaign`, `list_targets` |
| People | Search a company, rank by role fit, persona, degree and mutuals; notes | `search_people`, `list_connections` (a live LinkedIn search, not a stored read), `get_person` (stored data only), `refresh_people`, `resolve_unknown`, `set_person_note` |
| Connection requests | With or without a note, sent only after approval | `prepare_connection_request`, `prepare_connection_requests`, `send_connection_request`, `check_accepted_connections` (20 profiles per call by default), `clear_accepted_connection` |
| Messages | Drafting context, messages and follow-ups, sent only after approval | `get_outreach_context`, `prepare_message`, `prepare_follow_up`, `record_humanized`, `send_message`, `list_approvals`, `cancel_approval`, `clear_follow_up`, `log_reply` |
| Today | Read the Today list from stored data, clear one person off a rung (a cleared draft also loses its approval), snooze or unsnooze someone | `get_today`, `clear_today_item`, `snooze_person`, `unsnooze_person` |
| Replies | Read the Focused inbox list without opening threads; read one chosen person's thread (it logs the reply for the stats, once per message); rate it | `check_inbox`, `check_replies`, `rate_thread` |
| Jobs | Search postings (newest first, fully remote hidden), track the pipeline, score fit | `search_jobs`, `save_discovered_job`, `save_job_description`, `list_jobs`, `get_job` (stored data only), `score_job_fit`, `set_job_status`, `restore_job`, `record_submission`, `add_job_for_campaign`, `add_applied_job` (deprecated: use `save_discovered_job` and `record_submission`) |
| Profile and variants | Candidate profile for fit and drafting; message variants | `save_my_profile`, `get_my_profile`, `save_variant`, `list_variants` |
| Photos and logos | On-demand capture, paced, 10 per call | `capture_media` |
| Stats, settings, data | Stats, pacing (`get_settings` also shows the sends left today and this week), quiet hours, daily goals, export and import. Caps have ceilings on write: 25 connection requests a day, 100 a week, 50 messages a day | `get_outreach_stats`, `get_settings`, `update_settings`, `export_data`, `import_data` |
| Session and runtime | Sign-in, readiness, closing a stuck messaging overlay, who owns the browser, and a no-browser health view in `mcp_status` (data version, pending drafts, caps left, scheduler and action errors) | `auth_status`, `is_ready` (deprecated: use `auth_status`), `close_overlay`, `mcp_status` |
| Scheduled tasks and notifications | Daily read/draft routines in the central service, review notifications | `create_scheduled_task`, `list_scheduled_tasks`, `cancel_scheduled_task`, `list_notifications`, `mark_notification` |

**Dashboard (J\*b Hunt)**: Board (kanban and list of applied jobs, archive with undo, restore, job drawer with fit and best contacts), Outreach (who replied, accepted or is due a follow-up; read thread and draft; edit; review; "Yes, send to <name>"), Campaigns, Insights (KPIs, send-time heatmap, pipeline, leaderboard) and Settings (daily goals, variants). It runs inside the service.

**Safety**: single-use approvals with a 15 minute life; `[ ] < > { }` and look-alikes refused on every send path; placeholder, recipient, duplicate, pacing and quiet-hours checks at send time; a canceled approval is never sent; one MCP, one Chromium and one dashboard at a time; shutdown waits for a send in progress.

**Added in v2**: the J\*b Hunt dashboard redesign, inbox reading without opening threads (`check_inbox`, single-person `check_replies`, `rate_thread`), sending from the dashboard with review and confirm, the forbidden-character rule, stronger approval checks, and the one-MCP lock with standby and `mcp_status`.

State file version is 4 in the current build (an upgrade writes a `state.json.v<N>.bak` for the older version once; unsupported versions are rejected with `STATE_VERSION`).

New error codes: `APPROVAL_CANCELED` (approval was canceled before send),
`PROFILE_MISSING` (no saved profile for fit/draft), `NOT_DUE` (follow-up window
not open), `STATE_VERSION` (unsupported state version on import), `HUMANIZER_REQUIRED`
(text not recorded as humanized), `BROWSER_BUSY` (waited for the browser and it stayed busy).

### Connect other MCP clients

Claude Code is connected for you by `jobhunt register` ([Connect Claude Code](docs/connect/claude.md)). For another stdio client from a source checkout (`npm install`, then `npx playwright install chromium`), a config like this works, but a stdio server cannot run while the service holds the browser:

```json
{
  "mcpServers": {
    "linkedin-outreach": {
      "command": "npx",
      "args": ["tsx", "/absolute/path/to/linkedin-mcp/src/index.ts"],
      "env": {}
    }
  }
}
```

Or build once and point at `dist/index.js` with `node`. Clients on other devices use the service over Tailscale (below), with guides for [Claude Code](docs/connect/claude.md), [Codex](docs/connect/codex.md) and [Muse](docs/connect/muse.md).

### Typical session

1. "I applied to Staff Engineer at Acme. Here is the job description: ..."
   → `create_campaign`
2. "Find people there and rank them." → `search_people`
3. "Connect with Dana and Sam, mention the platform team." → two
   `prepare_connection_request` previews, then `send_connection_request` after you
   approve each one
4. Later: "Check if anybody accepted." → `check_accepted_connections`
5. "Draft an advice-first message for Dana." → `get_outreach_context`, then
   `prepare_message`, then `send_message` after approval

Messages and connection notes are locked in two layers. First, the characters
`[ ] < > { }` (and look-alikes such as `〈 〉 ‹ › 【 】 ❴ ❵ ⟦ ⟧ ⟪ ⟫ 《 》 « »`) are never
sent, so a leftover `{{name}}`, `[name]` or `[company]` is refused with
`FORBIDDEN_CHARACTERS`. Second, a template token written without brackets, such as
`%first_name%` or `__company__`, is refused with `UNRESOLVED_PLACEHOLDER`. Both fire in
`prepare_message`, `prepare_connection_request` and again on the send path, before any
approval exists. Variants can keep tokens — fill them with this person's real details
when you write the draft.

Connection requests work with or without a note: when `prepare_connection_request`
gets no note, `send_connection_request` clicks Send directly and never opens the
note box. When a note is supplied but LinkedIn withholds the box (for example,
you are out of free custom notes), it raises `NOTE_UNAVAILABLE` before sending
anything; retry without a note if you still want to connect.

#### Job search

- `search_jobs` — search LinkedIn job postings by role and location. Sorted most recent
  first; fully-remote postings are hidden and hybrid and on-site are kept. Read-only
  on LinkedIn, and records what it finds.
- `list_jobs` — list stored job records, newest first, optionally filtered by status or company.
- `set_job_status` — move a stored job through `new` → `campaign_started` → `applied` → `phone_screen` →
  `onsite` → `offer` / `rejected`, or `skipped`, with an optional note.
- `add_job_for_campaign` — create a job record for a campaign that has none, so a
  job you applied to directly (never found through `search_jobs`) can still be
  tracked through the interview pipeline. Fields default from the campaign; call
  it again for the same campaign and you get the existing job back, unchanged.

`search_jobs` looks for postings matching a role in a place you name, and hides
postings that are fully remote — hybrid and on-site are both welcome. The place
is looked up with LinkedIn's own location lookup and the one actually searched is
returned as `searchedLocation` (an unknown place is an error, not a silent search
of some other city; "Calgary, AB" works, "Springfield, IL" is never matched to a
different state). Results come
back ordered by how recently they were posted, and each one is stored so you can
track it with `set_job_status` later. Searching is read-only: it never applies to
anything. The `/jobhunt:search` skill adds the other sources and the fit ranking.

**Form-fill hook.** See [Humanizer](#humanizer): the plugin's `PreToolUse` hook gates long values typed with Claude in Chrome's `form_input`.

#### Profile photos and logos

Picture capture is off until you ask for it. Any browser work the server already
does — a people search, a profile read, resolving a campaign's company — also
screenshots the photo or logo that was already on screen, at no extra page load.

To fill in the pictures for people and companies already stored:

> "Backfill profile photos for the Acme campaign." → `capture_media`

`capture_media` visits at most 10 entities per call by default, pacing every
page load the same way sends are paced, and reports what it captured, what
failed, and what is left. Call it again to continue; it never revisits something
it already has, and it never runs on its own.

Images live in `media/people/` and `media/companies/` inside the outreach data
directory (`~/.local/share/linkedin-mcp/`), mode `0600`, alongside `state.db`. Nothing is
copied into this repository.

### Optional: reach the service from other devices over Tailnet

The installed service already runs the MCP over Streamable HTTP on `127.0.0.1`. To let your laptop's Claude
Code, Codex and the Muse app talk to it, Tailscale Serve publishes it on your Tailnet over HTTPS. They
share one database, one scheduler and one guarded browser profile. You do not need this for jobhunt on one machine.

```text
Claude / Codex on laptop ─┐
Muse personal app ────────┼─ Tailnet-only HTTPS ─┐
                           │                      v
                           └──────── workstation MCP service
                                                    |- shared database
                                                    |- scheduler + notifications
                                                    `- one guarded browser profile
```

`jobhunt service install` copies `LINKEDIN_MCP_ALLOWED_HOSTS` and `LINKEDIN_MCP_TAILSCALE_LOGINS` into the unit (see [Environment variables](#environment-variables)), so export them in your shell, run `jobhunt service install` again, then publish the port:

```bash
export LINKEDIN_MCP_ALLOWED_HOSTS=<host>.<tailnet>.ts.net
jobhunt service install
tailscale serve --bg --https=443 http://127.0.0.1:8788
```

Guides: [Tailscale Serve and tokens](docs/connect/tailscale-serve.md) (includes a manual laptop to
desktop checklist), [Claude Code](docs/connect/claude.md), [Codex](docs/connect/codex.md),
[Muse](docs/connect/muse.md).

**Security model**

- The server binds to loopback only; the only way in from another device is Tailscale Serve on your Tailnet.
- Every request needs a per-client bearer token (`claude`, `codex`, `muse`) from `clients.json` (mode 0600).
  Tokens are read on each request, so `npm run clients -- rotate|revoke <name>` applies immediately.
  `list` never prints a token.
- The `Host` header is checked against loopback plus `LINKEDIN_MCP_ALLOWED_HOSTS`, and optionally the
  Tailscale login against `LINKEDIN_MCP_TAILSCALE_LOGINS`.
- Every authenticated request is appended to `audit.log` with the client name, method and tool (never the token). Refused requests (401/403/404) are not logged.
- Muse cannot see or call `send_message`, `send_connection_request`, `auth_status`, `close_overlay`,
  `capture_media`, `export_data`, `import_data` or `update_settings` (it can still read them with
  `get_settings`).
- Scheduled tasks never send. Every send still needs a fresh approval and your explicit go-ahead.
- Tailscale's own header and `Host` behaviour is covered by the manual checklist, not by automated tests.

**SQLite state.** State lives in `state.db` (WAL). On first start an existing `state.json` is migrated
and kept as `state.json.migrated`. Rotating backups (`.bak-N`) and snapshots are written beside it, and
JSON export/import still work. This needs Node >= 22.13.

**Scheduled routines** (run only inside the service, under the browser lock; interactive work has priority).
Nothing is scheduled by default: the owner or Muse creates a task with `create_scheduled_task`, at most one
enabled task per routine, each on a daily schedule.

| Routine | Effect of one run |
| --- | --- |
| connection review | checks up to 10 pending invitations, least recently checked first; summary + notification on acceptances |
| reply review | needs `marks_thread_read`; reads up to 10 threads with new replies and flags those needing an answer (bounded packet + notification). It does not draft |
| follow-up review | due list + notification; no browser work |
| daily briefing | pacing, pending approvals, active tasks and failed or delayed runs |
| draft generation | drafts first messages and due follow-ups (at most 5) as approvals for review; skips people with an unsent draft; never drafts replies |

Replies are drafted in the dashboard (Outreach, "Read & draft") or by asking an AI client; no routine drafts them.
Opening a thread can mark it read, so `reply_review` must be created with
`acknowledgeSideEffects: ["marks_thread_read"]`. Notifications appear through `list_notifications` and the
dashboard's notifications strip.

### Commands

| command | purpose |
|---|---|
| `jobhunt service install\|start\|stop\|restart\|status\|uninstall\|logs` | the always-on service (see above) |
| `jobhunt open`, `jobhunt doctor`, `jobhunt bootstrap`, `jobhunt login`, `jobhunt register` | open the dashboard, check the install, build and fetch the browser, sign in to LinkedIn, connect Claude Code |
| `jobhunt humanize`, `jobhunt hook`, `jobhunt import-proficiently` | humanizer ledger, Claude Code hook entry point, data import |
| `npm run login` | the same sign-in from a source checkout (refreshes an expired session) |
| `npm run mcp` | run a stdio server (what a stdio client launches) |
| `npm run serve` | run the central Streamable HTTP service by hand, with the scheduler (the installed service does this for you) |
| `npm run clients -- list\|rotate <name>\|revoke <name>` | manage per-client bearer tokens (also `jobhunt clients ...`) |
| `npm test` | unit and fixture tests, no network |
| `npm run typecheck` | strict TypeScript check |
| `LINKEDIN_SMOKE=1 npm run smoke -- --company "Acme"` | read-only live search, never sends |
| `npm run smoke` | refuses to run without the `LINKEDIN_SMOKE=1` env var by design |
| `npm run dashboard` | standalone cockpit over the local state (local edits only; no browser, no sending); not needed when the service runs |
| `npm run vendor:upstream -- --update` | write a patch for upstream skill changes (maintainers) |

### Dashboard

The installed service serves it. Run `jobhunt open` to print the address with its token and open it; it is `http://127.0.0.1:8787/` and `LINKEDIN_MCP_DASHBOARD_PORT` moves it. You do not start it by hand.

`npm run dashboard` is a standalone variant over the same state file for a checkout with no service. It never opens a browser and uses the same port, so it cannot run while the service is up unless you set `LINKEDIN_MCP_DASHBOARD_PORT` to a free port.

Tabs (each has its own URL hash, so a reload or the Back button returns you to it,
including an open campaign or person): **Board** (applied jobs as a kanban or list,
with a Campaign started column for jobs whose outreach began before applying,
archive with undo, job drawer with fit and best contacts), **Outreach** (who replied,
accepted or is due a follow-up; read thread and draft; review; send), **Campaigns**
(archive and restore with undo), **People**, **Insights** (KPIs, send-time heatmap,
pipeline, leaderboard, funnel, rates, pacing against your caps) and **Settings**
(caps, goals, quiet hours, variants). A status strip shows whether the browser is running an action and how many requests are waiting.

The standalone dashboard writes local data only: settings, archiving and restoring
campaigns, adding a job and moving it between stages, and clearing a stale Outreach rung.
Clearing an accepted person sets their target to `not_reached_out`, clearing a reply
sets the replied target to `messaged`, and clearing a draft appends a `draft_cleared`
marker so a prepared draft that is no longer worth sending stops waiting on you. None
of them records a send, so the funnel and pacing stay accurate. Entries whose reply was
logged outside a campaign have no target to move and are reported as skipped.

High-scoring people render as cards; **see all N in People** opens the People tab
scoped to exactly those people, with a "show everyone" link to drop the scope.

People and Campaigns each have an **export CSV** button next to their
filter bar — it exports exactly the rows the current filters and search leave on
screen, not the whole table.

Everything is computed server-side from the store; the page only renders. Access
requires the token in the URL it prints. The token is stored in `dashboard-token` in the
data directory, so the URL is stable across restarts and can be bookmarked; set
`LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN=1` for one start to issue a new one. The page keeps
the token for its tab, sends it as a header (never in an API URL, and `?t=` is accepted
only on reads) and removes it from the address bar. The server also checks the `Host`
header (loopback and its own port only), requires a matching `Origin` on every write,
and sends a Content-Security-Policy, `nosniff` and `no-referrer`. Together that is a guard
against another web page reading or changing your outreach data through your browser;
it is not a defence against another program running as you.

### Dashboard actions

When the service is running, the dashboard on its URL can act on **Replied** and
accepted people, not just show them. Everything goes through the same checks as the
`send_message` tool.

- **Read thread and draft** opens that one person's LinkedIn thread, saves it, and has
  Claude draft a reply. The draft is a suggestion only; nothing is sent.
- **Edit or write your own** in the box. Live checks show problems as you type
  (forbidden characters, repeated text, quiet hours, pacing).
- **Review** prepares an approval for exactly that text. The button then reads
  "Yes, send to <name>", and the send is refused if the text, person, or approval no
  longer match what you reviewed.
- The characters `[ ] < > { }` are never sent. Text containing them cannot be reviewed.
- Claude drafting runs through your local `claude` CLI with no tools, so it can only
  return text.
- The standalone `npm run dashboard` cannot do any of this (it has no browser): the
  buttons answer "start the MCP to use this".

### One MCP at a time

Only one MCP server may drive the browser profile. The server that starts first takes
a lock (`mcp.lock` in the data directory) and stays active. A second one starts in
**standby**: it serves `mcp_status` but refuses browser tools until it is active.

- `mcp_status` reports whether this server is active or on standby, where the
  dashboard is, and the browser queue.
- A standby never asks the active server to step down and never signals it. If the owner
  exits (or was still starting), the standby takes the browser on its next tool call. While
  the owner is alive, browser tools answer `MCP_STANDBY`: use the owner's session, or stop it
  and retry.
- If the owner's dashboard stops answering, it shows a "Disconnected" banner.
- `jobhunt login`, `npm run login` and `npm run smoke` refuse to run while an MCP server is running.

### Manual end-to-end check

For the jobhunt install itself (marketplace, service, humanizer, queue) use the [smoke checklist](docs/jobhunt-smoke-checklist.md). This is the older outreach-only check. Run once with a real account, in order; stop at the first failure. Stop the service first (`jobhunt service stop`) because steps 1 and 2 need the browser profile.

1. `jobhunt login` (or `npm run login`) — complete sign-in; the command prints "Session stored."
2. `npm run mcp` in one terminal; it must not crash before the client connects.
3. In the client, call `auth_status` → `{ok: true}`.
4. Create a campaign with a real JD.
5. `search_people` → ranked people with score breakdowns.
6. `prepare_connection_request` → preview, char count, expiry. Do **not** send yet.
7. `send_connection_request` with that id → status `sent`; confirm on LinkedIn.
8. Call `send_connection_request` again with the same id → `APPROVAL_USED`.
9. `check_accepted_connections` → returns `stillPending` for that person.
10. `get_outreach_context` → includes the stored JD and prior note.
11. Set `invitesPerDay` to 0 via `update_settings`, then `prepare_connection_request`
    → `RATE_LIMITED`; then set it back to `10`.
12. Confirm `state.json` is mode `0600`, `logs/actions.jsonl` has one line for the send with
    `outcome: "ok"` (and one with `code: "AMBIGUOUS_WRITE"` if any step failed that way), and
    `screenshots/` only contains entries if a step actually failed.
13. `search_jobs` for a real role and city → recent postings, none of them fully
    remote. Run it again → `discovered` is 0 and no duplicates appear in `list_jobs`.

### Parsing and fixtures

LinkedIn serves search and profile results from a client-rendered page whose CSS
class names are generated per build, so the parsers key on stable structure
instead: `role="listitem"` result cards, `componentkey="job-card-component-ref-<id>"`
job cards, and the `aria-label="… Verified Profile <degree>"` profile label. When a
page yields no cards and shows no explicit no-results marker, the call fails with
`SELECTOR_FAILED` and a screenshot rather than reporting an empty success — a layout
change must never look like "no results". To refresh the fixtures after such a
change, capture a live page with `tsx scripts/capture-fixture.ts <search|profile|jobs>`,
sanitize a copy into `tests/fixtures/`, and commit it.

### Safety model

- Reads are free to call. Writes require an approval id that expires in 15 minutes
  and can be used once.
- Pacing caps default to 10 invites/day, 40/week, 25 messages/day with 3–9s jitter.
- Quiet hours are off by default; once enabled via `update_settings`
  (`quietHoursEnabled`, `quietHoursStartHour`, `quietHoursEndHour`, local time),
  preparing or sending a connection request or message inside the window fails
  with `QUIET_HOURS` instead of jittering into the middle of the night.
- An ambiguous send marks the target `unknown` and is never retried automatically —
  check LinkedIn manually.
- Everything is stored locally. Nothing is sent anywhere except LinkedIn.

## Credits

The packaged skills in `skills/` are built on two MIT licensed open source projects:

- [proficiently-claude-skills](https://github.com/proficientlyjobs/proficiently-claude-skills): the job search, tailor-resume, cover-letter, apply, network-scan, setup and Telegram skills.
- [humanizer](https://github.com/blader/humanizer): the writing skill behind the humanizer gate.

Both are declared MIT, see `LICENSES/`. The exact upstream commits are recorded in `skills/UPSTREAM.json`.

### Licenses

jobhunt itself is MIT licensed (see `LICENSE`). Security notes are in `SECURITY.md`; contributor setup is in `CONTRIBUTING.md`.

The Proficiently repository ships without a LICENSE file or copyright line (it declares MIT in its plugin manifest and README only), so `LICENSES/proficiently-claude-skills-MIT.txt` is a standard MIT text with an explanatory note, attributed to "Proficiently"; confirm with the upstream author if you redistribute.

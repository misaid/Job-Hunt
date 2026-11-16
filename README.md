# jobhunt

**An AI job-search assistant for Claude Code that runs on your own machine.**

Describe the roles you want in plain language. jobhunt searches several job sources, scores each posting against your profile, tailors your resume and cover letter, fills in the application up to the review page, and handles LinkedIn outreach. You approve every message and press Submit yourself.

## What it does

- **Finds jobs** across LinkedIn, Indeed and hiring.cafe, then ranks them by how well they fit you.
- **Tailors your documents**: a resume and cover letter written for each posting, checked by a humanizer pass so they read like you.
- **Fills applications** (Greenhouse, Lever, Workday) in your own Chrome, stopping at the review page.
- **Runs outreach**: finds people at the company, sends connection requests, drafts messages and follow-ups.
- **Tracks everything** on a local dashboard: your board, replies waiting for you, campaigns and stats.
- **Stays local**: your data lives on your machine, and nothing is sent without your approval.

## Example prompts

| You say | What happens |
|---|---|
| "Find backend engineer jobs in Berlin and remote" | Searches every source, scores and ranks the results |
| "Start a campaign for the data analyst role at Acme" | Finds people at Acme and sends connection requests with no note |
| "Tailor my resume for this posting: <link>" | Edits the closest resume variant for that job |
| "Apply to the top three" | Fills each form up to the review page and hands it back to you |
| "I submitted the Acme application" | Records it as applied and continues outreach |
| "Draft a follow-up for Sam" | Writes a draft and waits for your approval before anything is sent |

> **Heads up:** automating LinkedIn is against LinkedIn's User Agreement. jobhunt keeps volume low (10 connection requests a day, 40 a week) and a human approves every message, which reduces but does not remove the risk of account restriction. Use an account you are willing to risk. It is not affiliated with LinkedIn, Indeed or any job board.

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

You need Node 22.13 or newer (22.22.2 or newer to run the tests) and [Claude Code](https://claude.com/claude-code). The full list is under Requirements below.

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

3. Check it worked: `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" doctor` (or `jobhunt doctor` if the command is on your PATH) should report no errors, and the dashboard address from setup should open. If not, see [Troubleshooting](https://github.com/misaid/linkedin-mcp/wiki/Troubleshooting).
4. Ask for something: **"find product manager jobs in Austin and remote"**.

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

## Documentation

The full documentation is in the [wiki](https://github.com/misaid/linkedin-mcp/wiki).

| Topic | Page |
|---|---|
| Install, requirements, where your data lives | [Getting started](https://github.com/misaid/linkedin-mcp/wiki/Getting-Started) |
| Search, campaign, apply, submitted | [The jobhunt flow](https://github.com/misaid/linkedin-mcp/wiki/The-Jobhunt-Flow) |
| Using the dashboard | [Dashboard](https://github.com/misaid/linkedin-mcp/wiki/Dashboard) |
| The always-on service, environment variables, the one browser | [Background service](https://github.com/misaid/linkedin-mcp/wiki/Background-Service) |
| MCP tools, session examples, error codes | [Outreach tools](https://github.com/misaid/linkedin-mcp/wiki/Outreach-Tools) |
| Message variants and the humanizer | [Humanizer and variants](https://github.com/misaid/linkedin-mcp/wiki/Humanizer-and-Variants) |
| Other devices and other AI clients (Tailscale) | [Remote access](https://github.com/misaid/linkedin-mcp/wiki/Remote-Access) |
| Safety rules and caps | [Safety model](https://github.com/misaid/linkedin-mcp/wiki/Safety-Model) |
| Something is wrong | [Troubleshooting](https://github.com/misaid/linkedin-mcp/wiki/Troubleshooting) |
| Tests, maintainers, upstream skills | [Development](https://github.com/misaid/linkedin-mcp/wiki/Development) |

In the repository: [smoke checklist](docs/jobhunt-smoke-checklist.md), [agent briefing prompt](docs/jobhunt-agent-prompt.md), [connect guides](docs/connect), [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and the [brand kit](https://github.com/misaid/linkedin-mcp/wiki/Brand).

## Credits

The packaged skills in `skills/` are built on two MIT licensed open source projects:

- [proficiently-claude-skills](https://github.com/proficientlyjobs/proficiently-claude-skills): the job search, tailor-resume, cover-letter, apply, network-scan, setup and Telegram skills.
- [humanizer](https://github.com/blader/humanizer): the writing skill behind the humanizer gate.

Both are declared MIT, see `LICENSES/`. The exact upstream commits are recorded in `skills/UPSTREAM.json`.

### Licenses

jobhunt itself is MIT licensed (see `LICENSE`). Security notes are in `SECURITY.md`; contributor setup is in `CONTRIBUTING.md`.

The Proficiently repository ships without a LICENSE file or copyright line (it declares MIT in its plugin manifest and README only), so `LICENSES/proficiently-claude-skills-MIT.txt` is a standard MIT text with an explanatory note, attributed to "Proficiently"; confirm with the upstream author if you redistribute.

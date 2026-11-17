<p align="center">
  <img src="docs/images/banner.svg" alt="J*b Hunt" width="100%">
</p>

<p align="center">
  <a href="https://github.com/misaid/linkedin-mcp/actions"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/misaid/linkedin-mcp/ci.yml?branch=main&label=CI"></a>
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="Platforms" src="https://img.shields.io/badge/service-Linux%20%C2%B7%20macOS-lightgrey">
  <img alt="Built with" src="https://img.shields.io/badge/built%20with-TypeScript%20%C2%B7%20MCP%20%C2%B7%20React-orange">
</p>

**jobhunt** (J\*b Hunt) is an AI job-search assistant for [Claude Code](https://claude.com/claude-code)
that runs on your own machine. Describe the roles you want in plain language. It
searches several job sources, scores each posting against your profile, tailors
your resume and cover letter, fills in the application up to the review page, and
handles LinkedIn outreach. You approve every message and press Submit yourself.

<p align="center">
  <img src="docs/images/board.png" alt="The Board: applications in columns from Campaign started to Offer, each card showing a fit score, how long it has gone without a reply and the next move" width="900">
</p>

### At a glance

| | |
|---|---|
| **What it is** | A Claude Code plugin: skills for the workflow, an MCP server for the tools, and a local dashboard for the overview. |
| **Stack** | TypeScript on Node 22 · MCP SDK · SQLite (`node:sqlite`) · Playwright · React 19 + Tailwind 4 · motion, cmdk, Sonner, Recharts. |
| **Quality** | 2,080 tests across 191 files (vitest), type-checked server and web builds, CI on every pull request. |
| **Interesting problems** | Automating a site that does not want to be automated without sending anything unapproved, scoring and ranking jobs from several unlike sources, and keeping one browser session shared safely between a service and an agent. |

### Engineering highlights

- **A human gate on every send.** Messages are drafts until you approve them. The
  review step shows exactly what goes out and to whom, binds the approval to that
  text, and refuses to send if the text changed. An outcome that is unknown is
  never retried; you check LinkedIn yourself.
- **Local first.** Jobs, people, campaigns and drafts live in a SQLite file under
  `~/.jobhunt`. The dashboard reads from it. Nothing leaves your machine except the
  requests you approve.
- **Low volume by design.** Hard caps of 10 connection requests a day and 40 a
  week, enforced in the tools, not left to the prompt.
- **One browser, owned by one service.** A background service holds the single
  LinkedIn session. The agent and the dashboard both go through it, so two
  clients never fight over the same page.
- **Writing that reads like you.** Resumes, cover letters and messages pass a
  humanizer check before they are saved, and message variants are templates with
  bracketed placeholders you control.
- **A dashboard that earns its place.** Board, Outreach triage with keyboard
  shortcuts, campaigns, people and insights, with a command palette, themed
  light and dark, reduced-motion support and focus handling on every dialog.

> **Heads up.** Automating LinkedIn is against LinkedIn's User Agreement. jobhunt
> keeps volume low and a human approves every message, which reduces but does not
> remove the risk of account restriction. Use an account you are willing to risk.
> It is not affiliated with LinkedIn, Indeed or any job board.

## Contents

- [Features](#features)
- [Screenshots](#screenshots)
- [Example prompts](#example-prompts)
- [The flow in six lines](#the-flow-in-six-lines)
- [Quick start](#quick-start)
- [Try the dashboard without LinkedIn](#try-the-dashboard-without-linkedin)
- [Requirements](#requirements)
- [Documentation](#documentation)
- [Credits and licenses](#credits-and-licenses)

## Features

**Search and score**
- Searches LinkedIn, Indeed and hiring.cafe from one request, with several titles
  and places at once.
- Every job is saved, fit-scored against your profile (skills, title, location)
  and ranked. Each job then gets a choice: apply now, campaign first, or skip.

**Documents**
- A resume and cover letter written for each posting, from your own resume
  variants, compiled to PDF if your variants are LaTeX.
- A humanizer pass on everything written in your name.

**Applications**
- Fills Greenhouse, Lever and Workday forms in your own Chrome, up to the review
  page. You tick the consent boxes and press Submit.
- Saying "submitted" records the job as applied. Saying it twice duplicates
  nothing.

**Outreach**
- Finds people at the company, sends connection requests without a note, and
  drafts messages and follow-ups for your approval.
- Tracks who accepted, who replied and who is waiting on you, with snooze and
  per-person notes.

**Dashboard**
- Board, Outreach, Campaigns, People, Insights and Settings. Press Ctrl/Cmd-K to
  jump to any tab, job, person or campaign, and `?` for the keyboard shortcuts.

Not in scope: submitting applications for you, sending anything unapproved, and
bulk or high-volume outreach.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/outreach.png" alt="Outreach: the queue of replies waiting, the open thread with a draft button, and why this person scored 82"><br><sub><b>Outreach</b>: who replied, what they said, and a draft that waits for you.</sub></td>
    <td width="50%"><img src="docs/images/campaigns.png" alt="Campaigns: one card per company and role showing targets, contacted, accepted and replied counts"><br><sub><b>Campaigns</b>: one card per company, from targets found to replies.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/insights.png" alt="Insights: accept and reply rates, a send-time heatmap, the job pipeline and what needs attention"><br><sub><b>Insights</b>: accept and reply rates, when your sends land, and what needs you.</sub></td>
    <td width="50%"><img src="docs/images/banner.svg" alt="J*b Hunt banner"><br><sub><b>Open source</b>: MIT, written in TypeScript.</sub></td>
  </tr>
</table>

<sub>Screenshots are rendered from the real dashboard on fake demo data.</sub>

## Example prompts

| You say | What happens |
|---|---|
| "Find backend engineer jobs in Berlin and remote" | Searches every source, scores and ranks the results |
| "Start a campaign for the data analyst role at Acme" | Finds people at Acme and sends connection requests with no note |
| "Tailor my resume for this posting: <link>" | Edits the closest resume variant for that job |
| "Apply to the top three" | Fills each form up to the review page and hands it back to you |
| "I submitted the Acme application" | Records it as applied and continues outreach |
| "Draft a follow-up for Sam" | Writes a draft and waits for your approval before anything is sent |

## The flow in six lines

1. **Search**: one request, several titles and places; every job is saved, fit-scored and ranked.
2. **Pick** per job: apply now, campaign first (look for a referral before applying), or skip.
3. **Campaign first**: connection requests go out without a note within the caps; messages are drafted, never sent without your approval.
4. **Apply**: resume tailored, cover letter written, form filled in your own Chrome up to the review page. You tick the consent boxes and press Submit.
5. **Say "submitted"**: the job is recorded as applied (saying it twice duplicates nothing) and its campaign starts or continues.
6. **Approve outreach**: messages and follow-ups wait as drafts until you approve each one.

## Quick start

You need Node 22.13 or newer and [Claude Code](https://claude.com/claude-code). The full list is under [Requirements](#requirements).

1. In Claude Code, add the plugin:

   ```
   /plugin marketplace add misaid/linkedin-mcp
   /plugin install jobhunt@jobhunt
   ```

2. Run setup and answer its questions:

   ```
   /jobhunt:setup
   ```

   It builds the plugin, creates your data folder (`~/.jobhunt`), asks for your resume variants, preferences and work history, signs you in to LinkedIn (a browser window opens once), installs the background service, connects Claude Code to it and prints your dashboard address.

3. Check it worked: `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" doctor` (or `jobhunt doctor` if the command is on your PATH) should report no errors, and the dashboard address from setup should open. If not, see [Troubleshooting](https://github.com/misaid/linkedin-mcp/wiki/Troubleshooting).
4. Ask for something: **"find product manager jobs in Austin and remote"**.

Setup is safe to run again: it checks what exists and does only what is missing. To brief another agent on jobhunt and its tools, give it the [agent briefing prompt](docs/jobhunt-agent-prompt.md).

## Try the dashboard without LinkedIn

This runs the dashboard on fake data. It never touches LinkedIn or your files.

```bash
git clone https://github.com/misaid/linkedin-mcp && cd linkedin-mcp
npm ci && npx vite build
npx tsx scripts/demo-dashboard.ts 8899
```

Open the address it prints (it ends in `?t=demo-token`) and try the tabs: Board, Outreach (turn on Triage mode), Campaigns, People, Insights, Settings. Press Ctrl+C to stop and delete the fake data.

## Requirements

- **Node >= 22.13** (SQLite state uses `node:sqlite`). Running the test suite (dev dependencies such as jsdom) needs Node >= 22.22.2.
- **Claude Code**.
- **Claude in Chrome**, the Chrome extension that lets Claude Code drive your own Chrome. jobhunt uses it for hiring.cafe, the Indeed "Jobs for you" feed, reading postings that are not on LinkedIn, and filling applications. Without it those steps are skipped and reported.
- **The Indeed connector** (optional). A claude.ai connector you switch on yourself in your claude.ai connector settings; a plugin cannot do that for you. Without it Indeed search is skipped and reported.
- **A LaTeX distribution with `pdflatex`** for compiling resumes and cover letters (TeX Live on Linux, MacTeX on macOS). Only needed if your resume variants are LaTeX; a plain resume file works without it.
- **Linux (systemd user service) or macOS (launchd)** for the always-on service. Windows is not supported for the service; use WSL.
- A LinkedIn account you are willing to use for this.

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

In the repository: [agent briefing prompt](docs/jobhunt-agent-prompt.md), [connect guides](docs/connect), [CONTRIBUTING.md](CONTRIBUTING.md), [SECURITY.md](SECURITY.md) and the [brand kit](https://github.com/misaid/linkedin-mcp/wiki/Brand).

## Credits and licenses

The packaged skills in `skills/` are built on two MIT licensed open source projects:

- [proficiently-claude-skills](https://github.com/proficientlyjobs/proficiently-claude-skills): the job search, tailor-resume, cover-letter, apply, network-scan and setup skills.
- [humanizer](https://github.com/blader/humanizer): the writing skill behind the humanizer gate.

Both are declared MIT, see `LICENSES/`. The exact upstream commits are recorded in `skills/UPSTREAM.json`.

jobhunt itself is MIT licensed (see `LICENSE`). Security notes are in `SECURITY.md`; contributor setup is in `CONTRIBUTING.md`.

The Proficiently repository ships without a LICENSE file or copyright line (it declares MIT in its plugin manifest and README only), so `LICENSES/proficiently-claude-skills-MIT.txt` is a standard MIT text with an explanatory note, attributed to "Proficiently"; confirm with the upstream author if you redistribute.

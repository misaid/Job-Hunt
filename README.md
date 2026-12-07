<p align="center">
  <img src="docs/images/banner.svg" alt="Job Hunt" width="100%">
</p>

<p align="center">The AI job-search assistant for Claude Code, on your own machine.</p>

<p align="center">
  <a href="#quick-start"><b>Quick start</b></a> ·
  <a href="#screenshots">Screenshots</a> ·
  <a href="#example-prompts">Example prompts</a> ·
  <a href="https://github.com/misaid/linkedin-mcp/wiki">Docs</a> ·
  <a href="#credits">Credits</a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: light)" srcset="docs/images/hero-light.png">
    <img src="docs/images/hero.png" alt="The jobhunt dashboard on desktop, showing the Board with applications by stage, with a phone in front showing the Chat page answering which certifications and languages to learn, after reading the applied jobs and the profile with six tool calls, as a table of four" width="900">
  </picture>
</p>

<p align="center">
  <a href="https://github.com/misaid/linkedin-mcp/actions"><img alt="CI" src="https://img.shields.io/github/actions/workflow/status/misaid/linkedin-mcp/ci.yml?branch=main&label=CI"></a>
  <img alt="License" src="https://img.shields.io/badge/license-MIT-blue">
  <img alt="Platforms" src="https://img.shields.io/badge/service-Linux%20%C2%B7%20macOS-lightgrey">
  <img alt="Built with" src="https://img.shields.io/badge/built%20with-TypeScript%20%C2%B7%20MCP%20%C2%B7%20React-orange">
</p>

**Job Hunt** (`jobhunt`) is an AI job-search assistant for [Claude Code](https://claude.com/claude-code)
that runs on your own machine. Describe the roles you want in plain language. It
searches several job sources, scores each posting against your profile, tailors
your resume and cover letter, fills in the application up to the review page, and
handles LinkedIn outreach. You approve every message and press Submit yourself.

### At a glance

| | |
|---|---|
| **What it is** | A Claude Code plugin: skills for the workflow, an MCP server for the tools, and a local dashboard for the overview. |
| **Stack** | TypeScript on Node 22 · MCP SDK · SQLite (`node:sqlite`) · Playwright · React 19 + Tailwind 4 · motion, cmdk, Sonner, Recharts. |
| **Quality** | 3,636 tests across 303 files (vitest), type-checked server and web builds, CI on every pull request. |
| **Interesting problems** | Automating a site that does not want to be automated without sending anything unapproved, scoring and ranking jobs from several unlike sources, and keeping one browser session shared safely between a service and an agent. |

### Engineering highlights

- **A human gate on every send.** Messages are drafts until you approve them. The
  review step shows exactly what goes out and to whom, binds the approval to that
  text, and refuses to send if the text changed. An outcome that is unknown is
  never retried; you check LinkedIn yourself.
- **Local first.** Jobs, people, campaigns and drafts live in a SQLite file in the
  data directory (`~/.local/share/linkedin-mcp` by default). The dashboard reads from
  it. Nothing leaves your machine except the requests you approve and, if you turn on
  chat, the conversation and the tool results the chat sends to OpenRouter.
- **Low volume by design.** Hard caps of 10 connection requests a day and 40 a
  week, enforced in the tools, not left to the prompt.
- **One browser, owned by one service.** A background service drives one owned
  tab in your regular Chrome through the extension bridge by default. The
  service-owned headless Chromium is retained only as a deprecated fallback,
  and the agent and dashboard both go through the same browser session.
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
- [Agent harness](#agent-harness)
- [Quick start](#quick-start)
- [Try the dashboard without LinkedIn](#try-the-dashboard-without-linkedin)
- [Requirements](#requirements)
- [Documentation](#documentation)
- [Credits](#credits)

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
- Chat: ask an agent about your jobs and people and have it prepare drafts. It cannot
  send anything. See [Agent harness](#agent-harness).

Not in scope: submitting applications for you, sending anything unapproved, and
bulk or high-volume outreach.

## Screenshots

<table>
  <tr>
    <td width="50%"><img src="docs/images/outreach.png" alt="Outreach: the queue of replies waiting and the open thread with a draft button, with the person's fit score of 82 on their avatar"><br><sub><b>Outreach</b>: who replied, what they said, and a draft that waits for you.</sub></td>
    <td width="50%"><img src="docs/images/campaigns.png" alt="Campaigns: one card per company and role showing targets, contacted, accepted and replied counts"><br><sub><b>Campaigns</b>: one card per company, from targets found to replies.</sub></td>
  </tr>
  <tr>
    <td width="50%"><img src="docs/images/insights.png" alt="Insights: accept and reply rates, a send-time heatmap, the job pipeline and what needs attention"><br><sub><b>Insights</b>: accept and reply rates, send times, and what needs you.</sub></td>
    <td width="50%"><img src="docs/images/board.png" alt="The Board: applications in columns from Campaign started to Offer, each card showing a fit score, how long it has gone without a reply and the next move"><br><sub><b>Board</b>: every application by stage, with the next move on each card.</sub></td>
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

## Agent harness

The dashboard has a Chat tab and a corner buddy on the other tabs. They talk to a small agent that runs inside the dashboard process, using a model you choose on OpenRouter. The conversation and the tool results the model reads, such as job and contact details, are sent to OpenRouter. Chat is off until you add a key. Chat state is in `src/web/lib/chat.tsx`, `src/web/views/Chat.tsx` and `src/web/components/ChatBuddy.tsx`.

- **Loop.** `src/agent/chat/loop.ts` handles one user message: it sends the conversation to the model, runs the tool calls the model asks for through an in-process MCP client (the same MCP server Claude Code uses, built without the denied tools), and repeats until the model answers in text or a limit stops it. Every tool call gets a result, including unknown tools and malformed arguments. The model client is `src/agent/chat/openrouter.ts`.
- **What it can touch.** `src/http/agent-policy.ts` classifies every tool. The chat can read (`get_*`, `list_*`), prepare drafts (`prepare_message`, `prepare_follow_up`, `prepare_connection_request(s)`, `save_variant`), edit local records (job status, notes, campaigns, snooze), and run the browser reads (`search_jobs`, `search_people`, `check_inbox`, `check_replies`, `refresh_people`, `check_accepted_connections`).
- **What it cannot do.** The chat cannot send messages or connection requests. `send_message` and `send_connection_request` are in the `denied` list, along with `record_humanized`, `update_settings`, `export_data`, `import_data`, `capture_media`, `auth_status`, `clear_message_draft`, `set_message_draft`, `close_overlay` and the create, cancel and delete scheduled-task tools. The agent server never registers them, so a call to one gets "No such tool" and is logged as refused (a call with malformed arguments gets an argument error instead). A draft lands in Approvals, where you send it yourself.
- **Guards.** `src/agent/chat/guards.ts` wraps each tool call. Text for `prepare_message`, `prepare_follow_up` and connection notes goes through the humanizer pass first, and the call is refused if the text cannot be humanized (unless `JOBHUNT_REQUIRE_HUMANIZER=0` turns the humanizer gate off, as it does for the other tools). The change-log guard writes a log line before every draft, edit or browser call. If that write fails, the tool does not run.
- **Limits.** Each message gets at most 20 model calls and $0.50 by default (`src/agent/chat/config.ts`; set 1 to 50 steps and $0.01 to $20 in Settings, Chat connection). Spend includes the humanizer pass on each draft. The loop checks both before each model call, so one run can overshoot by its last model call and the drafts in it. When OpenRouter reports no cost the loop estimates it from token counts at a high price. A run ends as `done`, `max_steps`, `max_spend`, `model_error` or `cancelled`.
- **Trace.** Each run writes a JSON lines trace to `<data dir>/chats/traces/<chat>/<run>.jsonl` (`src/agent/chat/store.ts`). Only the newest 50 traces are kept, and deleting a chat removes its traces. Download one from the Chat tab; the key is replaced with `[key]`.
- **Change log.** `<data dir>/chat-changes.log` (`src/agent/chat/change-log.ts`) is append-only. Each draft, edit and browser call gets a `start` line and an `end` line with the outcome and the stored fields that changed. A refused draft, edit or browser call, or a call to an unknown or denied tool, gets one `refused` line. Refused read calls are in the trace only. Nothing in the code prunes, rotates or deletes it, and deleting a chat leaves it alone. The key is scrubbed before anything is written.
- **Replay test.** `tests/agent/chat/replay.test.ts` replays `tests/agent/chat/fixtures/draft-followups.trace.jsonl` through the loop and both guards against a seeded store, with no network. It checks the drafts, the change log and the trace. A second test in the same file scripts a `send_message` call and checks that it is refused and nothing is sent. The `max_steps` and `max_spend` stops are tested in `tests/agent/chat/loop.test.ts`. The fixture came from a hand-written model script, not a live model. Re-record it with `UPDATE_CHAT_FIXTURE=1 npx vitest run tests/agent/chat/replay.test.ts`.
- **Connecting.** In Settings, Chat connection (`src/web/views/ChatConnectionCard.tsx`), paste an OpenRouter key and pick a model. The key is written to `<data dir>/openrouter-key` with mode 0600. The API (`src/dashboard/chat-api.ts`) returns only whether a key exists and its last four characters, and it accepts or tests a key only on a `localhost` or `127.0.0.1` address, not through Tailscale or another host name.

The data dir is `~/.local/share/linkedin-mcp`, or `LINKEDIN_MCP_DATA_DIR` if set.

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

   It builds the plugin, creates your data folder (`~/.jobhunt`), asks for your resume variants, preferences and work history, installs the background service, connects Claude Code to it and prints your dashboard address. To use the default owned-tab bridge, load `extension/` unpacked in Chrome and run `JOBHUNT_BRIDGE_TOKEN=<client token> jobhunt bootstrap --extension-id <id>` as described in [Development](docs/wiki/Development.md#owned-tab-extension-default-for-jobhunt-serve). The old `jobhunt login` window remains for the deprecated headless fallback.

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

## Credits

The packaged skills in `skills/` are built on two MIT licensed open source projects:

- [proficiently-claude-skills](https://github.com/proficientlyjobs/proficiently-claude-skills): the job search, tailor-resume, cover-letter, apply, network-scan and setup skills.
- [humanizer](https://github.com/blader/humanizer): the writing skill behind the humanizer gate.

Both are declared MIT, see `LICENSES/`. The exact upstream commits are recorded in `skills/UPSTREAM.json`.

### Licenses

jobhunt itself is MIT licensed (see `LICENSE`). Security notes are in `SECURITY.md`; contributor setup is in `CONTRIBUTING.md`.

The Proficiently repository ships without a LICENSE file or copyright line (it declares MIT in its plugin manifest and README only), so `LICENSES/proficiently-claude-skills-MIT.txt` is a standard MIT text with an explanatory note, attributed to "Proficiently"; confirm with the upstream author if you redistribute.

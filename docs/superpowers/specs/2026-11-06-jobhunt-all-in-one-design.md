# jobhunt: one install for job search, applying and outreach

Date: 2026-11-06
Status: draft for review

## Intent and why

Today the job-hunting workflow runs on three separate pieces:

1. The Proficiently Claude skills (job-search, tailor-resume, cover-letter, apply, setup, and others), installed from their own repo.
2. The humanizer skill, installed from its own repo.
3. This repo: the LinkedIn Outreach MCP server and its dashboard (J\*b Hunt).

The owner is happy with the workflow itself and the agent follows it well. Two things hold it back from being something other people can use:

- Setting it up means finding and installing three things and wiring them together by hand.
- The flow is described in prompts and habit rather than enforced. The clearest example is humanizer: the owner calls it manually until the agent learns to run it, and it is sometimes skipped.

The goal is a single package, named **jobhunt**, that a technically comfortable Claude Code user can install once and then drive with plain requests like "search for IT support jobs". The workflow stays as the owner runs it. It gets a guided setup and a few rules that are enforced instead of hoped for.

Target user: another job seeker who already uses Claude Code, can follow a short setup guide, has a resume, and wants the same flow without assembling it.

## Goals

- **One install.** Everything ships in this repo: the MCP server and dashboard, copies of the Proficiently skills, and a copy of humanizer. A new user does not clone or install anything else.
- **One entry point.** The user says "search for X jobs". Setup runs inline the first time if it has not been done.
- **Broad searches work.** One request can name several job titles and several locations.
- **Search runs on what is available** and says plainly what it skipped (see Search).
- **Every result is fit-scored** with the existing `score_job_fit`.
- **Two paths per job:** apply now, or start an outreach campaign first (to look for a referral) and apply later.
- **Automatic logging after applying.** Once the user says a job is submitted, it is recorded in the outreach tool and its campaign is started, with no manual "add to project" call.
- **Humanizer is enforced.** No applicant-facing text is used before it has been through humanizer, and this is checked somewhere the agent cannot skip.
- **A new Board stage** for "campaign started, not applied yet", which does not exist today.
- **Own naming.** The packaged skills and data folder use the jobhunt name, not "proficiently".
- **Short variant codes.** Message variants are used by short codes (M1, M2 for messages, F1, F2 for follow-ups) instead of long titles.
- **A dashboard that is always there.** The dashboard and the outreach service run as a persistent background program that starts at login and restarts if it stops, set up by one command.

## Non-goals

- No change to how the owner's workflow behaves. This is packaging, enforcement, and the items above.
- No hosting, accounts, or cloud service. Everything runs on the user's own machine.
- Scheduled daily runs and cloud threads are not part of this version. The owner runs those through their own harness today and it was not asked for here.
- No replacement for Claude in Chrome (see Constraints).

## Anti-goals (would be a failure even if it technically works)

- Anything that submits an application or ticks a privacy or consent box. Only the human does these.
- Anything that sends a LinkedIn message without the user's approval. Messages and follow-ups wait in the approvals queue and send only when the user approves them. Connection requests without a note keep working as they do today: the agent prepares and sends them within the existing caps (10 a day, 40 a week), and every send still goes through the tool's single-use approval check.
- Humanizer being skipped silently.
- A source being skipped silently. The user must always be told.
- A setup that needs the user to read three READMEs.
- Losing the owner's existing data when moving to the new folder name.

## Constraints

- **Claude in Chrome stays the browser for applying.** The owner chose it because it produces authentic-looking applications. It is also what the search uses for hiring.cafe and the Indeed "Jobs for you" feed. Playwright continues to serve only the LinkedIn outreach side, as now.
- **The Indeed connector is a claude.ai connector** that the user switches on themselves. A plugin cannot install it. Setup can only detect it and tell the user how to enable it.
- Licenses: the owner has confirmed all licenses are fine. The Proficiently skills and humanizer are both MIT. The copies keep their LICENSE files, copyright notices, and a record of the upstream commit they came from.
- Node >= 22.13, as the repo already requires.
- The existing safety rules in the outreach tool stay: single-use approvals, forbidden characters, pacing and quiet-hours checks, one MCP and one Chromium at a time.

## The flow

### 1. Setup (first run, inline)

Triggered automatically when no jobhunt data folder exists. It covers:

- Installing what the MCP needs (npm install, Playwright Chromium).
- Signing in to LinkedIn once.
- Resume and cover letter sources. The owner keeps a collection of LaTeX resumes, one per kind of role, plus a near-empty base cover letter in LaTeX. Setup asks for a folder of resume variants (and optionally a base cover letter) and records what each variant is for. A user without LaTeX can give a plain resume file instead, and setup tells them which of the two paths they are on, including whether a LaTeX compiler is installed.
- Work-history interview, job preferences, and the answer bank for application forms. These come from the Proficiently setup skill, adapted.
- Saving the candidate profile to the outreach tool (`save_my_profile`) so fit scoring and drafting work.
- A source check: is the Indeed connector enabled, is the LinkedIn session valid, is Claude in Chrome connected. Report what is missing and how to fix it. Missing pieces do not block setup.

### 2. Search

The user asks for jobs in plain words, for one or several titles and locations.

- Sources: Indeed (the connector, plus the "Jobs for you" feed through Chrome), LinkedIn (`search_jobs`), and hiring.cafe (through Chrome).
- Only sources that are actually available run. The final message lists any that were skipped and why, for example "Skipped hiring.cafe: Claude in Chrome is not connected."
- Results are merged, de-duplicated, and checked against the user's job history so already-seen jobs do not return.
- Each remaining job is scored with `score_job_fit` and the list is ranked by that score, using the preference order the user set in setup (for the owner, IT admin and support roles ahead of pure developer or analyst roles). Each row shows its source and score.

### 3. Choose a path per job

For each job the user picks:

- **Apply now:** goes to step 4.
- **Campaign first:** creates the job and its outreach campaign without marking it applied, so the user can look for a referral. The job sits in the new Board stage until the user decides to apply, then continues at step 4.
- Skip.

### 4. Apply

For each chosen job the agent:

- Picks the closest resume variant from the user's collection and edits it to fit the role, then compiles it. The edits are the part that gets humanized.
- Writes the cover letter from the base letter, filling in the placeholders (name, company, role and similar) and writing the body for the role. The body is humanized. The placeholder fill is not.
- Fills the application form in Chrome from the answer bank, writes answers to the open-ended and behavioral questions, and stops at the review page.

Fixed rules, written into the package as rules and not left to judgment:

- The agent never clicks submit and never ticks privacy acknowledgements or consent boxes. The user does both.
- Applications run in parallel. When one hits a problem (sign-in, captcha, consent screen, anything it cannot pass), that job is parked and the agent moves on to the next one. After the others reach their review pages, it returns to the parked jobs.
- All applicant-facing text goes through humanizer first (see Humanizer enforcement).

### 5. Log after submitting

When the user tells the agent a job is submitted, the agent does everything below without further prompting:

- Records the job as applied in the outreach tool. For a job that came through search or a campaign-first path, this means setting its status to applied. For a job added from outside search, it means `add_applied_job` followed by `add_campaign_for_job`.
- Creates or continues the outreach campaign.
- Sends connection requests as it does today (no note, within the existing daily and weekly caps) and reports any first-degree connections. For a campaign-first job this already happened when the campaign was created, so "submitted" only moves the job to Applied and does not send a second round.
- Leaves messages and follow-ups as drafts in the approvals queue. They send only on the user's approval.

The trigger is the user saying so. The agent does not try to detect submission itself.

Where the information lives: the outreach store is the source of truth for a job's pipeline stage and its campaign. The per-job folders (resume, cover letter, notes) and the running job-history file stay as files, as the skills use them today, and are the log used to drop already-seen jobs from search results. Each job folder records the job's store id, so "submitted" updates the store and the folder together. An existing `job-history.md` is imported as part of the data import.

## Humanizer enforcement

Requirement: prose the agent writes for the applicant must have been through humanizer before it reaches a document, a form field, or an approval. Facts and template fill-ins do not.

**Needs humanizer** (prose the agent composes):
- The edits that tailor a resume to a role.
- The body of a cover letter.
- Answers to the open-ended and behavioral questions in applications.
- Outreach messages and follow-ups.

**Does not need humanizer** (facts and fill-ins):
- Name, contact details, school and degree, dates, employers and titles, salary, work authorization, and other answer-bank values.
- Placeholders in the base cover letter being filled in (name, company, role).
- Choosing a resume variant, or re-compiling it with no wording change.

**The pass is the full humanizer, with no light mode.** For text that needs humanizing, the agent runs the whole humanizer skill: all 25 patterns across staging, rhythm, inflation, formatting and chat leftovers, rewritten to read like the applicant and to keep what the text says. A partial or "quick" pass does not count, and the enforcement check must only accept output from the full skill. The scope above decides which text gets this treatment. It never decides how much of the skill is applied.

**One pass per piece, not per field.** The agent gathers everything that needs humanizing for a job and runs it once per piece: one pass over the tailored resume edits, one over the cover letter body, and one over the full set of open-ended answers together. Filling in facts never triggers a call.

The requirement must be checked at a point the agent cannot skip. An instruction line in a skill is not enough, because that is the situation today. Acceptable mechanisms include a Claude Code hook, a required humanized stamp that the tools that save or send text refuse to proceed without, or both. The builder should choose the lightest one that holds up in a test where the agent is deliberately asked to skip it. Where text is produced by a tool, the humanizer pass is a named step in the skill that precedes it.

## Board: the new stage

The job statuses today are new, applied, phone_screen, onsite, offer, rejected, skipped, and the Board columns start at Applied. Add a status for "campaign started, not applied yet", shown on the Board before Applied, with a label the builder proposes (for example "Campaign started"). Moves:

- new to campaign started, when the user picks campaign first.
- campaign started to applied, when the user says the job is submitted.
- Still valid: new to applied directly, and archive and restore as now.

The job drawer, the stage filter, and the analytics funnel need to treat the new stage correctly. Analytics must not count a campaign-first job as applied.

## Variants: short codes

Message variants (the outreach tool's A/B templates) are currently picked by a long, free-form name. They get short codes instead:

- **M1, M2, ...** for first messages.
- **F1, F2, ...** for follow-ups.
- **N1, N2, ...** for connection notes (my call: the owner named M and F only, and connection notes are the third variant stage the tool has; they are rarely used because requests go without a note).

Rules:

- A code is assigned automatically when a variant is saved, in order within its stage, and never changes or gets reused after that, so old stats stay attached to the right variant.
- The user and the agent can use a code anywhere a variant is chosen: in chat ("use M2"), in the tools that take a variant, and in the dashboard's variants list and Insights. The long name stays as an optional label next to the code.
- Existing variants get codes in creation order when the data is upgraded, and keep their current names as labels.

## Dashboard and the always-on service

The dashboard already runs inside the outreach service (`npm run serve`), next to the scheduler and the guarded browser profile. So "a persistent dashboard" means running that service as a background program on the user's machine.

**One command sets it up.** A short `jobhunt` command line tool provides:

- `jobhunt service install`: registers the service for the user's account and starts it. It uses a systemd user service on Linux and a launchd agent on macOS. It is enabled at login and restarts on failure, so the dashboard comes back after a reboot or a crash.
- `jobhunt service start | stop | restart | status | uninstall`.
- `jobhunt open`: opens the dashboard in the browser at its address, with the access token already in it.
- `jobhunt service logs`: shows recent output.

**How it runs.** The service listens on this machine only, with the dashboard at `http://127.0.0.1:8787` and the MCP endpoint on the loopback port beside it. No Tailscale is needed. The dashboard address with its token stays the same across restarts, so it can be bookmarked. The existing protections stay as they are: access token, Host and Origin checks, per-client bearer tokens for the MCP, the one-Chromium-at-a-time lock, and nothing sending without an approval.

**Setup runs it.** The last step of first-run setup installs the service, creates the MCP client token for Claude Code, registers the HTTP endpoint with Claude Code, and prints the dashboard address. A user who prefers not to run a background service can start it by hand with `npm run serve`, and setup says so.

### One browser, many agents

Only one headless Chromium may run at a time, but several agents (for example two Claude Code sessions, or one session and the dashboard) may use it. The design is:

- **The service owns the one Chromium.** Every agent session connects to the service as a client over HTTP and never starts a browser of its own. This is the reason the plugin points at the service and not at a per-session server.
- **Conflicts queue instead of failing.** The service already has a browser queue: one action at a time, first in first out, interactive requests ahead of background routines, and a running action is never interrupted. jobhunt keeps that.
- **Waiting is patient.** Today an interactive request that waits more than 20 seconds fails with `BROWSER_BUSY`. With several agents working in parallel that is too short. jobhunt raises the default wait to 3 minutes (my call, adjustable in settings) and tells the waiting agent what it is waiting behind, for example "queued behind: reading a thread, position 2". If the wait still runs out, the request fails with `BROWSER_BUSY` and a retry hint, and nothing was started.
- **The queue is visible.** `mcp_status` and the dashboard show what is running now and how many requests are waiting.
- **Backstop:** the existing one-server lock stays, so a second service started by hand goes to standby instead of launching a second Chromium.
- **The job search uses both browsers, each for its own actions.** There is exactly one headless Chromium, owned by the service. Claude in Chrome is the user's own Chrome and is used for the job-search actions that are better done there. They do not compete, because they are different browsers with different jobs:

  | Action | Browser |
  |---|---|
  | LinkedIn job search, people search, connection requests, reading inbox and threads, sending approved messages | the service's headless Chromium (through the queue) |
  | hiring.cafe search | Claude in Chrome |
  | Indeed "Jobs for you" feed | Claude in Chrome |
  | Reading a job posting that is not on LinkedIn, to pass its description to the outreach tool | Claude in Chrome |
  | Filling in applications up to the review page | Claude in Chrome |
  | Indeed search by connector | the claude.ai Indeed connector, no browser |

  Claude in Chrome calls are made by the agent session itself, not by the service, so the service's queue cannot hold them. Each agent session therefore does its Chrome work in tabs it opened itself and leaves other tabs alone, so two sessions applying in parallel do not step on each other. If Claude in Chrome is not connected, those actions are skipped and reported, as the Search section describes.

**Not changed:** the service's scheduler stays empty by default and its routines stay read-and-draft only. jobhunt does not turn on any scheduled routine for the user in this version.

## Naming and data

- The project name is **jobhunt**.
- User data moves from `~/.proficiently` to `~/.jobhunt`. The packaged skills' data-directory rules and their 13 files that mention the old path are updated.
- A one-time import copies an existing `~/.proficiently` folder into `~/.jobhunt` when the user agrees. It never deletes the old one.
- Skill and command names move to the jobhunt namespace, for example `/jobhunt:search` and `/jobhunt:apply`. Every command stays short and easy to type.

## Packaging

Delivered as a Claude Code plugin from this repo: a plugin manifest and marketplace file, the skills folder, a hook configuration for the enforcement, and the `jobhunt` command line tool for the always-on service. The plugin points Claude Code at the local service's MCP endpoint, so the user does not edit a config file. The upstream sources are recorded by commit, and a small sync script lets the owner pull upstream changes on purpose. The sync never overwrites jobhunt's own edits without showing a diff.

## Decisions made by the owner

- Copy the skills in; one install.
- Name: jobhunt.
- Search runs on available sources and reports what it skipped.
- Fit scoring uses `score_job_fit`.
- Apply now or campaign first; add a Board stage for campaign-first.
- Log to the outreach tool after the user says "submitted".
- Parallel applying with parked problem jobs; never submit; never privacy acknowledgements.
- Claude in Chrome stays.
- Humanizer must stop being something the owner calls by hand. It applies to resume tailoring edits, cover letter writing, and open-ended or behavioral application questions, and never to facts like a name or school, and not once per field.
- Resumes are a collection of LaTeX variants for different roles, and the cover letter starts from a near-empty base letter.
- Message variants are used by short codes: M1, M2 for messages and F1, F2 for follow-ups.
- The dashboard runs as a persistent background program, set up by a command.
- Approved after reading the first draft: the Board migration (including moving existing campaign jobs into the new stage), the scope, the small tool that saves Indeed and hiring.cafe jobs, and the plugin format.

## Calls made by me (check these)

- Humanizer enforcement is a hook or tool-level check, not just an instruction. The owner asked for it to stop being manual, and an instruction is the current setup.
- The package is a Claude Code plugin, and the MCP server is registered by the plugin.
- Missing sources never block setup, which follows the owner's answer, and the Indeed connector is only detected and explained, since a plugin cannot enable it.
- All Proficiently skills are copied. Only setup, job-search, tailor-resume, cover-letter and apply are part of the guided flow. network-scan and jobsearch-telegram are carried over unchanged and are not promoted.
- The old data folder is imported with consent and never deleted.
- Scheduled daily runs are out of scope for this version.

## More calls made by me after a reviewer read this (check these too)

- **Jobs from Indeed and hiring.cafe need a way into the store.** `score_job_fit` needs a stored job, and today only LinkedIn search and `add_applied_job` create one. So this work adds a tool that saves a discovered job as `new` without marking it applied. Jobs are matched across sources on a normalized company, title and location, plus the posting URL. For a campaign-first job from a non-LinkedIn source, the description is passed in from what Chrome already read, because the existing campaign tool fetches descriptions only through the LinkedIn browser.
- **Campaign-first sends connection requests when the campaign is created**, not after "submitted". Getting an introduction before applying is the point of that path.
- **Humanizer check threat model:** it protects against a forgetful agent, not a hostile one. If the user explicitly tells the agent to skip humanizer for a piece of text, that is allowed and is recorded. What counts as prose that needs humanizer, and what is exempt, is set out in the Humanizer enforcement section, which follows the owner's own description of it.
- **MCP transport:** the persistent service is what new users run, so the plugin registers its local HTTP endpoint and not a per-session stdio server. This replaces my earlier call to use stdio. If an existing service is already running on the machine, as the owner's is, setup finds it and uses it instead of installing a second one, because only one browser profile can be driven at a time. The owner's Tailscale setup is not touched. jobhunt replaces the original Proficiently plugin, and the owner would uninstall that one. The command namespaces differ, so nothing collides in the meantime.
- **Platforms:** the service installer supports Linux (systemd user service) and macOS (launchd). Windows is out of scope for this version, because the owner is on Linux and it was not asked for.
- **Variant codes for connection notes:** N1, N2 (see Variants).
- **The new Board status bumps the state version**, using the existing backup-on-upgrade practice. Existing jobs that have a campaign but no applied date are moved into the new stage on upgrade. That changes what the owner's Board shows, and the backup makes it reversible.

## Left to the builder

- Exact repo layout, the plugin and marketplace file contents, and whether the MCP ships built or builds on first run.
- The enforcement mechanism and the label for the new Board stage (within the rules above).
- How fit score and the preference order combine into one ranking.
- Renaming the npm package and repo from `linkedin-mcp` to jobhunt, and the migration steps for the outreach tool's own data folder (`~/.local/share/linkedin-mcp`), which this document does not move.
- Guarding the double-add risk: `add_applied_job` has no de-duplication, so "submitted" must not create the same job twice.

## How we will know it works

- A fresh machine with Claude Code installs jobhunt in one step and reaches a ranked job list from a single plain request, with any missing source named.
- A deliberate attempt to skip humanizer on resume tailoring edits, a cover letter body, an open-ended application answer, and an outreach message is stopped each time.
- Filling in a name, school, contact details, and cover letter placeholders makes no humanizer call, and an application with several open-ended answers makes one pass over all of them.
- An application run with one job that hits a sign-in screen parks that job, finishes the others to their review pages, and returns to it.
- The agent never presses submit or a consent box in any test.
- Saying "submitted" adds the job and starts its campaign with no other prompt, and saying it twice does not create a duplicate.
- A campaign-first job appears in its own Board stage, is not counted as applied, and moves to Applied when submitted.
- The owner's existing `~/.proficiently` data imports intact.
- After `jobhunt service install`, the dashboard is reachable at its address after a reboot with nothing started by hand, and comes back within seconds after the process is killed.
- With two agent sessions asking for LinkedIn browser actions at the same moment, only one Chromium exists, the second request waits and then runs, and the status view shows the queue meanwhile.
- "Use M2" in chat sends the right variant, and existing variants keep their stats under their new codes.

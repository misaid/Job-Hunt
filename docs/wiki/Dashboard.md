# Dashboard

The installed service serves it. Run `jobhunt open` to print the address with its token and open it; it is `http://127.0.0.1:8787/` and `JOBHUNT_DASHBOARD_PORT` moves it. You do not start it by hand.

`npm run dashboard` is a standalone variant over the same state file for a checkout with no service. It never opens a browser and uses the same port, so it cannot run while the service is up unless you set `JOBHUNT_DASHBOARD_PORT` to a free port.

![Board tab: applied jobs as a kanban](https://raw.githubusercontent.com/misaid/Job-Hunt/main/docs/images/board.png)

Tabs (each has its own URL hash, so a reload or the Back button returns you to it,
including an open campaign or person): **Board** (applied jobs as a kanban or list,
with a Campaign started column for jobs whose outreach began before applying,
archive with undo, job drawer with fit and best contacts), **Outreach** (who replied,
accepted or is due a follow-up; read thread and draft; review; send), **Campaigns**
(archive and restore with undo), **People**, **Insights** (KPIs, send-time heatmap,
pipeline, leaderboard, funnel, rates, pacing against your caps) and **Settings**
(caps, goals, quiet hours, variants). A status strip shows whether the browser is running an action and how many requests are waiting.

On a wide screen, **Outreach**, **People** and **Campaigns** share one workspace: the top bar shows Outreach, and a switch under it picks **Needs you**, **People** or **Campaigns**. Each is a list beside the open item. **Table** (People) and **Manage all, archived and export** (Campaigns) open the full tables.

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
`JOBHUNT_ROTATE_DASHBOARD_TOKEN=1` for one start to issue a new one. The page keeps
the token for its tab, sends it as a header (never in an API URL, and `?t=` is accepted
only on reads) and removes it from the address bar. The server also checks the `Host`
header (loopback and its own port only), requires a matching `Origin` on every write,
and sends a Content-Security-Policy, `nosniff` and `no-referrer`. Together that is a guard
against another web page reading or changing your outreach data through your browser;
it is not a defence against another program running as you.

## Tabs at a glance

### Outreach
![Outreach tab](https://raw.githubusercontent.com/misaid/Job-Hunt/main/docs/images/outreach.png)

### Campaigns
![Campaigns view of the workspace](https://raw.githubusercontent.com/misaid/Job-Hunt/main/docs/images/campaigns.png)

### People
![People view of the workspace](https://raw.githubusercontent.com/misaid/Job-Hunt/main/docs/images/people.png)

### Insights
![Insights tab](https://raw.githubusercontent.com/misaid/Job-Hunt/main/docs/images/insights.png)

### Settings
![Settings tab](https://raw.githubusercontent.com/misaid/Job-Hunt/main/docs/images/settings.png)

Settings has seven sections: **Limits** (caps, goals, delays, quiet hours), **Chat**, **Prompts** (below), **Variants**, **Themes**, **Usage** and **Your data**. On a wide screen they sit in a left column, grouped under Sending, Assistant and This app.

The People and Campaigns lists show 25 at a time, with page controls underneath.

### Dark mode and phones

The theme follows your system and can be switched from the header. The layout adapts to a phone:

- The tabs move to a bar at the bottom of the screen, within thumb reach.
- The Board shows one stage at a time. Pick the stage from the switcher at the top, and tap **Move to …** on a card to advance it (dragging is for larger screens).
- Campaign cards stack in one column, and People and the campaign target list show the company under each name.
- Buttons and filters are at least 40px tall, and form fields are 16px so the phone does not zoom in when you tap one.

![Board tab in dark mode](https://raw.githubusercontent.com/misaid/Job-Hunt/main/docs/images/board-dark.png)

![Outreach tab at phone width](https://raw.githubusercontent.com/misaid/Job-Hunt/main/docs/images/outreach-phone.png)

## Dashboard actions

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

### Say hi to an accepted person

An accepted person with no draft shows the first-message variants as a row of cards in
the Outreach pane, above **Write my own**. Each card shows the variant's code, name, a
preview of the template and its reply rate. A reply rate appears once the variant has
5 sends; until then the card says "not enough sends yet". Variants with a rate are
listed first, best reply rate on top, then the rest by code. More than six scroll
inside the list. Only first messages are offered, and someone who has replied never sees
the picker.

- **Picking a card** fills the template from the person and their campaign and puts it
  in the editor. The arrow keys move the choice, and a status line says what was filled.
  Picking a card sends nothing and has no keyboard shortcut.
- A token the data cannot fill (a `[Mutual Friend]` in the template, or a missing
  company) stays in the text. The pane says which ("Fill in [Mutual Friend] before
  sending"), and **Review and send** stays off until you have replaced it.
- **Personalize with Claude** appears after a pick. It has Claude rewrite the filled
  text for this person, using your profile and the campaign. It returns text only and
  needs the running service. If Claude is unavailable, the pane says so and keeps what
  was in the editor.
- Your own edits win. An answer that arrives after you started typing does not replace
  your text, and editing keeps the picked variant.
- **Write my own** (or "Clear and start over") drops the variant. The pick is kept while
  you move to other people and back.
- The review and the send then carry the variant, so the send counts toward that
  variant's stats in Insights. A message with no pick has no
  variant, as before.

### Checks, snooze and notes

- **Check inbox** and **Check accepted** sit in the Outreach header. Check inbox reads
  your LinkedIn inbox for new replies; Check accepted looks at every pending connection
  request. Each shows a one-line result ("2 new replies", "2 accepted, 5 still
  pending") and refreshes the queue. While one runs, both buttons are disabled and the
  running one reads "Checking…". They have no keyboard shortcut.
- A person's page has the same checks for that one person: **Check replies** once they
  are connected, **Check if accepted** while a request is out or its state is unknown.
  The page reloads when a check finishes, so a new reply shows in the history.
- The person page also has **Snooze** (tomorrow, in 3 days, next week) and an editable
  **Note**. A note is saved locally and works in the standalone dashboard too; if the
  save fails, the editor stays open with your text and a message explains why.
- Only one of these actions runs at a time on a person's page.
- **Read-only:** the checks drive the browser, so they need the running service. On a
  dashboard opened without it (`npm run dashboard`, or a link that is no longer valid)
  the check buttons are off from the start, and hovering one says why. They come back on
  their own once the dashboard is served by the running service again. Snooze and notes
  only write local data, so they keep working.
- The say-hi picker, Read thread and draft, and Review and send follow the same rule.
  They all go through the running service, so on a view-only dashboard the cards,
  **Personalize with Claude** and those buttons are off from the start, with the same
  reason, and come back when the service is running.

## Prompts

Settings > Prompts lets you edit the wording Claude is given when it drafts, without a code change. A saved edit is used by the next draft in every process (the dashboard, the MCP server and the scheduler), with no restart.

| Prompt | Used for |
| --- | --- |
| Writing style | Added to every draft below: length, tone, what to avoid |
| Reply draft | The dashboard's **Read thread and draft** |
| Personalize | The say-hi **Personalize with Claude** |
| First message, Connection note, Follow-up | Scheduled routines and your assistant's `draft_outreach` |

**What stays locked.** Only the wording is editable. The app always adds, after your text: the marking of LinkedIn text as untrusted, the JSON reply format, the character limits from your Limits settings, the rules against placeholders and the characters `[ ] < > { }`, and the person, campaign and profile context. Open **What the code adds** under a prompt to read what it adds. The Claude Code skills in `skills/` and the MCP server instructions are not editable here.

**Reset.** **Reset to default** appears as soon as a prompt is customized, or as soon as you have changed its text. It is one click with no confirmation, and the toast it shows has **Undo**. Saving text that is exactly the default also counts as a reset. A prompt cannot be empty and is limited to 4000 characters.

**Where it is stored.** Only your edits are saved, in `prompts.json` in the data folder (mode 0600). Delete the file to reset everything. A malformed file is ignored and the defaults apply. Saving a prompt is a local write, so it works on a view-only dashboard.

**Humanizer.** Every draft Claude writes from these prompts then goes through a second Claude pass that applies the humanizer skill (see Humanizer and Variants). That pass is not part of the editable wording. If it fails, the editor shows "Not humanized" and sending that draft unchanged is refused; edit it and it is yours to send.

## Usage

The dashboard keeps a small log of what the tools cost, so you can see where tokens, money and browser time go.

**What is recorded.** Four kinds of event, each with sizes, counts, durations and outcomes only:

- **Claude drafting.** Each run of the `claude` CLI (reply drafts, Personalize, scheduled drafts, and the humanizer pass that follows each): the model, input, output and cache tokens, and the cost the CLI reported. These numbers are exact.
- **MCP tool traffic.** Each tool call: the tool name, how long the request and the result were, and an estimated token count for each. These numbers are estimates. The size of the tool list a client loads at the start of a session is recorded the same way.
- **Browser time.** For each browser action: its label, how long it waited for the browser and how long it held it.
- **Dashboard actions.** The action name, how long it took and whether it failed.

**What is never recorded.** Tool arguments and results, message or draft text, people's names, profile data, and the dashboard token. An event says that `search_people` returned about 3,000 tokens, never what it returned.

**Where it lives.** `usage.log` in the data folder (`~/.local/share/job-hunt` unless you set `JOBHUNT_DATA_DIR`): one JSON line per event, readable only by you. It is trimmed when the server starts. Entries older than 90 days are dropped, and if the file is still over 5 MB only the newest lines are kept. Deleting the file resets the numbers. `mcp_status` reports today's totals too.

**The Usage pane.** Settings has three sections: Limits, Usage & tokens and Variants. Usage & tokens opens with one sentence (tool-traffic tokens, Claude tokens and cost), then has a Today, 7 days and 30 days switch (the old numbers stay on screen while the new range loads) and four blocks: Claude drafting (calls, input, output and cache tokens, cost, split by purpose, and how many calls reported no usage), MCP tool traffic (tokens sent and returned, the top tools by returned tokens, the tool-definitions size), Browser time (held, waited, slowest actions) and Dashboard actions (count and errors per action). **Export CSV** saves the aggregate rows on screen, not the raw events; those stay in `usage.log`.

**Limits.**

- MCP numbers are estimates: characters divided by 4. Each result is counted once, when it is returned. Re-reads on later turns, the client's own prompts, other MCP servers and prompt caching are not counted, so the real figure in your Claude bill differs.
- Claude CLI numbers are exact, but a run that failed, timed out or sent no usage block shows as "calls with no usage reported" and adds nothing.
- Only the `claude` runs this server starts are counted, not your own Claude Code sessions.
- Today is your calendar day in the timezone set in Settings.

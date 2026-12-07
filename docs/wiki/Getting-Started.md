# Getting started

## Try the dashboard in two minutes (no LinkedIn needed)

Want to see it first? This runs the dashboard on fake data. It never touches LinkedIn or your files.

```bash
git clone https://github.com/misaid/linkedin-mcp && cd linkedin-mcp
npm ci && npx vite build
npx tsx scripts/demo-dashboard.ts 8899
```

Open the address it prints (it ends in `?t=demo-token`) and try the tabs: Board, Outreach (turn on Triage mode), Campaigns, People, Insights, Settings. Press Ctrl/Cmd-K to search and jump to any tab, job, person or campaign (`?` lists the keyboard shortcuts). Press Ctrl+C to stop and delete the fake data.

![Outreach tab with a reply open and a draft ready](https://raw.githubusercontent.com/misaid/linkedin-mcp/main/docs/images/outreach.png)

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

3. Check it worked: `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" doctor` (or `jobhunt doctor` if the command is on your PATH) should report no errors, and the dashboard address from setup should open. If not, see [Troubleshooting](Troubleshooting#troubleshooting).
4. Say **"find product manager jobs in Austin and remote"**.

Setup is safe to run again: it checks what exists and does only what is missing. To brief another agent on jobhunt and its tools, give it the [agent briefing prompt](https://github.com/misaid/linkedin-mcp/blob/main/docs/jobhunt-agent-prompt.md).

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
| `jobhunt bootstrap` | Installs dependencies, builds, and fetches Playwright Chromium for the deprecated headless fallback. With `--extension-id <id>` and `JOBHUNT_BRIDGE_TOKEN` set to a registered client token, it also registers the native host for the owned Chrome tab. Safe to repeat. |
| Owned Chrome tab | Load `extension/` unpacked in Chrome, copy its 32-character ID, then run `JOBHUNT_BRIDGE_TOKEN=<client token> jobhunt bootstrap --extension-id <id>`. `jobhunt serve` then uses that tab by default; see [Development](Development.md#owned-tab-extension-default-for-jobhunt-serve). |
| Data folder | Creates `~/.jobhunt` (or `JOBHUNT_DIR`). Offers to import an old `~/.proficiently` folder. |
| Interview and files | Your folder of resume variants (and an optional base cover letter), job preferences in your order of preference, optional LinkedIn contacts export, a work history interview and an answer bank for application forms. |
| `jobhunt doctor` | Checks Node, `pdflatex`, whether the service is installed and running, whether the MCP endpoint answers, the saved browser profile and Chromium for the deprecated fallback, and the Claude Code registration. It never launches a browser. A `FAIL` must be fixed; a `warn` is reported as a gap. |
| `jobhunt clients` | `list`, `rotate <claude\|codex\|muse>` or `revoke <name>` the per-client MCP tokens (the same as `npm run clients --`). |
| `jobhunt login` | Opens a visible Chromium window for you to sign in to LinkedIn for the deprecated headless fallback. Extension mode uses your already-signed-in Chrome session instead. Needs a display, and the service must not be running (see [The background service](Background-Service#the-background-service)). |
| `jobhunt service install` | Installs and starts the always-on service. |
| `jobhunt register` | Adds the service's MCP endpoint to Claude Code with a client token. |
| `jobhunt open` | Prints the dashboard address with its access token and opens it. |
| Profile | Calls `save_my_profile` so fit scoring and drafting work, and `auth_status` to confirm the LinkedIn session. If the jobhunt tools are not in the session yet, restart Claude Code (or reconnect with `/mcp`) and run `/jobhunt:setup` again. |

By hand, the build is, in the plugin directory (`${CLAUDE_PLUGIN_ROOT}`, under `~/.claude/plugins/cache/jobhunt/jobhunt/<version>/`):

```bash
npm ci && npm run build
node dist/cli-main.js bootstrap   # fetches the Chromium fallback; add --extension-id <id> with JOBHUNT_BRIDGE_TOKEN to register the owned tab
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

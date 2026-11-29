# The background service

One program owns the dashboard, the outreach MCP endpoint, the scheduler (empty by default) and the single owned Chrome tab used for LinkedIn. `jobhunt service install` registers it as a systemd user service on Linux or a launchd agent on macOS. It starts at login and restarts if it stops (`Restart=on-failure` after 5 seconds; launchd `KeepAlive`). The old service-owned headless Chromium is retained as a deprecated fallback.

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

Only one owned Chrome tab may use the LinkedIn profile at a time, but several agents can ask for it: two Claude Code sessions, or a session and the dashboard.

- **The service owns the one browser session.** Every Claude Code session connects to the service over HTTP and never starts a browser of its own.
- **Requests queue first in, first out**, with interactive requests ahead of routine (scheduled) ones. A running action is never interrupted.
- **Waiting is patient.** The default wait is 180 seconds, adjustable with `LINKEDIN_MCP_BROWSER_WAIT_MS` (in milliseconds). A waiting request says what it is queued behind, for example `browser busy: queued behind "reading a thread" (position 2)`. If the wait runs out the request fails with `BROWSER_BUSY` and nothing was started; ask again.
- **The queue is visible.** `mcp_status` returns a `browserQueue` with what is running and how many are waiting, and the dashboard status strip shows the same.
- **A second server never launches a second browser session.** A stdio MCP goes to standby; `npm run serve` started by hand while the service runs exits with an error (see [One MCP at a time](#one-mcp-at-a-time)).

Claude in Chrome is a different browser: your own Chrome, driven by the agent session itself, not by the service. It is used for hiring.cafe, the Indeed feed, postings outside LinkedIn and filling applications, each in a tab the session opened itself. The service's queue does not hold those calls.

## One MCP at a time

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

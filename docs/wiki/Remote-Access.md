# Remote access and other MCP clients

## Connect other MCP clients

Claude Code is connected for you by `jobhunt register` ([Connect Claude Code](https://github.com/misaid/linkedin-mcp/blob/main/docs/connect/claude.md)). For another stdio client from a source checkout (`npm install`, then `npx playwright install chromium` for the deprecated fallback), a config like this works, but a stdio server cannot run while the service holds the browser. stdio has no extension WebSocket route, so it always uses that legacy browser and refuses `JOBHUNT_BROWSER=extension`:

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

Or build once and point at `dist/index.js` with `node`. Clients on other devices use the service over Tailscale (below), with guides for [Claude Code](https://github.com/misaid/linkedin-mcp/blob/main/docs/connect/claude.md), [Codex](https://github.com/misaid/linkedin-mcp/blob/main/docs/connect/codex.md) and [Muse](https://github.com/misaid/linkedin-mcp/blob/main/docs/connect/muse.md).

## Reach the service from other devices over Tailnet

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

`jobhunt service install` copies `LINKEDIN_MCP_ALLOWED_HOSTS` and `LINKEDIN_MCP_TAILSCALE_LOGINS` into the unit (see [Environment variables](Background-Service#environment-variables)), so export them in your shell, run `jobhunt service install` again, then publish the port:

```bash
export LINKEDIN_MCP_ALLOWED_HOSTS=<host>.<tailnet>.ts.net
jobhunt service install
tailscale serve --bg --https=443 http://127.0.0.1:8788
```

Guides: [Tailscale Serve and tokens](https://github.com/misaid/linkedin-mcp/blob/main/docs/connect/tailscale-serve.md) (includes a manual laptop to
desktop checklist), [Claude Code](https://github.com/misaid/linkedin-mcp/blob/main/docs/connect/claude.md), [Codex](https://github.com/misaid/linkedin-mcp/blob/main/docs/connect/codex.md),
[Muse](https://github.com/misaid/linkedin-mcp/blob/main/docs/connect/muse.md).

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

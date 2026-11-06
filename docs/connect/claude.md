# Connect Claude Code

Prerequisite: the service is running and published ([tailscale-serve.md](tailscale-serve.md)), and you
have the `claude` token from `clients.json` (`npm run clients -- list` shows where it is).

```bash
claude mcp add --transport http linkedin-outreach https://<host>.<tailnet>.ts.net/mcp \
  --header "Authorization: Bearer <token>"
```

Add `--scope user` to make it available in every project (the default scope is local to the current
project). Flag spelling can change between Claude Code releases; check `claude mcp add --help`
(this form matches its documented `--transport http` and `--header` options). Remove it with
`claude mcp remove linkedin-outreach`.

Claude Code gets the full tool set, including `send_message` and `send_connection_request`. Every send
still needs a fresh approval id from `prepare_*` and your explicit go-ahead.

## Verify it works

In Claude Code run `/mcp` (the server should be connected), then ask:

> "Call mcp_status and list_scheduled_tasks."

`mcp_status` should report an active service. `list_scheduled_tasks` returns `tasks: []` on a fresh install.

## Troubleshooting

- **401**: wrong, rotated or revoked token. Re-run `claude mcp add` with the new token (remove the old entry first).
- **403**: the desktop does not accept this `Host`. Set `LINKEDIN_MCP_ALLOWED_HOSTS=<host>.<tailnet>.ts.net`
  and restart `npm run serve`; or `LINKEDIN_MCP_TAILSCALE_LOGINS` is set and does not include your login.
- **Cannot connect**: the desktop is asleep or offline, `npm run serve` is not running, or Tailscale Serve is
  not running (`tailscale serve status` on the desktop).
- **Browser tools fail with standby or lock errors**: another MCP holds the browser lock. Stop it and restart `serve`.

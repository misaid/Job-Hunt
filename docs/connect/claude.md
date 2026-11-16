# Connect Claude Code

## On this machine (the jobhunt service)

The jobhunt service is always on once installed (`jobhunt service install`; see the [wiki](https://github.com/misaid/linkedin-mcp/wiki/Background-Service)). It serves the MCP endpoint at `http://127.0.0.1:8788/mcp` (`LINKEDIN_MCP_HTTP_PORT` changes the port). `/jobhunt:setup` connects Claude Code to it for you. By hand:

```bash
jobhunt register
```

`jobhunt register` reads the `claude` token from `clients.json` in the data directory (creating it on first use) and runs, at user scope so it is available in every project:

```bash
claude mcp add --transport http --scope user jobhunt http://127.0.0.1:8788/mcp \
  --header "Authorization: Bearer <token>"
```

- If Claude Code already has a `jobhunt` (or older `linkedin-outreach`) entry for that port, it does nothing and says so.
- If something already answers on the port, it says so and does not install a second service: only one server can drive the browser profile.
- The token is masked as `****` in everything it prints, including error output. The real token lives in `clients.json` (mode 0600) in the data directory (`~/.local/share/linkedin-mcp`, or `LINKEDIN_MCP_DATA_DIR`).
- If the `claude` command is not on `PATH`, it prints the exact command to run by hand, with `****` where the token goes.
- It exits 0 when Claude Code ends up with a working entry and 1 otherwise.

After registering, restart Claude Code or reconnect with `/mcp` so the tools appear.

### Manual form, and other clients

Any MCP client that supports Streamable HTTP and a custom header can use the same two values: the URL `http://127.0.0.1:8788/mcp` and the header `Authorization: Bearer <token>`, with the token from `clients.json` (`npm run clients -- list` shows where it is and never prints a token). Per-client tokens exist for `claude`, `codex` and `muse`; rotate one with `npm run clients -- rotate <name>`, which applies immediately.

Flag spelling can change between Claude Code releases; check `claude mcp add --help` (this form matches its documented `--transport http`, `--scope` and `--header` options). Remove the entry with `claude mcp remove jobhunt`.

Claude Code gets the full tool set, including `send_message` and `send_connection_request`. Every send still needs a fresh approval id from `prepare_*` and your explicit go-ahead.

## From another device (Tailscale)

Prerequisite: the service is published on your Tailnet ([tailscale-serve.md](tailscale-serve.md)), and you have the `claude` token from `clients.json`.

```bash
claude mcp add --transport http jobhunt https://<host>.<tailnet>.ts.net/mcp \
  --header "Authorization: Bearer <token>"
```

Add `--scope user` to make it available in every project (the default scope is local to the current project).

## Verify it works

In Claude Code run `/mcp` (the server should be connected), then ask:

> "Call mcp_status and list_scheduled_tasks."

`mcp_status` should report an active service and a `browserQueue`. `list_scheduled_tasks` returns `tasks: []` on a fresh install. `jobhunt service status` should print `installed: yes` and `running: yes`.

## Troubleshooting

- **401**: wrong, rotated or revoked token. Remove the old entry (`claude mcp remove jobhunt`) and run `jobhunt register` again, or re-run `claude mcp add` with the new token.
- **403**: the service does not accept this `Host`. Over Tailscale, export `LINKEDIN_MCP_ALLOWED_HOSTS=<host>.<tailnet>.ts.net` and run `jobhunt service install` again (the install copies that variable from your shell into the unit and restarts the service; see the README note on environment variables), or `LINKEDIN_MCP_TAILSCALE_LOGINS` is set and does not include your login.
- **Cannot connect**: the service is not running (`jobhunt service status`, then `jobhunt service start`), the machine is asleep or offline, or over Tailscale `tailscale serve status` shows nothing on the desktop.
- **Tools missing after registering**: restart Claude Code or reconnect with `/mcp`.
- **Browser tools fail with standby or lock errors**: another MCP holds the browser lock, often a server started by hand with `npm run serve`. Stop it; the installed service then takes over.

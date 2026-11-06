# Expose the central service on your Tailnet

`npm run serve` runs the MCP over Streamable HTTP on `127.0.0.1` only. Tailscale Serve
publishes it to your Tailnet over HTTPS, and nothing else can reach it. Each client then
connects with its own bearer token.

Client guides: [Claude Code](claude.md), [Codex](codex.md), [Muse](muse.md).

## 1. Start the service on the desktop

```bash
LINKEDIN_MCP_ALLOWED_HOSTS=<host>.<tailnet>.ts.net npm run serve
```

`<host>.<tailnet>.ts.net` is the desktop's MagicDNS name (shown by `tailscale status` or the
Tailscale admin console). Without `LINKEDIN_MCP_ALLOWED_HOSTS` only loopback `Host` headers are
accepted, so requests that arrive through Tailscale get a 403.

| Variable | Default | Meaning |
|---|---|---|
| `LINKEDIN_MCP_HTTP_PORT` | `8788` | Loopback port of the MCP endpoint |
| `LINKEDIN_MCP_ALLOWED_HOSTS` | empty | Comma-separated extra `Host` names to accept, e.g. `<host>.<tailnet>.ts.net` |
| `LINKEDIN_MCP_TAILSCALE_LOGINS` | empty | Comma-separated Tailscale logins. When set, a request must carry a matching `Tailscale-User-Login` header, which is expected to be added by Tailscale Serve (not verified here) |
| `LINKEDIN_MCP_DATA_DIR` | `~/.local/share/linkedin-mcp` | State, tokens, audit log |

`serve` must own the browser lock. If a stdio MCP or another `serve` holds it, `serve` prints
who holds it and exits.

## 2. Publish it with Tailscale Serve

```bash
tailscale serve --bg --https=443 http://127.0.0.1:8788
tailscale serve status
```

`tailscale serve status` should list `https://<host>.<tailnet>.ts.net` proxying to
`http://127.0.0.1:8788`. To stop publishing: `tailscale serve reset`. Do not use `tailscale funnel`;
that exposes the service to the public internet.

If you changed `LINKEDIN_MCP_HTTP_PORT`, use the same port in the command. HTTPS must be enabled for
your Tailnet (Tailscale admin console, DNS page).

The MCP URL is `https://<host>.<tailnet>.ts.net/mcp`.

### The dashboard is not published by default

The command above publishes only the MCP port. The dashboard keeps listening on loopback and is not
reachable from other devices. Its port is the first free one starting at `LINKEDIN_MCP_DASHBOARD_PORT`
(default 8787); `serve` prints it at startup (`linkedin-mcp serve: dashboard on http://127.0.0.1:<port>/`).

To reach the dashboard from the laptop too, one layout is a path split on the same HTTPS name, with the
MCP on `/mcp` and the dashboard on `/`. **This layout is UNVERIFIED against a real tailnet**; check it with
`tailscale serve status` and a browser before relying on it:

```bash
tailscale serve reset
tailscale serve --bg --https=443 --set-path /mcp http://127.0.0.1:8788/mcp
tailscale serve --bg --https=443 http://127.0.0.1:<dashboard port>
```

The dashboard checks the `Host` header against `LINKEDIN_MCP_ALLOWED_HOSTS`, and those extra hosts must
match `Host` exactly, with no port. So the dashboard only works through the default HTTPS port: with
`--https=8443` the browser sends `Host: <host>.<tailnet>.ts.net:8443`, which matches no extra host, and the
dashboard answers 403. (The MCP endpoint ignores the port in `Host`, so it is not affected.)
Open the dashboard with `?t=<token>`, reading the token from `<dataDir>/dashboard-token` on the desktop.

## 3. Client tokens

Each client (`claude`, `codex`, `muse`) has its own token in `clients.json` in the data directory
(by default `~/.local/share/linkedin-mcp/clients.json`, mode 0600 inside a 0700 directory). It is
created on first `serve`. The server re-reads it on every request, so changes take effect at once
without a restart.

```bash
npm run clients -- list            # prints the file path and active/revoked per client; never a token
npm run clients -- rotate muse     # prints the new token once; the old one stops working immediately
npm run clients -- revoke codex    # that client is refused until you rotate it
```

To read an existing token, open `clients.json` yourself (it is only readable by your user). Treat the
tokens like passwords: do not paste them into chats, commit them, or put them in URLs (a `?token=`
query is rejected). Every authenticated request is appended to `audit.log` in the data directory with the client
name, method and tool, never the token.

## Verify it works

From any Tailnet device:

```bash
curl -i https://<host>.<tailnet>.ts.net/mcp          # 401: no token was sent
```

Then connect a client (see its guide) and call `mcp_status` (should report the service as active)
and `list_scheduled_tasks` (empty list on a fresh install).

Over HTTP, `mcp_status` reports the dashboard URL without its `?t=` token (the token authorises the
dashboard API, including sends and hand-over, so no HTTP client is given it). To open the dashboard
remotely, read the token yourself from `<dataDir>/dashboard-token` on the desktop and append `?t=<token>`.

## Manual end-to-end checklist (laptop to desktop)

Real Tailscale is not exercised by the automated tests. The tests run the HTTP server on loopback and
check tokens, Host handling, the optional `Tailscale-User-Login` header and the client policy with
synthetic requests. Tailscale's own header and `Host` behaviour was **not tested here**. Run this once
on real devices:

1. On the desktop: `tailscale status` shows it online. Stop any stdio `npm run mcp`.
2. Desktop: `LINKEDIN_MCP_ALLOWED_HOSTS=<host>.<tailnet>.ts.net npm run serve`; the log prints the
   loopback endpoint and the `tailscale serve` command.
3. Desktop: `tailscale serve --bg --https=443 http://127.0.0.1:8788`, then `tailscale serve status`.
4. Laptop (on the Tailnet): `curl -i https://<host>.<tailnet>.ts.net/mcp` returns 401.
5. Laptop: add the server to Claude Code ([claude.md](claude.md)) and call `mcp_status` and
   `list_scheduled_tasks`.
6. Laptop: with a wrong token, the client is refused (401). From a device that is not on the Tailnet,
   the URL does not resolve or connect.
7. Optional: set `LINKEDIN_MCP_TAILSCALE_LOGINS=<you@example.com>`, restart `serve`, and confirm the
   client still works. If it gets 403, Tailscale is not sending the header you expect; unset the
   variable and rely on the Tailnet ACL plus tokens.
8. Laptop: set a note on a person with `set_person_note`, then read it from Codex or Muse.
9. `npm run clients -- rotate claude`, confirm the old token now gets 401 and the new one works.
10. Create a `daily_briefing` task, run `list_scheduled_tasks`, and check the dashboard notification
    strip after it runs. Confirm no message was sent.
11. Check the desktop's `audit.log` shows each client name.

## Troubleshooting

- **401**: missing, wrong, revoked or rotated token, or the header is not exactly `Authorization: Bearer <token>`.
  Also returned if `clients.json` is unreadable; the server logs that once.
- **403**: the `Host` is not allowed (set `LINKEDIN_MCP_ALLOWED_HOSTS` to the exact MagicDNS name and
  restart), or `LINKEDIN_MCP_TAILSCALE_LOGINS` is set and the `Tailscale-User-Login` header is missing or not listed.
- **Connection refused or timeout**: the desktop is asleep or offline, `serve` is not running, or
  `tailscale serve status` shows nothing. Re-run the `tailscale serve` command.
- **`serve` exits with "lock is held"**: a stdio MCP or another service owns the browser. Stop it (or use
  its dashboard's Hand over) and start `serve` again. A server in standby refuses browser tools.
- **Tools missing for Muse**: by design, see [muse.md](muse.md).

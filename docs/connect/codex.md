# Connect Codex

Prerequisite: the service is running and published ([tailscale-serve.md](tailscale-serve.md)), and you
have the `codex` token from `clients.json`.

Codex reads the bearer token from an environment variable, so the token is not written to its config.

```bash
export LINKEDIN_MCP_CODEX_TOKEN=<token>      # put this in your shell profile
codex mcp add linkedin-outreach --url https://<host>.<tailnet>.ts.net/mcp \
  --bearer-token-env-var LINKEDIN_MCP_CODEX_TOKEN
```

This writes an entry like this to `~/.codex/config.toml`:

```toml
[mcp_servers.linkedin-outreach]
url = "https://<host>.<tailnet>.ts.net/mcp"
bearer_token_env_var = "LINKEDIN_MCP_CODEX_TOKEN"
```

Verification status: the `codex mcp add --url ... --bearer-token-env-var ...` options were confirmed
against `codex --help` output for codex-cli 0.166.0. The exact TOML written to `config.toml` is from
memory of Codex's documented format and **should be verified** (`codex mcp list`, or open the file after
running the command). Codex may need the variable set in the environment it was launched from.

Codex gets the same tools as Claude Code, including the send tools, each gated by a fresh approval.

## Verify it works

Start Codex and ask it to call `mcp_status` and `list_scheduled_tasks` from `linkedin-outreach`. You can
also run `codex mcp list` first. A note saved through Claude Code (`set_person_note`) should show up in
`get_outreach_context` from Codex.

## Troubleshooting

- **401**: the variable is unset in Codex's environment, or the token was rotated or revoked.
- **403**: set `LINKEDIN_MCP_ALLOWED_HOSTS=<host>.<tailnet>.ts.net` on the desktop and restart `serve`; or the
  Tailscale login allowlist excludes you.
- **Cannot connect**: desktop asleep or offline, `serve` not running, or Tailscale Serve not running.
- **Standby or lock errors on browser tools**: another MCP holds the browser lock.

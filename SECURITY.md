# Security

jobhunt runs on your own machine and drives a LinkedIn session. Treat its data folders as sensitive: `~/.local/share/linkedin-mcp` (or `LINKEDIN_MCP_DATA_DIR`) holds your browser profile, the dashboard token and your outreach history, and `~/.jobhunt` holds your resumes and preferences.

- The dashboard and MCP server bind to localhost. The dashboard API needs the `?t=` token printed at startup; do not share that URL.
- Remote access (Tailscale serve) uses per-client bearer tokens. See `docs/connect/tailscale-serve.md`.
- Never commit your data folder, cookies or captured LinkedIn pages. `tests/fixtures/raw/` is git-ignored for that reason.

## Reporting a vulnerability

Please open a private security advisory on the GitHub repository (Security tab > Report a vulnerability) rather than a public issue.

# Troubleshooting

Start with `jobhunt doctor` (Node, `pdflatex`, the service, the endpoint, the session, Chromium for the deprecated fallback, and the registration) and `jobhunt service status`. For the default owned-tab bridge, also open the extension popup: it should say **Ready**.

- **Owned tab is not Ready:** make sure Chrome is running and signed in to LinkedIn, `extension/` is loaded unpacked from `chrome://extensions`, and `JOBHUNT_BRIDGE_TOKEN=<client token> jobhunt bootstrap --extension-id <id>` has been run with the ID shown there. The token comes from `jobhunt clients list`; never paste it into the popup. The retained headless browser is only used with `JOBHUNT_BROWSER=headless` or by a stdio client.
- **See what the service is doing:** `jobhunt service logs -n 200`. The log file is `<data dir>/logs/service.log`.
- **`MCP_RUNNING` on `jobhunt login`:** `login` is only for the deprecated headless fallback; the default extension bridge uses your already-signed-in Chrome. If you are setting up that fallback and the service holds the browser profile, stop it, log in, start it: `jobhunt service stop`, `jobhunt login`, `jobhunt service start`. If you started a server by hand with `npm run serve`, stop that one instead.
- **Port in use** (`Dashboard port 8787 is already in use`): something else listens there, often a hand-started `npm run serve` or `npm run dashboard`, or a second copy of the service. Stop it, or move the service with `LINKEDIN_MCP_DASHBOARD_PORT` and `jobhunt service install`. The MCP port is `LINKEDIN_MCP_HTTP_PORT`.
- **Hand-started `npm run serve` conflicts with the service:** only one server may own the browser, and it is never taken over. A second server stays on standby (it answers `mcp_status` but refuses browser tools) or exits. Stop the hand-started one and use `jobhunt service`.
- **"browser busy: queued behind ..." / `BROWSER_BUSY`:** another action held the browser for the whole wait. Ask again, or raise `LINKEDIN_MCP_BROWSER_WAIT_MS` (and see the note on which variables reach the service).
- **`dist/serve.js not found; run npm run build first`** from `service install`: the plugin directory is not built. Run `npm ci && npm run build` there.
- **`path matches: no`** in `service status`: the unit points at an older plugin copy, or you set an allowlisted environment variable in your shell that the unit does not have. Build the new copy if needed and run `jobhunt service install` again.
- **Missing `pdflatex`:** `jobhunt doctor` warns. Install TeX Live (Linux) or MacTeX (macOS). Only compiling LaTeX PDFs needs it.
- **The form hook does nothing:** it needs `dist/cli-main.js` in the plugin directory. Build first.
- **`HUMANIZER_REQUIRED`:** run the humanizer on that exact text, then `record_humanized` with the final text. Any later edit to the text needs a new pass.
- **401 from the MCP endpoint, or the jobhunt tools missing in Claude Code:** run `jobhunt register`, then restart Claude Code or reconnect with `/mcp`. See [Connect Claude Code](https://github.com/misaid/linkedin-mcp/blob/main/docs/connect/claude.md).
- **Linux without a display (headless, SSH):** the default extension bridge needs a regular Chrome desktop session. `jobhunt login`, which only sets up the deprecated fallback, opens a visible browser and cannot run over SSH; run that setup from a desktop session. A virtual display (for example `xvfb-run`) has not been tested.
- **The service stops when you log out (Linux):** run `loginctl enable-linger $USER`.

# Development and maintenance

## Commands

| command | purpose |
|---|---|
| `jobhunt service install\|start\|stop\|restart\|status\|uninstall\|logs` | the always-on service (see above) |
| `jobhunt open`, `jobhunt doctor`, `jobhunt bootstrap`, `jobhunt login`, `jobhunt register` | open the dashboard, check the install, build and fetch the browser, sign in to LinkedIn, connect Claude Code |
| `jobhunt humanize`, `jobhunt hook`, `jobhunt import-proficiently` | humanizer ledger, Claude Code hook entry point, data import |
| `npm run login` | the same sign-in from a source checkout (refreshes an expired session) |
| `npm run mcp` | run a stdio server (what a stdio client launches) |
| `npm run serve` | run the central Streamable HTTP service by hand, with the scheduler (the installed service does this for you) |
| `npm run clients -- list\|rotate <name>\|revoke <name>` | manage per-client bearer tokens (also `jobhunt clients ...`) |
| `npm test` | unit and fixture tests, no network |
| `npm run typecheck` | strict TypeScript check |
| `LINKEDIN_SMOKE=1 npm run smoke -- --company "Acme"` | read-only live search, never sends |
| `npm run smoke` | refuses to run without the `LINKEDIN_SMOKE=1` env var by design |
| `npm run dashboard` | standalone cockpit over the local state (local edits only; no browser, no sending); not needed when the service runs |
| `npm run vendor:upstream -- --update` | write a patch for upstream skill changes (maintainers) |

## Updating and maintainers

- **Receiving updates:** users get a new plugin version only when `version` in `.claude-plugin/plugin.json` is bumped (keep `package.json` at the same version; a test checks they match). After updating, rebuild and reinstall the service (see [The background service](Background-Service#the-background-service)).
- **Upstream skills:** the skills in `skills/` are copies of the Proficiently skills and the humanizer skill, with the upstream commits recorded in `skills/UPSTREAM.json`. `npm run vendor:upstream -- --update` never overwrites; it writes an `upstream-<name>.patch` for you to apply with `git apply --3way`. The vendored files carry local edits (listed in [docs/vendored-skills-local-edits.md](https://github.com/misaid/linkedin-mcp/blob/main/docs/vendored-skills-local-edits.md)); an upstream patch will conflict with those, so resolve it by hand and keep the local behavior.
- **Tests:** `npm test` (unit and fixture tests, no network), `npm run typecheck`. The tests in `tests/plugin/gates.test.ts` run the built CLI in `dist/`, so rebuild (`npm run build`) after editing src/ before running the plugin tests; otherwise they run stale code and can fail or pass for the wrong reason.

## Manual end-to-end check

This is an outreach-only check. Run it once with a real account, in order; stop at the first failure. Stop the service first (`jobhunt service stop`) because steps 1 and 2 need the browser profile.

1. `jobhunt login` (or `npm run login`) — complete sign-in; the command prints "Session stored."
2. `npm run mcp` in one terminal; it must not crash before the client connects.
3. In the client, call `auth_status` → `{ok: true}`.
4. Create a campaign with a real JD.
5. `search_people` → ranked people with score breakdowns.
6. `prepare_connection_request` → preview, char count, expiry. Do **not** send yet.
7. `send_connection_request` with that id → status `sent`; confirm on LinkedIn.
8. Call `send_connection_request` again with the same id → `APPROVAL_USED`.
9. `check_accepted_connections` → returns `stillPending` for that person.
10. `get_outreach_context` → includes the stored JD and prior note.
11. Set `invitesPerDay` to 0 via `update_settings`, then `prepare_connection_request`
    → `RATE_LIMITED`; then set it back to `10`.
12. Confirm `state.json` is mode `0600`, `logs/actions.jsonl` has one line for the send with
    `outcome: "ok"` (and one with `code: "AMBIGUOUS_WRITE"` if any step failed that way), and
    `screenshots/` only contains entries if a step actually failed.
13. `search_jobs` for a real role and city → recent postings, none of them fully
    remote. Run it again → `discovered` is 0 and no duplicates appear in `list_jobs`.

## Parsing and fixtures

LinkedIn serves search and profile results from a client-rendered page whose CSS
class names are generated per build, so the parsers key on stable structure
instead: `role="listitem"` result cards, `componentkey="job-card-component-ref-<id>"`
job cards, and the `aria-label="… Verified Profile <degree>"` profile label. When a
page yields no cards and shows no explicit no-results marker, the call fails with
`SELECTOR_FAILED` and a screenshot rather than reporting an empty success — a layout
change must never look like "no results". To refresh the fixtures after such a
change, capture a live page with `tsx scripts/capture-fixture.ts <search|profile|jobs>`,
sanitize a copy into `tests/fixtures/`, and commit it.

### Owned-tab extension (default for `jobhunt serve`)

The owned-tab bridge is the default LinkedIn browser for the central service. Load `extension/` unpacked once with Developer mode at `chrome://extensions`, then copy the 32-character ID shown there. Use a registered 48-hex MCP client token from `clients.json` in the data directory (`jobhunt clients list` prints the path, never the token) and run `JOBHUNT_BRIDGE_TOKEN=<client token> jobhunt bootstrap --extension-id <id>`; bootstrap installs the native host manifest with that exact Chrome origin and a `0600` token file beside it. `jobhunt serve` then drives the owned tab without extra configuration. The old service-owned Chromium is retained but deprecated: opt into it with `JOBHUNT_BROWSER=headless` (or `chromium`). The stdio entrypoint has no local WebSocket route, so it keeps the legacy browser with a deprecation warning.

Contributor setup: [CONTRIBUTING.md](https://github.com/misaid/linkedin-mcp/blob/main/CONTRIBUTING.md).

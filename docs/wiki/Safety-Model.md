# Safety model

**Safety, in one line:** single-use approvals that stay valid until sent or canceled; `[ ] < > { }` and look-alikes refused on every send path; placeholder, recipient, duplicate, pacing and quiet-hours checks at send time; a canceled approval is never sent; one MCP, one owned browser session (or deprecated Chromium fallback) and one dashboard at a time; shutdown waits for a send in progress.

The extension browser owns one Chrome tab in the `jobhunt` group and is the default LinkedIn browser for `jobhunt serve`. MCP reaches it through a native host and an authenticated local WebSocket; the extension never listens for inbound connections. Bootstrap pins the exact Chrome extension origin and stores the auth token in a `0600` file beside the native host manifest. Queries and writes traverse open shadow roots only, with writes scoped to the verified card or conversation, so single-use approvals, caps, quiet hours, recipient checks and the browser queue apply unchanged. The old service-owned Chromium is retained as a deprecated fallback for explicit `JOBHUNT_BROWSER=headless` and stdio use; it is not deleted.

## Rules

- Reads are free to call. Writes require an approval id that stays valid until it is sent or canceled
  and can be used once.
- Pacing caps default to 10 invites/day, 40/week, 25 messages/day with 3–9s jitter.
- Quiet hours are off by default; once enabled via `update_settings`
  (`quietHoursEnabled`, `quietHoursStartHour`, `quietHoursEndHour`, local time),
  preparing or sending a connection request or message inside the window fails
  with `QUIET_HOURS` instead of jittering into the middle of the night.
- An ambiguous send marks the target `unknown` and is never retried automatically —
  check LinkedIn manually.
- Everything is stored locally. Nothing is sent anywhere except LinkedIn.

## Fixed apply rules

See [The jobhunt flow](The-Jobhunt-Flow#fixed-apply-rules).

## Humanizer

See [Humanizer and variants](Humanizer-and-Variants#humanizer).

Security notes and how to report an issue: [SECURITY.md](https://github.com/misaid/linkedin-mcp/blob/main/SECURITY.md).

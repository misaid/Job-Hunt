# Connect Muse (personal app)

Muse is a client with its own token and restricted permissions. It can plan, review and draft, but it
cannot send anything and cannot touch the browser session.

Configure Muse's MCP connection with:

- URL: `https://<host>.<tailnet>.ts.net/mcp` (Streamable HTTP)
- Header: `Authorization: Bearer <muse token>` (`clients.json`, key `muse`)

Muse's own settings screen decides where those two values go; this repository does not ship Muse, so the
exact field names are not documented here.

## What Muse can and cannot do

Can: read tools (campaigns, people, jobs, stats, settings, inbox list), briefings, `create_scheduled_task`,
`list_scheduled_tasks`, `cancel_scheduled_task`, `list_notifications`, `mark_notification`, draft creation
(`prepare_message`, `prepare_follow_up`, `prepare_connection_request(s)`) and approval status
(`list_approvals`, `cancel_approval`).

Cannot (not listed, and refused if called directly): `send_message`, `send_connection_request`,
`auth_status`, `close_overlay`, `capture_media`, `export_data`, `import_data`, `update_settings` (Muse can
read settings with `get_settings` but cannot change pacing caps, quiet hours or goals), and `take_over`
(which no HTTP client gets).

Scheduled routines are read-only or draft-only. They never send. Every send needs a fresh approval and
the owner's explicit go-ahead, one at a time, in the dashboard ("Yes, send to <name>") or in an AI client
that has the send tools (Claude Code, Codex).

## Example prompts

- "Check for new replies each weekday morning and draft responses." Muse creates two tasks:
  `create_scheduled_task` with `routine: "reply_review"`, `schedule: {kind: "daily", hour: 8, minute: 30,
  weekdaysOnly: true}` and `acknowledgeSideEffects: ["marks_thread_read"]` (opening a thread can mark it read
  on LinkedIn, so the task must acknowledge it), and one with `routine: "draft_generation"` at a later time.
- "What needs my review?" calls `list_notifications` (for example "3 drafts are ready for your review"),
  then `list_approvals` for the drafts. `mark_notification` marks one read or dismissed.
- "Stop the morning reply check." calls `list_scheduled_tasks`, then `cancel_scheduled_task`.

Routines available: connection review, reply review (needs the acknowledgement above), follow-up review,
daily briefing and draft generation.

## Verify it works

Ask Muse to call `mcp_status` and `list_scheduled_tasks`. Then ask for the tool list: it must not include
`send_message`, `send_connection_request`, `export_data`, `import_data` or `update_settings`.

## Troubleshooting

- **401**: wrong, rotated or revoked `muse` token.
- **403**: `Host` not allowed (set `LINKEDIN_MCP_ALLOWED_HOSTS`), or the Tailscale login allowlist excludes the device's user.
- **Cannot connect**: desktop asleep or offline, `serve` not running, or Tailscale Serve not running.
- **A tool "does not exist"**: it is on the Muse deny list; use Claude Code or the dashboard.
- **Tasks never run**: the desktop is asleep, or `serve` is on standby or stopped. Tasks only run inside `npm run serve`.

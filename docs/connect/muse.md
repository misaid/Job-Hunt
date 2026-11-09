# Connect Muse (personal app)

Muse is a client with its own token and restricted permissions. It can plan, review and draft, but it
cannot send anything, and it cannot use session, credential, export/import or send tools (read tools
such as `check_inbox` remain). It can read settings but not change them.

Configure Muse's MCP connection with:

- URL: `https://<host>.<tailnet>.ts.net/mcp` (Streamable HTTP)
- Header: `Authorization: Bearer <muse token>` (`clients.json`, key `muse`)

Muse's own settings screen decides where those two values go; this repository does not ship Muse, so the
exact field names are not documented here.

After an update, give Muse the [update prompt](../muse-update-prompt.md) so it knows what changed and which new tools it has.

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

- "Check for new replies each weekday morning." Muse creates one task: `create_scheduled_task` with
  `routine: "reply_review"`, `schedule: {kind: "daily", hour: 8, minute: 30, weekdaysOnly: true}` and
  `acknowledgeSideEffects: ["marks_thread_read"]` (opening a thread can mark it read on LinkedIn, so the task
  must acknowledge it). `reply_review` only flags threads: it reads at most 10 conversations, saves them, and
  leaves a bounded review packet plus a notification such as "2 replies need your review". It does not draft
  answers. Replies are drafted in the dashboard (Outreach, "Read & draft"), or by asking an AI client.
- "Draft first messages and follow-ups every morning." creates a `draft_generation` task. It drafts first
  messages for accepted connections and follow-ups that are due (at most 5 per run), skips anyone who
  already has an unsent draft, and saves each draft as an approval for review. It never drafts replies and
  never sends.
- "What needs my review?" calls `list_notifications` (for example "3 drafts are ready for your review"),
  then `list_approvals` for the drafts (each with the context facts the draft was based on).
  `mark_notification` marks one read or dismissed.
- "Stop the morning reply check." calls `list_scheduled_tasks`, then `cancel_scheduled_task`.

Nothing is scheduled by default: a routine runs only once the owner or Muse creates a task for it, and only
one enabled task per routine is allowed.

| Routine | What a run does |
| --- | --- |
| `connection_review` | Checks up to 10 pending invitations (least recently checked first) and notifies about new acceptances |
| `reply_review` | Needs `marks_thread_read`. Reads up to 10 threads with new replies; flags the ones that need an answer |
| `follow_up_review` | Lists follow-ups that are due; no browser work |
| `daily_briefing` | Pacing, pending approvals, active tasks, and failed or delayed runs |
| `draft_generation` | Drafts first messages and due follow-ups (at most 5) as approvals for review; never replies |

## Verify it works

Ask Muse to call `mcp_status` and `list_scheduled_tasks`. Then ask for the tool list: it must not include
`send_message`, `send_connection_request`, `export_data`, `import_data` or `update_settings`.

## Troubleshooting

- **401**: wrong, rotated or revoked `muse` token.
- **403**: `Host` not allowed (set `LINKEDIN_MCP_ALLOWED_HOSTS`), or the Tailscale login allowlist excludes the device's user.
- **Cannot connect**: desktop asleep or offline, `serve` not running, or Tailscale Serve not running.
- **A tool "does not exist"**: it is on the Muse deny list; use Claude Code or the dashboard.
- **Tasks never run**: the desktop is asleep, or `serve` has stopped (it exits with a message if another process holds the browser lock, so check that it is still running). Tasks only run inside `npm run serve`.

# jobhunt: complete feature reference (for Claude)

jobhunt is a local job-search and LinkedIn-outreach system: a Claude Code plugin (skills + form hook + `jobhunt` CLI) and one always-on user service that owns the dashboard, the MCP endpoint, the scheduler and a single owned Chrome tab through the extension bridge. The old service-owned headless Chromium is retained as a deprecated fallback. Everything runs on the user's machine. For exact tool signatures and error handling see [jobhunt-agent-prompt.md](jobhunt-agent-prompt.md); for what changed recently see [claude-changes.md](claude-changes.md).

## Hard guarantees (enforced by code)
- Nothing is sent without a prepared **approval id**; connection requests go without a note; messages only after the user approves that draft.
- Applications are filled up to the review page; the user submits and ticks consent boxes.
- All prose passes the humanizer and is recorded (`record_humanized`) before `prepare_*` accepts it.
- Caps (defaults 10 invites/day, 40/week, 25 messages/day, quiet hours 22:00-07:00, follow-up after 7 days) and ceilings (25/100/50) apply; `get_settings.pacing` shows what is left.
- One browser: queue (FIFO, interactive before scheduled, 3 minute default wait); no second owned browser session; no take-over.

## Skills (`/jobhunt:*`)
`setup` (first run, checks, service install), `search` (multi-source search, score, rank, ask per job), `campaign` (outreach before applying), `apply` (fill forms in the user's Chrome to the review page), `submitted` (log a submission, start outreach), `tailor-resume`, `cover-letter`, `humanizer`, `network-scan`, `jobsearch-telegram`.

## Job pipeline
Stages: `new` -> `campaign_started` -> `applied` -> `phone_screen` -> `onsite` -> `offer`, or `rejected` / `skipped`. `restore_job` returns a cleared or rejected job to its previous stage. `record_submission` is idempotent. `save_discovered_job` dedupes across sources (company + title + city, or URL). `score_job_fit` scores against the saved profile.

## MCP tools by area (65)
- **Jobs:** `search_jobs`, `save_discovered_job`, `list_jobs`, `get_job`, `score_job_fit`, `set_job_status`, `restore_job`, `record_submission`, `add_applied_job` (deprecated), `create_campaign_from_job`, `add_campaign_for_job`, `add_job_for_campaign`.
- **Campaigns:** `create_campaign`, `list_campaigns`, `get_campaign`, `update_campaign`, `archive_campaign`, `unarchive_campaign`.
- **People:** `search_people`, `list_targets`, `list_connections`, `get_person`, `check_accepted_connections`, `refresh_people`, `set_person_note`, `get_outreach_context`.
- **Outreach:** `prepare_connection_request(s)`, `send_connection_request`, `prepare_message`, `prepare_follow_up`, `send_message`, `list_approvals`, `cancel_approval`, `record_humanized`.
- **Replies and state:** `check_inbox`, `check_replies`, `log_reply`, `rate_thread`, `resolve_unknown`, `clear_accepted_connection`, `clear_follow_up`, `get_today`, `clear_today_item`, `snooze_person`, `unsnooze_person`, `close_overlay`.
- **Variants and results:** `save_variant`, `list_variants` (codes M#, F#, N#, permanent), `get_outreach_stats`.
- **Profile and settings:** `save_my_profile`, `get_my_profile`, `get_settings`, `update_settings`.
- **Scheduled routines (off by default; read and draft only):** `create_scheduled_task`, `list_scheduled_tasks`, `cancel_scheduled_task`, `delete_scheduled_task`, `list_notifications`, `mark_notification`.
- **Service, browser, data:** `auth_status`, `is_ready` (deprecated), `mcp_status` (with `health`), `capture_media`, `export_data`, `import_data`.
- Remote clients: Claude and Codex see all tools; Muse is denied 8 (policy in `src/http/policy.ts`).

## Dashboard (http://127.0.0.1:8787/, token via `jobhunt open`)
- **Board:** columns per stage (incl. Campaign started), search, List view (cards on phones), stage ageing ("Applied · 12 days, no reply" turns warning-coloured after 10 days, with Nudge a contact and Mark rejected), job panel with stage timeline, collapsible **Rejected** pool and Archive with Restore and Undo.
- **Outreach:** Today queue ("Accepted, say hi", replies, drafts, follow-ups due), read thread and draft, review dialog, explicit confirm to send, **Triage mode** (J/K/D/R/S), **Snooze** (tomorrow, 3 days, next week) with Undo, "Snoozed (N)" group with Wake now, drafts kept across tabs.
- **Campaigns / Campaign detail:** target tables, archive, **LinkedIn company id/URL** set and clear.
- **People:** table with filters, person detail with timeline and "Reply in Outreach".
- **Insights:** funnel, pacing, send-time heatmap, per-company and per-variant stats.
- **Settings:** caps, delays (seconds), quiet hours, per-campaign caps.
- **Command palette:** Ctrl/Cmd-K jumps to tabs, people, jobs, campaigns; `?` lists shortcuts. Navigation only.
- Behaviour: light/dark, mobile layouts, accessible dialogs, polling pauses in hidden tabs, gzip and long-cache assets.

## CLI (`jobhunt`)
`service install|start|stop|restart|status|uninstall|logs`, `open`, `doctor`, `bootstrap`, `login`, `register`, `humanize record|check|register-source`, `import-proficiently`, `clients list|rotate|revoke`.

## Data locations
`~/.jobhunt` (or `$JOBHUNT_DIR`): profile, preferences, resume variants, per-job folders, `job-history.md`, humanizer ledger. `~/.local/share/linkedin-mcp` (or `LINKEDIN_MCP_DATA_DIR`): state, LinkedIn browser profile, dashboard token, client tokens, logs.

## Known limits
The form hook inspects Claude in Chrome typing only (20+ words per string); `record_humanized` is honour-based; scheduled and dashboard-drafted text skips the humanizer gate (the user reviews it); `jobhunt doctor`'s session check reports cookie age only (use `auth_status` to confirm).

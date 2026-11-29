# jobhunt: what changed (for Claude)

Read this if you already know jobhunt from before PR #9 (merged 2026-11-12). The full, current reference is [claude-features.md](claude-features.md); the paste-in briefing is [jobhunt-agent-prompt.md](jobhunt-agent-prompt.md) (65 tools). After the service restart, reconnect (`/mcp`) so your tool list refreshes.

## 1. Removed: take-over / hand-over
- The **`take_over` tool is gone**, with the SIGTERM path, the take-over request file, the standby watch, the dashboard "Hand over / Keep this one" banner and `/api/runtime/handover|keep`.
- **One browser only.** A second stdio MCP never launches a second browser session and never signals the owner. `MCP_STANDBY` now means: use the owner's session, or ask the user to stop it. Do not try to take it.
- A standby re-checks the lock on its next tool call and activates only if the owner is gone (`mcp_status` is exempt: it never launches a browser).
- `STANDBY_REMEDY`: "Another MCP owns the browser. Use that one, or stop it and retry."

## 2. New tools (7)
| Tool | Use |
|---|---|
| `get_job(jobId)` | One stored job: stage history, fit, campaign, top contacts. No browser. |
| `get_person(personId)` | One stored person: profile, notes, campaigns, timeline, saved thread. No browser. |
| `restore_job(jobId)` | Undo a clear/reject: back to the previous stage (use this, not `set_job_status new`). Returns `{ job, restored }`. |
| `get_today()` | The dashboard Today list from stored data. |
| `clear_today_item(rung, personId, campaignId?)` | Clear one person off one Today rung. `personId` required. Clearing an unsent draft also cancels its approval. |
| `snooze_person(personId, days)` / `unsnooze_person(personId)` | Hide a person from Today for 1 to 30 days / end it early. |

## 3. Changed behavior
- **`check_replies`** now records the reply itself (`reply_logged`), once per inbound message (keyed by a hash), and reports `replyLogged`. Use `log_reply` only for replies seen outside it.
- **`prepare_message` / `prepare_follow_up`** return an existing pending draft with `existing: true` and prepare nothing, unless `replaceExisting: true` (old draft is cancelled after the new one is prepared).
- **`create_campaign`** is idempotent per company + role (returns `existing: true`) and always gives the campaign a job record. It and `update_campaign` accept **`companyId`** (digits); `update_campaign` clears `companyId`/`companyUrl` with `null` or `""`.
- **`get_settings`** now includes `pacing`: used/cap/remaining today and this week, `canSendNow`, `nextSlotAt`, `quietHoursActive`. Plan batches from it.
- **`update_settings`** refuses caps above 25 connection requests/day, 100/week, 50 messages/day (checked on write only; saved higher values still load).
- **`check_accepted_connections`** visits at most 20 profiles per call by default (max 100), reports `notChecked`, and validates `since`.
- **`mcp_status`** adds a `health` view (null on standby): data version, pending drafts/approvals, caps left, scheduler errors, recent action errors, last cached session check. It never opens the browser.
- **Company id lookup** is more robust: it falls back to the id next to the page's own slug, and uses an id written in the URL directly. If `search_people` says the company id can't be resolved, set `companyId` on the campaign (the dashboard Campaign detail page has a "LinkedIn company" field too).
- **Dashboard `/api/today/clear`** requires a `personId` (no clear-the-whole-list mode). The dashboard add-job route de-duplicates.
- **`list_connections`** description corrected: it is a live LinkedIn search, not a stored read.

## 4. Deprecated (still work)
- `is_ready`: use `auth_status`, or `mcp_status` when you don't want the browser opened.
- `add_applied_job`: creates a new record every call. Prefer `save_discovered_job` + `record_submission`.

## 5. CLI
- `jobhunt doctor` adds checks: service running, MCP endpoint answering, saved browser profile and cookie age, Chromium installed for the deprecated fallback, Claude Code registration. It launches no browser. Run it as `node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" doctor` if `jobhunt` isn't on PATH.
- New `jobhunt clients list|rotate|revoke` (HTTP client tokens).

## 6. Dashboard (user-facing; useful to know when guiding them)
Outreach **Triage mode** (J/K/D/R/S; R only opens the review dialog) and **Snooze** (replaces Skip, with a real Undo and a "Snoozed (N)" group); **Rejected pool** on the Board with Restore; **stage ageing** and a **stage timeline** on jobs; **command palette** (Ctrl/Cmd-K, `?` for shortcuts; navigation only); drafts survive tab switches; gzip + long-cache assets; self-hosted fonts.

## 7. Unchanged rules
Nothing sends without a prepared approval; humanizer enforced; caps and quiet hours apply; one owned Chrome tab driven by the service, with the old headless Chromium retained only as a deprecated fallback.

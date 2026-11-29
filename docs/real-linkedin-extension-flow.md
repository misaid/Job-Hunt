# Real LinkedIn flow — extension bridge

This is the real-Chrome runbook for the extension bridge. It uses the actual MCP tools in this repo. **No live LinkedIn action has been run as part of writing this document.** Read-only local checks are safe; anything that opens LinkedIn or writes to it needs an explicit go-ahead.

## Hard gates

- Google Chrome only. Do not start headless Chromium for LinkedIn work in extension mode.
- The extension bridge is already the default for `jobhunt serve`; do not flip it during a read-only run.
- The only approved message recipient is **Mohamed Said**:
  - personId: `per_cd46adc3-167f-4b2f-bc77-e70389d1a595`
  - campaignId: `cmp_3169e3ff-c092-4018-bfc9-4c4aa57cd1fd`
  - profile: `https://www.linkedin.com/in/mohamed-said-ba5484287/`
- Recipient, campaign, or text mismatch means stop. Do not “fix it with a retry.”
- An ambiguous write, failed send, or reconnect during a write means stop. Get a fresh approval before trying again.
- Never reuse a consumed approval. `send_message` and `send_connection_request` take one `approvalId` only.
- No live validation or send until you explicitly say to go live.

## One-time local setup

Use a separate terminal for the server. The installed systemd service is stopped, so the central `jobhunt serve` process is started manually. `jobhunt serve` now defaults to the extension bridge; the explicit variable is optional but harmless.

```bash
cd /path/to/jobhunt

pkill -f '[n]pm run serve|[t]sx src/serve.ts' || true
rm -f /home/archmo/.local/share/linkedin-mcp/mcp.lock
LINKEDIN_MCP_ALLOWED_HOSTS=archlinux.taild0d1fe.ts.net \
npm run serve
```

The retained headless Chromium is deprecated and only used when `JOBHUNT_BROWSER=headless` is set explicitly, or in a stdio client that has no extension bridge.

Expected endpoints:

```bash
curl -fsS -o /dev/null -w 'dashboard:%{http_code}\n' http://127.0.0.1:8787/
curl -fsS -o /dev/null -w 'mcp:%{http_code}\n' http://127.0.0.1:8788/mcp
```

Both should print `200`.

Load the unpacked extension from `extension/` in Chrome. The toolbar popup now polls every 2 seconds while open and refreshes as soon as the popup becomes visible again. A healthy popup shows **Ready**, one owned tab, debugger **Attached**, and tab group **jobhunt**. A transient background miss shows **Retrying…**, not a stuck **Unavailable**.

Do not open a second authenticated client directly against `ws://127.0.0.1:8788/extension`; it can displace the native host socket.

## MCP helper

This prints no token. Paste into the shell you will use for the flow.

```bash
MCP_URL=http://127.0.0.1:8788/mcp
CLIENT_TOKENS=/home/archmo/.local/share/linkedin-mcp/clients.json
AUDIT_LOG=/home/archmo/.local/share/linkedin-mcp/audit.log

mcp() {
  local name="$1" args='{}'
  if [ "$#" -ge 2 ]; then args="$2"; fi
  local token
  token=$(jq -r 'to_entries[0].value' "$CLIENT_TOKENS")
  curl -fsS -X POST "$MCP_URL" \
    -H "Authorization: Bearer $token" \
    -H 'Content-Type: application/json' \
    -H 'Accept: application/json, text/event-stream' \
    --data "$(jq -nc --arg name "$name" --argjson args "$args" \
      '{jsonrpc:"2.0",id:1,method:"tools/call",params:{name:$name,arguments:$args}}')" \
  | jq -r '.result.structuredContent // .result.content[0].text // .empty' \
  | jq -c 'fromjson? // .'
}
```

Record the start time once, before any later phase:

```bash
FLOW_START=$(date -u +%Y-%m-%dT%H:%M:%SZ)
echo "$FLOW_START"
```

## Phase A — local only, never opens LinkedIn

Run these first. They are safe before go-live.

```bash
mcp mcp_status '{}'
mcp get_settings '{}'
mcp list_approvals '{"status":"pending"}'
mcp get_today '{}'
```

Accept only if:

- `mcp_status` is `active`.
- `holder` is `null` and `browserQueue.waiting` is `0`.
- `pendingApprovals` and `pendingDrafts` are `0` before you intentionally prepare a draft.
- `pacing.*.canSendNow` is `true` and `quietHoursActive` is `false`.
- No `recentActionErrors` from this run. Historical `SELECTOR_FAILED` entries from earlier local runs are not a go signal by themselves.

Current saved pacing to expect from this machine:

- `minDelayMs` 3000, `maxDelayMs` 9000.
- `messagesPerDay` 25, 23 left at the time this runbook was written.
- `invitesPerDay` 20, 26 left this week.
- Quiet hours configured 18:00–07:00 `America/Edmonton`, currently disabled.

If `holder` is not `null`, stop. Do not queue work behind another browser holder.

## Phase B — real LinkedIn, read-only only

Run only after explicit go-live approval. One browser action at a time. Wait 60–120 seconds between live reads and never run them in parallel.

### B1. Session check

```bash
mcp auth_status '{}'
```

`auth_status` can load LinkedIn when the cached check is stale. `mcp_status` is the only check that never opens the browser.

### B2. Stored target check — no browser

```bash
mcp get_person '{"personId":"per_cd46adc3-167f-4b2f-bc77-e70389d1a595"}'
```

Verify the returned profile is Mohamed Said and the slug is `mohamed-said-ba5484287`. Stop on any mismatch.

### B3. Drafting context — may browse read-only

```bash
mcp get_outreach_context \
  '{"personId":"per_cd46adc3-167f-4b2f-bc77-e70389d1a595","campaignId":"cmp_3169e3ff-c092-4018-bfc9-4c4aa57cd1fd","refreshContext":"never"}'
```

Use `refreshContext":"never"` first. Only change it to `auto` or `force` if you explicitly allow a read-only profile/activity fetch.

### B4. Inbox sweep — read-only, opens Messaging list only

```bash
mcp check_inbox '{}'
```

`check_inbox` does not open a conversation and does not mark threads read. It only reports replies from tracked people and can confirm an earlier send when the list proves the text is there.

### B5. One conversation — marks that thread read

```bash
mcp check_replies '{"personId":"per_cd46adc3-167f-4b2f-bc77-e70389d1a595","campaignId":"cmp_3169e3ff-c092-4018-bfc9-4c4aa57cd1fd"}'
```

Only call this when you intend to answer that person. It sends nothing, but LinkedIn marks the thread read.

### B6. Close the owned overlay when done

```bash
mcp close_overlay '{}'
```

A conversation holding an unsent draft is left open and reported; that is a stop condition, not something to click through.

## Phase C — one approved send to Mohamed only

Do not start this phase unless a specific send was explicitly authorized and the exact final text was humanized and recorded.

### C1. Record the exact text

Run the humanizer skill on the final text, then record the exact string that will be sent:

```bash
mcp record_humanized '{"texts":["EXACT FINAL TEXT HERE"]}'
```

`prepare_message` refuses text that was not recorded this way. `test message` was previously recorded unchanged; do not assume a new string is covered.

### C2. Prepare — nothing is sent

```bash
mcp prepare_message \
  '{"personId":"per_cd46adc3-167f-4b2f-bc77-e70389d1a595","campaignId":"cmp_3169e3ff-c092-4018-bfc9-4c4aa57cd1fd","text":"EXACT FINAL TEXT HERE"}'
```

Check the result carefully:

- `existing: true` means an old pending draft was returned. Do not send it unless it is the exact approved text. Do not pass `replaceExisting` casually; it cancels the existing draft.
- `warnings` about the same text sent outside the app must be surfaced before proceeding.
- Copy the returned `approvalId`.

### C3. Review the approval

```bash
mcp list_approvals '{"status":"pending"}'
```

Confirm one pending approval with the right person, campaign, and exact text. If anything is off:

```bash
mcp cancel_approval '{"approvalId":"apr_..."}'
```

### C4. Send once

```bash
mcp send_message '{"approvalId":"apr_..."}'
```

One call. No retry. If the result is success, ambiguous, or an error, stop and inspect the diagnostics before doing anything else.

### C5. Verify

```bash
mcp list_approvals '{"status":"used"}'
mcp get_person '{"personId":"per_cd46adc3-167f-4b2f-bc77-e70389d1a595"}'
```

The approval must be `used`. The timeline must show exactly one send with the exact text. Diagnostics are under:

```text
/home/archmo/.local/share/linkedin-mcp/screenshots/<timestamp>-message-sent/diagnostics.json
```

The earlier verified `test message` artifact is:

```text
/home/archmo/.local/share/linkedin-mcp/screenshots/2026-11-28T09-50-28-228Z-message-sent/diagnostics.json
```

## Phase D — connection request path

Only if a connection request, not a message, was explicitly authorized.

```bash
mcp prepare_connection_request \
  '{"personId":"per_cd46adc3-167f-4b2f-bc77-e70389d1a595","campaignId":"cmp_3169e3ff-c092-4018-bfc9-4c4aa57cd1fd","note":"EXACT APPROVED NOTE"}'
mcp list_approvals '{"status":"pending"}'
mcp send_connection_request '{"approvalId":"apr_..."}'
```

The same rules apply: exact recipient, exact note, one send, no blind retry, fresh approval after any ambiguity.

## Timing and stop rules

- One browser-holding tool at a time; wait for `holder: null` before the next one.
- 60–120 seconds between live reads; let the configured 3–9 second send pacing run.
- No bulk sends, no parallel checks, no rapid reconnect tests, no timing probes.
- Stop immediately on CAPTCHA, login wall, wrong recipient, restored draft, dialog uncertainty, selector failure, `holder != null`, quiet hours active, or a cap being exhausted.
- After a failed or ambiguous write, do not call `send_message` or `send_connection_request` again. Prepare a fresh approval only after the state is understood and explicitly approved.

## Final audit check

Prove what happened during the run:

```bash
jq -s --arg start "$FLOW_START" '
  map(select(.at >= $start and (.tool == "send_message" or .tool == "send_connection_request")))
' "$AUDIT_LOG"
```

Expected for a read-only run:

```json
[]
```

For an authorized single message, expect exactly one entry. Anything else means stop and investigate before another action.

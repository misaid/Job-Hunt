# Humanizer and message variants

## Message variants: M, F and N codes

Message templates (variants) are used by short codes, assigned automatically when a variant is saved:

- **M1, M2, ...** first messages
- **F1, F2, ...** follow-ups
- **N1, N2, ...** connection notes

A code is never changed or reused, so old stats stay attached to the right variant. The long name stays as an optional label. Say "use M2" in chat; tools that take a variant (`prepare_message`, `prepare_follow_up`) accept a code as `variantId`, and the dashboard's variants list and Insights show the codes. `save_variant` and `list_variants` show them too. Existing variants got codes in creation order when the data was upgraded.

**From the dashboard.** An accepted person with no draft gets a picker of first-message variants in Outreach. Picking one fills its template from the person and campaign, and the review and send that follow carry that variant, so a dashboard send counts toward the variant's stats just like a send from `prepare_message`. A message you write yourself carries none. **Personalize with Claude** rewrites the filled template for the person.

## Humanizer

Prose written for you must go through the full humanizer skill (all 25 patterns, no light mode) before it is used. The rule is checked in code, so the agent cannot quietly skip it.

**What is enforced:** resume tailoring edits, the cover letter body, open-ended and behavioral application answers, and outreach messages and follow-ups. **What is not:** facts (name, contact details, school, dates, employers, salary, work authorization, other answer-bank values) and the placeholders filled into a base cover letter. One pass per piece, not per field: one over the resume edits, one over the cover letter body, one over all open-ended answers together.

**How it is enforced:**

- A ledger, `humanized.json` in the jobhunt data folder, records the exact texts that passed. `record_humanized` (MCP tool) or `jobhunt humanize record <file>` adds to it. `jobhunt humanize register-source <file>` marks your own files (resume variants, base cover letter) as already fine.
- The MCP tools `prepare_message` and `prepare_follow_up` refuse text that is not in the ledger with `HUMANIZER_REQUIRED`.
- A Claude Code `PreToolUse` hook (`hooks/hooks.json`, running `jobhunt hook form-gate`) on Claude in Chrome's `form_input` tool and on `computer` typing (`action: type`) blocks text of 20 or more words until it has been recorded. For `form_input` every string value in the call is checked. Short values such as names, emails and addresses pass. A broken hook never blocks the browser: unreadable input or an internal error allows the call and prints a one-line warning.
- The resume and cover letter compile scripts run `jobhunt humanize check` before `pdflatex` and refuse to compile text that has not passed.

**To skip it:** only when you say so. The agent then records the text with `skippedByUser` set to what you said (`record_humanized`), or `jobhunt humanize record <file> --skipped-by-user "<reason>"`. A skip is recorded in the ledger. **To turn enforcement off entirely:** `JOBHUNT_REQUIRE_HUMANIZER=0`.

**Coverage.** All text the app or an AI generates for outreach must pass the humanizer before it can be prepared or sent. A second Claude pass applies the full skill, and any failure leaves the draft marked as not humanized.

| Outreach text | How it is humanized | Enforced |
|---|---|---|
| First message, follow-up from chat | the agent runs the skill and calls `record_humanized` (the `draft_outreach` prompt says so) | `prepare_message`, `prepare_follow_up` |
| Connection note from chat, single or batch | same | `prepare_connection_request` (a bad note in a batch fails only its own request) |
| Scheduled routine draft | automatic second Claude pass | `prepare_*` (a failed pass skips the draft and retries next run) |
| Dashboard Read thread and draft, Personalize | automatic second Claude pass; the editor shows a "Not humanized" note when it fails | sending an unchanged failed draft is refused; editing it makes it yours |
| Say-hi template fill, text you type or edit | not applied: your own words | exempt |

The pass uses one extra headless Claude call per draft (usage purpose `humanize`, visible in Usage). A test fails if a new `skipHumanizerGate: true` appears anywhere except the dashboard's owner-text path.

**Known gaps.** The check protects against a forgetful agent, not a hostile one.

- Text typed through `javascript_tool` (and any browser route other than form_input and computer typing) is not inspected.
- The form hook looks at values of 20 or more words; shorter free text passes.
- The dashboard remembers which generated drafts failed the humanizer pass in memory only. After a server restart, a draft shown before the restart can be sent unchanged.
- The wording of the dashboard and scheduler draft prompts is editable in Settings > Prompts (see Dashboard). The humanizer pass and gate run after the draft, so editing the prompt does not turn them off.
- In the cover letter flow, the `fills.tex` file of filled-in lines is honor-system: nothing verifies that it holds only your values and no body prose.
- `record_humanized` is open to any connected client, so a client can record text it did not humanize. Skips by the user are recorded but not surfaced anywhere.

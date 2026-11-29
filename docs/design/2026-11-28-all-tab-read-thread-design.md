# Design: All-tab thread sync and draft

Date: 2026-11-28
Status: approach 1 approved; owner granted implementation agency.

## Context

Outreach has two modes: `focused` and `all`. The **Focused / All** segment currently sits in a second bar below the top stats strip. The top strip shows sent, accepted and to-do counts, which are also available in Insights. The person pane is shared by both modes, but `ComposeView` only renders **Read thread and draft** when `rung === 'replied_awaiting'`.

`readAndDraft` already syncs a LinkedIn thread through `checkReplies`: `readThreadFull` walks back to the last stored message that matches, continues slightly past it as an overlap check, fills in newer messages, and treats LinkedIn as the source of truth. After the sync it only drafts when an inbound message exists; otherwise it throws `DRAFT_UNAVAILABLE`. As a result, opening a person in **All** gives no way to sync their message history.

## Goals

- Move **Focused / All** to the front of the Outreach top bar, and remove the sent / accepted / to-do numbers from Outreach. Insights keeps those numbers.
- In **All**, selecting any person offers **Read thread and draft** whenever there is no draft.
- One click syncs the LinkedIn history and seeds a draft: a reply when there is an inbound message, a follow-up when there are only outbound messages.
- Preserve the existing sync rule and LinkedIn-as-source-of-truth behavior.

## Non-goals

- No sends, invites or approvals. An approval is still created only at **Review and send**.
- No change to **Focused** mode behavior.
- No separate **Sync** button.
- No import of messages from outside LinkedIn; only LinkedIn thread history is synced.

## UX

- Top bar order: **Focused / All**, then the All-directory count when in All, then **Check inbox**, **Check accepted**, **Triage mode**. The three stat spans and the second segment bar are removed.
- In **All**, the person pane receives `readAlways = true`. `ComposeView` then shows **Read thread and draft** for any person with no draft, not just `replied_awaiting`. The say-hi variant picker stays where it applies; both controls may be present.
- In **Focused**, behavior is unchanged: the button is only shown for `replied_awaiting`.
- Disabled states stay as today: browser busy, actions unavailable, read in flight, send in flight, or a dialog open. The title explains why.
- On success, the synced thread appears in the thread view, the generated draft appears in the editor, and **Review and send** becomes available. No approval is created.

## Data flow

1. Clicking **Read thread and draft** posts to `/api/person/:id/read-and-draft`.
2. `readAndDraft` takes its per-person in-flight guard.
3. It runs `checkReplies` under `BrowserMutex`. The existing read, anchored merge, overlap and store write are unchanged; LinkedIn remains authoritative.
4. From the synced thread, `hasInbound = messages.some((m) => m.direction === 'in')`.
5. An empty thread still returns `DRAFT_UNAVAILABLE` ("nothing to sync yet"); there is no message to answer or follow up on.
6. `draftReply` receives `promptId = hasInbound ? 'reply' : 'follow_up'`. The same person, campaign, profile, limits, sentiment and humanizer gates apply.
7. `buildDraftPrompt` selects `texts[promptId]` for the editable wording while keeping the fixed data fences and JSON contract.
8. The result contract stays `ReadAndDraftResult`; no approval is written.

## Error handling

- Browser read failures keep their original error code; no draft, no approval, in-flight guard released.
- An empty thread keeps `DRAFT_UNAVAILABLE`, with copy saying there is nothing to sync yet.
- Claude or humanizer failures keep current behavior: original text may be returned with `humanized: false`, and review refuses unchanged unhumanized text.
- Quiet hours, caps and recipient checks stay as `DraftCheck` problems, not thrown errors.
- A view-only dashboard disables the button as today.

## Testing

- TDD: write failing tests before implementation.
- Dashboard action tests: a one-sided thread resolves with a draft and the follow-up prompt; an empty thread still errors with the new copy; the existing reply path is unchanged.
- Prompt-builder test: `promptId: 'follow_up'` uses the follow-up wording.
- Web tests: the stats are absent, the segment comes before the check buttons, and All shows the button for a non-waiting rung.
- Full verification: focused tests, full `npm test`, typecheck, build.

## Risks

- A follow-up draft with no inbound message may read awkwardly. Mitigated by the existing `follow_up` prompt, humanizer pass and the mandatory review gate.
- In All, the button and variant picker may both appear. Both are explicit choices; neither sends anything without review.

## Self-review

- No placeholders or unresolved contradictions.
- Scope is one subsystem: Outreach UI plus its dashboard action.
- Types are explicit: `promptId: 'reply' | 'follow_up'`, `readAlways: boolean`, `ReadAndDraftResult` unchanged.

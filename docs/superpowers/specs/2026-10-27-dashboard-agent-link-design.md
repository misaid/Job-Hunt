# Dashboard ↔ agent link: read, draft, edit and send from the dashboard

Status: implemented on this branch (2026-10-27), pending the owner's live check. Date: 2026-10-27. Branch: `feat/dashboard-redesign-v2`.

## Intent and why

The dashboard (J*b Hunt v2) shows who replied, but acting on a reply still means going back to an AI client: read the thread, rate it, prepare a draft, approve it, send it. The owner wants to do all of that from the person's page: have the agent write the first draft, edit it or write their own message, and send it there.

The owner's overriding concern is that a wrong message, or a message to the wrong person, must be impossible. Everything below is shaped by that.

## Goals

1. From a person's page in the dashboard, one click ("Read thread and draft") reads only that person's conversation, saves it, rates it overall, and has Claude write a draft reply.
2. The draft can be edited, or replaced by a message the owner writes, with live checks.
3. Sending is two steps: Send opens a review showing the exact text, the recipient's name and photo and the passed checks; only "Yes, send to <name>" there sends.
4. The dashboard starts when the MCP starts and ends when the MCP session closes. `npm run dashboard` on its own still works as a read-only dashboard.
5. Only one LinkedIn MCP, one headless Chromium and one dashboard run at a time. A newer MCP tells the owner about the older one and asks before taking over.
6. Production ready: tested, with clear errors, no silent failure paths on anything that sends.

## Non-goals

- No automatic sending, ever. No sending without the review-and-confirm step.
- No drafting from the inbox preview alone. A draft is written only after the thread has been read.
- No reading of any inbox other than Focused, and no bulk thread reads. Opening a thread marks it seen, so only the person chosen is opened (standing rule, see memory "LinkedIn inbox read rules").
- No Anthropic API key and no new paid service; Claude runs through the owner's existing Claude Code subscription.
- No multi-user or remote access. Everything is local to the owner's machine.

## Anti-goals (a failure even if it technically works)

- A message containing any of `[ ] < > { }` is sent. These characters are blocked everywhere a message is sent, with no override, including when the owner typed them.
- A message goes to anyone other than the person whose page the owner is on.
- A placeholder, template token, or leftover drafting text is sent.
- A thread is opened without the owner choosing that person.
- A second MCP, Chromium or dashboard is started silently.

## Decisions the owner made

- Draft when the thread is read, not when a reply is detected.
- Sending feels like option B: review, then confirm.
- Brackets and placeholders are never sent; a wrong recipient is never allowed.
- Dashboard lifetime equals MCP lifetime; the dashboard may be run on its own as read-only.
- One MCP at a time; a new one informs the owner and asks whether to take over.
- Claude via the owner's Claude Code subscription.
- **Both ways to send stay.** An AI client keeps `prepare_message` and `send_message` (iterative drafting in a chat, then sending with the owner's approval there), and the dashboard is the manual route with the two-step review. Both paths get the same server-side rules (bracket ban, recipient check, duplicate check, limits). The dashboard may send an approval an AI client created, and an AI client may send an approval the dashboard created, since the rules live in the server.

Status: design approved by the owner on 2026-10-27 ("This looks good, continue").

## Calls I made (the owner has not seen these, please check them)

- **Dashboard runs inside the MCP process.** The MCP starts the existing dashboard server when it starts, so dashboard actions use the same browser session directly. No queue and no second port.
- **Standalone `npm run dashboard`** stays read-only; action buttons say the MCP must be running.
- **Standby mode.** A new MCP that finds a live older one opens no browser and no dashboard. Every tool answers with a message naming the older session (start time, last activity) and says to say "take over". A take-over tool then asks the older session to shut down cleanly (closing its browser and dashboard), waits about ten seconds, and starts normally. If the older session is mid-send, take-over is refused. A stale lock (dead process) is cleared silently.
- **Banner on the older dashboard** offering "Hand over" or "Keep this one" when a newer session is waiting.
- **Drafting runs as a headless `claude -p` call with no tools**, given only the conversation context and returning plain text and a sentiment. It must not start another LinkedIn MCP (that would fight the lock). The dashboard process then creates the approval itself through the same code path as `prepare_message`.
- **The bracket rule also covers** follow-ups and connection notes, not only messages.
- **Approval integrity.** The text on the review screen must be exactly the text attached to the approval that gets consumed (compare a hash); any edit creates a new approval. Approvals keep their 15 minute life.

## More calls I made (added after the builder check; please check them)

- **The bracket rule applies to every send path**, including `prepare_message` and `send_message` called by an AI client, not only the dashboard.
- **Standalone `npm run dashboard` does not take the lock.** The embedded dashboard owns the default port. If an MCP's dashboard is already up, the standalone one prints that URL and exits; otherwise it runs read-only on the default port. `src/login.ts` and `scripts/smoke.ts` also open Chromium on the same profile, so they refuse to start while an MCP holds the lock.
- **Standby blocks every tool except a status tool and `take_over`.** That keeps two processes from ever writing the state file at once.
- **One browser mutex covers every browser action,** whether it comes from the dashboard or an AI client's tool call. A second action waits its turn for a short time, then fails with "browser busy: <what> is running". A send holds the mutex from start to finish, so a thread read can never navigate away from a conversation mid-send.

## Constraints

- Existing guards stay and are not weakened: unresolved-placeholder check, recipient verification against the open conversation, duplicate-message check, pacing and quiet hours, single-use approvals, ambiguous-write handling.
- The server enforces every safety rule at the moment of sending; the dashboard's checks are only a courtesy.
- State lives in the existing locked state file; threads and ratings are already saved per person.
- Dashboard write routes already require the dashboard token; new routes must too, and must reject cross-origin requests.
- The `claude` CLI is installed locally (2.1.312) and is used non-interactively.

## What the builder decides

Module layout, lock-file format and location, the exact `claude -p` flags and prompt, how a draft's sentiment is returned, port selection when the default is taken, UI details beyond the mockups, error-message wording, and the test strategy (the existing browser adapter tests use hand-made page doubles; sending must never be exercised against live LinkedIn in tests).

## Edge cases to cover

- Double-click or two tabs on Send: only one send per approval.
- The owner edits after the review screen opens: the review resets.
- Thread read fails or comes back empty: no draft is written, and the page says so.
- Claude is unavailable, slow or returns unusable text: the page says so and the owner can write their own.
- A send comes back ambiguous: show the existing "check LinkedIn manually, do not retry" guidance and block retry.
- The MCP session closes while a draft is being written: nothing is sent and no half-state is left.

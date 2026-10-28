# Dashboard ↔ Agent Link Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** From a person's page in the dashboard, read only their thread, get an AI-written draft, edit or replace it, and send it after a review-and-confirm step, with one MCP, one Chromium and one dashboard running at a time, and no message containing `[ ] < > { }` ever sent.

**Architecture:** The MCP process becomes the single owner of the LinkedIn browser and starts the existing dashboard server in-process, handing it a `DashboardActions` object that shares the browser (behind one mutex) and the store. A lock file in the data directory enforces one active MCP; a newer MCP starts in standby and can take over only on the owner's say-so. Drafting runs as a tool-less headless `claude -p` call that returns text and a sentiment, and the dashboard process (not Claude) creates the approval through the existing `prepareMessage` path. All safety rules live server-side in the existing validation and send code.

**Tech Stack:** TypeScript (Node 22, ESM, `.js` import suffixes in `src/` non-web files), vitest, zod, Playwright, existing React 19 + Tailwind web app in `src/web`.

**Spec:** `docs/superpowers/specs/2026-10-27-dashboard-agent-link-design.md`

## Global Constraints

- A message containing any of `[ ] < > { }` is never sent: blocked on every send path (message, follow-up, connection note), no override.
- The recipient is always verified; a wrong recipient is never allowed.
- Sending is two steps: Send opens a review (exact text, recipient name and photo, passed checks); only "Yes, send to <name>" sends.
- No automatic sending, ever. No drafting from the inbox preview alone.
- Reads only the Focused inbox, never in bulk; only the chosen person's thread is opened (opening marks it seen).
- Claude runs through the owner's Claude Code subscription (`claude` CLI, non-interactive); no API key, no new paid service.
- Dashboard lifetime equals MCP lifetime; standalone `npm run dashboard` stays read-only.
- One MCP, one Chromium, one dashboard at a time; a newer MCP informs the owner and asks before taking over.
- Existing guards are not weakened: placeholder check, recipient verification, duplicate check, pacing, quiet hours, single-use approvals, ambiguous-write handling. Approvals keep their 15 minute life (`APPROVAL_TTL_MS`).
- Dashboard write routes require the dashboard token and reject cross-origin requests.
- Tests never send to live LinkedIn.
- Both ways to send stay: AI client `prepare_message`/`send_message` and the dashboard. Both get identical server-side rules.

## Review Focus

1. Fullwidth and look-alike bracket characters (`［ ］ ＜ ＞ ｛ ｝`, U+FF3B etc.) must also be refused, not just ASCII. Pinned in Task 1.
2. Text edited after the review screen opened must not be sent under the old approval (`REVIEW_STALE`). Pinned in Task 9.
3. Double click on "Yes, send", or the same approval from two tabs, sends once. Pinned in Task 9.
4. A send whose person id differs from the approval's person is refused (`RECIPIENT_MISMATCH`). Pinned in Task 9.
5. Claude returning invalid JSON, empty text, brackets, or timing out yields no draft and a clear message, never a partial or unchecked draft. Pinned in Task 6.

---

### Task 1: Forbidden characters on every send path

**Files:**
- Modify: `src/domain/validation.ts`, `src/errors.ts` (add `'FORBIDDEN_CHARACTERS'` to `ErrorCode`), `src/browser/adapter.ts` (`sendMessage`, `sendConnectionRequest`)
- Test: `tests/domain/validation-forbidden.test.ts`, `tests/browser/adapter-send-guard.test.ts`

**Interfaces:**
- Produces: `forbiddenCharactersIn(text: string): string[]` (distinct characters in order of appearance, after NFKC normalization); `assertNoForbiddenCharacters(text: string, kind: 'message' | 'connection note'): void` throwing `AppError('FORBIDDEN_CHARACTERS', …, remedy, { characters })`; `assertSendableText(text: string, kind: 'message' | 'connection note'): void` = forbidden characters then `assertNoUnresolvedPlaceholders`.

- [ ] **Step 1: Write failing tests** in `validation-forbidden.test.ts`: `forbiddenCharactersIn('a [b] <c> {d}')` equals `['[', ']', '<', '>', '{', '}']`; `forbiddenCharactersIn('plain text, 3 < 4? no')` equals `['<']`; fullwidth `'［x］'` returns `['[', ']']`; `'Hello Dana'` returns `[]`. `assertMessageValid({ text: 'Hi [name]', … })`, `assertMessageValid({ text: 'Hi <3', … })` and `assertNoteValid('Hi {x}', settings)` each throw with `code: 'FORBIDDEN_CHARACTERS'` and the remedy names the characters found; clean text passes. In `adapter-send-guard.test.ts` (page double that records `fill`/`type`/`click` calls): `new PlaywrightBrowser(handle(page)).sendMessage('dana', 'Hi [x]', 'Dana Reed')` rejects `FORBIDDEN_CHARACTERS` and the page double recorded no typing and no click; same for `sendConnectionRequest` with a note containing `<`.
- [ ] **Step 2: Run** `npx vitest run tests/domain/validation-forbidden.test.ts tests/browser/adapter-send-guard.test.ts` → Expected: FAIL (functions missing).
- [ ] **Step 3: Implement** the three functions in `validation.ts`; call `assertNoForbiddenCharacters` first inside `assertMessageValid` and `assertNoteValid`; call `assertSendableText` as the first statement of `PlaywrightBrowser.sendMessage` and of the note path of `sendConnectionRequest`, before any navigation or typing.
- [ ] **Step 4: Run** the same command plus `npm test` → Expected: PASS, no regressions.
- [ ] **Step 5: Commit** `feat(safety): never send [ ] < > { } on any send path`.

### Task 2: Single-instance lock

**Files:**
- Create: `src/runtime/instance-lock.ts`
- Modify: `src/errors.ts` (add `'MCP_RUNNING'`)
- Test: `tests/runtime/instance-lock.test.ts`, `tests/fixtures/lock-holder.mjs` (a tiny script that acquires the lock, then removes it on SIGTERM)

**Interfaces:**
- Produces:
  ```ts
  export interface LockHolder { pid: number; startedAt: string; lastActivityAt: string; busy: boolean; dashboardUrl: string | null }
  export interface InstanceLock { touch(): void; setBusy(busy: boolean): void; setDashboardUrl(url: string | null): void; release(): void }
  export type LockResult = { status: 'acquired'; lock: InstanceLock } | { status: 'held'; holder: LockHolder }
  export function acquireInstanceLock(dataDir: string, now?: () => Date): LockResult
  export function readLockHolder(dataDir: string): LockHolder | null
  export function assertNoRunningMcp(dataDir: string): void
  export async function requestTakeOver(dataDir: string, holder: LockHolder, opts?: { timeoutMs?: number; signal?: (pid: number) => void }): Promise<'taken_over' | 'refused_busy' | 'timed_out'>
  ```
  The lock file is `<dataDir>/mcp.lock` (JSON, created with the `wx` flag so two starters cannot both win).

- [ ] **Step 1: Write failing tests:** acquiring in an empty temp dir returns `acquired` and writes the file; a second call while the first lock is held (same process) returns `held` with that `pid`; a lock file naming a dead pid (use `2 ** 22 + 12345`) is cleared and acquired; `release()` removes the file; `touch()` advances `lastActivityAt`; `readLockHolder` returns `null` and deletes a stale file; `assertNoRunningMcp` throws `MCP_RUNNING` naming the pid when held and passes when free; `requestTakeOver` returns `refused_busy` when `holder.busy` is true without signaling; with a spawned `tests/fixtures/lock-holder.mjs` child it returns `taken_over` after the child exits; with a holder that ignores the signal and `timeoutMs: 300` it returns `timed_out`.
- [ ] **Step 2: Run** `npx vitest run tests/runtime/instance-lock.test.ts` → Expected: FAIL.
- [ ] **Step 3: Implement** per the interfaces. Staleness = `process.kill(pid, 0)` throws `ESRCH`. `requestTakeOver` sends SIGTERM (the existing graceful shutdown in `src/index.ts` closes the browser and exits) via `opts.signal ?? process.kill`, then polls for the lock file to disappear every 100ms until `timeoutMs` (default 10000).
- [ ] **Step 4: Run** the test file → Expected: PASS.
- [ ] **Step 5: Commit** `feat(runtime): one-MCP-at-a-time instance lock with takeover`.

### Task 3: Browser mutex over every browser action

**Files:**
- Create: `src/runtime/browser-mutex.ts`, `src/browser/guarded.ts`
- Modify: `src/errors.ts` (add `'BROWSER_BUSY'`)
- Test: `tests/runtime/browser-mutex.test.ts`, `tests/browser/guarded.test.ts`

**Interfaces:**
- Produces: `class BrowserMutex { constructor(opts?: { waitMs?: number; onBusyChange?: (busy: boolean, label: string | null) => void }); run<T>(label: string, fn: () => Promise<T>): Promise<T>; current(): string | null }`; `withBrowserMutex(browser: Browser, mutex: BrowserMutex): Browser` returning an object with every method of `Browser`, each wrapped in `mutex.run('<methodName>', …)`.
- Consumes: the `Browser` interface from `src/browser/adapter.ts`.

- [ ] **Step 1: Write failing tests:** two overlapping `run` calls execute strictly one after the other in call order; a call that waits longer than `waitMs` (use 50) rejects `BROWSER_BUSY` with a message containing the running label (`"browser busy: sendMessage is running"`) and the first call still completes; the mutex releases after a rejected `fn`; `current()` is the label while running and `null` after; `onBusyChange` fires `true`/`false`. In `guarded.test.ts` a fake `Browser` whose methods record start and end: calling `readThread` and `sendMessage` concurrently on the wrapped browser never interleaves their start/end records; every method name on the `Browser` interface is wrapped (iterate the keys of the fake).
- [ ] **Step 2: Run** `npx vitest run tests/runtime/browser-mutex.test.ts tests/browser/guarded.test.ts` → Expected: FAIL.
- [ ] **Step 3: Implement** a FIFO promise chain with a per-waiter timeout; `withBrowserMutex` iterates the interface's method names (listed once as a const array typed `satisfies readonly (keyof Browser)[]` so a new method fails the type check until wrapped).
- [ ] **Step 4: Run** the two files → Expected: PASS.
- [ ] **Step 5: Commit** `feat(runtime): one browser lock for dashboard and AI tool calls`.

### Task 4: Runtime modes, standby and take-over tools

**Files:**
- Create: `src/runtime/runtime.ts`, `src/tools/runtime.ts`
- Modify: `src/mcp/register.ts` (call the runtime guard and touch), `src/index.ts`, `src/deps.ts` (export `buildStandbyDeps`), `src/errors.ts` (add `'MCP_STANDBY'`)
- Test: `tests/runtime/runtime.test.ts`, `tests/tools/runtime-tools.test.ts`

**Interfaces:**
- Consumes: Task 2 `acquireInstanceLock`, `requestTakeOver`; Task 3 `BrowserMutex`, `withBrowserMutex`.
- Produces: `export const runtime: { mode(): 'active' | 'standby'; holder(): LockHolder | null; guard(toolName: string): void; touch(): void; setStandby(holder: LockHolder): void; setActive(lock: InstanceLock): void }` — `guard` is a no-op when active (except it calls `touch`) and throws `AppError('MCP_STANDBY', <message naming pid, started time and last activity>, "Ask the owner, then call take_over.")` for any tool other than `mcp_status` and `take_over` when standby. `registerTool` calls `runtime.guard(name)` before the handler. New tools `mcp_status` (returns mode, holder, dashboard URL) and `take_over` (`requestTakeOver`, then on `taken_over` calls the injected `activate(): Promise<void>` hook, which Task 5 assembles in `src/runtime/activate.ts` (launch session, wrap the browser with the mutex, start the dashboard, `runtime.setActive`); returns a clear message for `refused_busy` / `timed_out`).

- [ ] **Step 1: Write failing tests:** with `runtime.setStandby(holder)`, a handler registered through `registerTool` is not called and the tool result is an error with code `MCP_STANDBY` whose message contains the pid; `mcp_status` and `take_over` do run in standby; with `setActive`, handlers run and `touch` updates `lastActivityAt`; `take_over` with a fake `requestTakeOver` result of `refused_busy` returns that message and stays standby; `timed_out` stays standby; `taken_over` calls the injected `activate` once and flips the mode to active.
- [ ] **Step 2: Run** `npx vitest run tests/runtime/runtime.test.ts tests/tools/runtime-tools.test.ts` → Expected: FAIL.
- [ ] **Step 3: Implement.** In `src/index.ts`: acquire the lock; if `held`, call `buildStandbyDeps()` (store and config only, no browser; `browser` is a stub whose every method throws `MCP_STANDBY`), `runtime.setStandby`, register all tools as usual; if `acquired`, call `activate()` (Task 5). `SIGINT`/`SIGTERM` handler also releases the lock and stops the dashboard.
- [ ] **Step 4: Run** the two files and `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `feat(runtime): standby mode and take_over`.

### Task 5: Embedded dashboard and standalone behaviour

**Files:**
- Create: `src/runtime/activate.ts` (`activate(): Promise<void>` used by `src/index.ts` and `take_over`: `buildDeps`, wrap `deps.browser` with the Task 3 mutex, `createDashboardActions`, start the dashboard with them, `lock.setDashboardUrl`, `runtime.setActive`)
- Modify: `src/dashboard/server.ts` (accept `actions?: DashboardActions`), `src/dashboard/main.ts`, `src/index.ts`, `src/login.ts`, `scripts/smoke.ts`
- Create: `src/dashboard/actions.ts` holding only types: `DashboardActions` and the result types `ReadAndDraftResult`, `DraftCheck`, `ReviewResult`, `SendResult`, exactly as written in Tasks 7, 8 and 9 (later tasks implement them; they do not redefine them)
- Test: `tests/dashboard/embedded.test.ts`, `tests/dashboard/standalone.test.ts`, `tests/runtime/script-guard.test.ts`

**Interfaces:**
- Consumes: Task 2 `readLockHolder`, `assertNoRunningMcp`, `InstanceLock.setDashboardUrl`.
- Produces: `startDashboardServer({ config, token, port?, now?, webDir?, actions?: DashboardActions })`; when `actions` is absent every route under `/api/person/:id/(read-and-draft|draft-check|review)` and `/api/approval/:id/send` answers 503 `{ error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' }`. Standalone `main.ts`: if `readLockHolder` returns a holder with `dashboardUrl`, print that URL and exit 0; otherwise run read-only. `src/login.ts` and `scripts/smoke.ts` call `assertNoRunningMcp(config.dataDir)` first.

- [ ] **Step 1: Write failing tests:** a server started without `actions` returns 503 `DASHBOARD_READONLY` for each action route (with a valid token) and 401 without one; a server started with a stub `actions` routes to it; a function `standaloneDecision(dataDir): { run: boolean; url?: string }` returns `{ run: false, url }` when the lock holder has a dashboard URL and `{ run: true }` when free or stale; `assertNoRunningMcp` is invoked by `login` and `smoke` entry helpers (extract `ensureNoMcp(config)` and test that it throws `MCP_RUNNING`).
- [ ] **Step 2: Run** `npx vitest run tests/dashboard/embedded.test.ts tests/dashboard/standalone.test.ts tests/runtime/script-guard.test.ts` → Expected: FAIL.
- [ ] **Step 3: Implement.** Register the action routes in `server.ts` behind the token check and the origin check (Task 9 shares one `requireSameOrigin(req)` helper written here: reject any request whose `Origin` header is present and differs from the server's own origin, 403). Embedded start: pick the default port; if taken, use the next free port; record the final URL with `lock.setDashboardUrl`.
- [ ] **Step 4: Run** the three files and `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): embed in the MCP, keep standalone read-only`.

### Task 6: Claude drafting

**Files:**
- Create: `src/agent/claude-draft.ts`
- Modify: `src/errors.ts` (add `'DRAFT_UNAVAILABLE'`)
- Test: `tests/agent/claude-draft.test.ts`

**Interfaces:**
- Consumes: Task 1 `forbiddenCharactersIn`, `unresolvedPlaceholders`; `conversationFor` output shape from `get_outreach_context`.
- Produces:
  ```ts
  export type ClaudeRunner = (prompt: string, opts: { timeoutMs: number }) => Promise<string>
  export interface DraftInput { person: { name: string; headline: string; company: string }; campaign: { company: string; roleTitle: string; jobDescription: string } | null; profile: CandidateProfile | null; conversation: { messages: ThreadMessage[]; sentiment: ReplySentiment | null }; limits: { messageMaxChars: number } }
  export interface DraftOutput { draft: string; sentiment: ReplySentiment }
  export function buildDraftPrompt(input: DraftInput): string
  export function parseDraftOutput(raw: string): DraftOutput
  export async function draftReply(input: DraftInput, run?: ClaudeRunner, opts?: { timeoutMs?: number }): Promise<DraftOutput>
  export const runClaudeCli: ClaudeRunner
  ```

- [ ] **Step 1: Write failing tests:** `buildDraftPrompt` contains every thread message in order with who said it, the person's name, the job title, the character limit, and the instruction "never use [ ] < > { } characters"; `parseDraftOutput('{"draft":"Hi Dana","sentiment":"positive"}')` returns both; it throws `DRAFT_UNAVAILABLE` for non-JSON, an empty draft, a bad sentiment, and JSON wrapped in prose (extract the first JSON object only if exactly one parses); `draftReply` with a runner returning a draft containing `[x]` retries once with a corrective prompt and, if still bad, throws `DRAFT_UNAVAILABLE` (the runner was called exactly twice); a draft over `messageMaxChars` is treated like a bad draft; a runner that rejects or exceeds `timeoutMs` (use a never-resolving runner and `timeoutMs: 50`) throws `DRAFT_UNAVAILABLE` "Claude did not answer in time"; a good draft returns without a second call.
- [ ] **Step 2: Run** `npx vitest run tests/agent/claude-draft.test.ts` → Expected: FAIL.
- [ ] **Step 3: Implement.** `runClaudeCli` spawns `claude -p` non-interactively with tools disabled, no session persistence and JSON output, passing the prompt on stdin; the exact flags are the builder's call after running `claude --help`, but the call must not be able to start any MCP server or use any tool (assert in a test that the argument list contains the tools-off flag). Default timeout 90000ms.
- [ ] **Step 4: Run** the test file → Expected: PASS.
- [ ] **Step 5: Commit** `feat(agent): draft replies with a tool-less headless Claude`.

### Task 7: Dashboard actions: read thread and draft

**Files:**
- Create: `src/dashboard/actions-impl.ts` (types come from `src/dashboard/actions.ts`, created in Task 5)
- Modify: `src/dashboard/server.ts` (route `POST /api/person/:id/read-and-draft`)
- Test: `tests/dashboard/actions-read-and-draft.test.ts`

**Interfaces:**
- Consumes: Task 3 `BrowserMutex`; Task 6 `draftReply`, `ClaudeRunner`; existing `checkReplies`, `getOutreachContext`, `prepareMessage`.
- Produces:
  ```ts
  export interface ReadAndDraftResult { messages: ThreadMessage[]; sentiment: ReplySentiment; draft: string; approvalId: string; textHash: string; expiresAt: string }
  export interface DashboardActions {
    readAndDraft(personId: string): Promise<ReadAndDraftResult>
    checkDraft(personId: string, text: string): DraftCheck
    review(personId: string, text: string): Promise<ReviewResult>
    send(input: { approvalId: string; personId: string; textHash: string }): Promise<SendResult>
  }
  export function createDashboardActions(deps: Deps, opts: { runClaude?: ClaudeRunner; mutex: BrowserMutex }): DashboardActions
  export const textHash: (text: string) => string   // sha256 hex of the NFC-normalized text
  ```
  `readAndDraft` runs `checkReplies({ personId })` (which saves the thread), then `draftReply`, then `store.setThreadSentiment`, then `prepareMessage` with the draft; the browser step holds the mutex, the Claude step does not.

- [ ] **Step 1: Write failing tests** with a fake `Deps` (reuse the setup in `tests/tools/loop.test.ts`) and a fake runner: success returns the thread, a neutral rating saved on the person, a draft and an approval id; only the chosen person's `readThread` was called; the thread is saved before Claude is called (assert order); an empty thread (`messages: []`) returns `DRAFT_UNAVAILABLE` "the thread came back empty" and creates no approval; a Claude failure leaves the saved thread in place and creates no approval; a draft that fails `prepareMessage` validation surfaces that error and no approval; two simultaneous calls for the same person run once and the second is rejected with `IN_FLIGHT` (add `'IN_FLIGHT'` to `ErrorCode` in `src/errors.ts`); a person who is not connected is rejected before anything opens.
- [ ] **Step 2: Run** `npx vitest run tests/dashboard/actions-read-and-draft.test.ts` → Expected: FAIL.
- [ ] **Step 3: Implement** with a per-person in-flight set; the route maps `AppError` to `{ error, code, remedy }` with status 400/409/503.
- [ ] **Step 4: Run** the file → Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): read thread and draft in one action`.

### Task 8: Live checks and review

**Files:**
- Modify: `src/dashboard/actions-impl.ts`, `src/dashboard/actions.ts`, `src/dashboard/server.ts` (routes `POST /api/person/:id/draft-check`, `POST /api/person/:id/review`)
- Test: `tests/dashboard/actions-review.test.ts`

**Interfaces:**
- Produces:
  ```ts
  export interface DraftCheck { ok: boolean; problems: { code: 'EMPTY' | 'FORBIDDEN_CHARACTERS' | 'UNRESOLVED_PLACEHOLDER' | 'TOO_LONG' | 'DUPLICATE' | 'QUIET_HOURS' | 'RATE_LIMITED'; message: string }[]; charCount: number; limit: number }
  export interface ReviewResult { approvalId: string; text: string; textHash: string; recipient: { personId: string; name: string; profileUrl: string; mediaKey: string | null }; checks: string[]; expiresAt: string }
  ```
  `checkDraft` is pure and creates nothing: it runs the same validators `prepareMessage` uses, collecting every problem instead of stopping at the first. `review` cancels any earlier still-pending dashboard approval for that person, calls `prepareMessage` with the exact text, and returns the recipient block from the stored person record.

- [ ] **Step 1: Write failing tests:** `checkDraft` for `'Hi [name]'` returns `ok: false` with both `FORBIDDEN_CHARACTERS` and `UNRESOLVED_PLACEHOLDER`; for an over-limit text returns `TOO_LONG` with `charCount`/`limit`; for a duplicate of a prior sent message returns `DUPLICATE`; for clean text returns `ok: true`, no problems; it creates no approval (store unchanged). `review` with clean text returns an approval whose stored text equals the input byte for byte and `textHash` equals `textHash(text)`; calling `review` twice for one person cancels the first approval (`canceledAt` set); `review` with brackets throws `FORBIDDEN_CHARACTERS` and creates no approval; the recipient block carries the person's name, profile URL and media key.
- [ ] **Step 2: Run** `npx vitest run tests/dashboard/actions-review.test.ts` → Expected: FAIL.
- [ ] **Step 3: Implement** `checkDraft` by extracting the individual validators out of `assertMessageValid` into a function returning a problem list that `assertMessageValid` then throws from (no behavior change for existing callers; existing validation tests must still pass).
- [ ] **Step 4: Run** the file and `npx vitest run tests/domain` → Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): live draft checks and the review step`.

### Task 9: Confirm and send

**Files:**
- Modify: `src/dashboard/actions-impl.ts`, `src/dashboard/server.ts` (route `POST /api/approval/:id/send`), `src/errors.ts` (add `'RECIPIENT_MISMATCH'`, `'REVIEW_STALE'`)
- Test: `tests/dashboard/actions-send.test.ts`

**Interfaces:**
- Produces: `type SendResult = { status: 'sent' | 'ambiguous'; interactionAt: string }` returned by `actions.send`, which: loads the approval; throws `REVIEW_STALE` unless `textHash(approval.payload.text) === input.textHash`; throws `RECIPIENT_MISMATCH` unless `approval.payload.personId === input.personId`; refuses a second concurrent send for the same approval with `IN_FLIGHT`; then calls the existing `sendMessage(deps, { approvalId })` inside `mutex.run('sendMessage', …)` and sets the instance lock busy for the duration (`lock.setBusy(true/false)` via an injected hook).

- [ ] **Step 1: Write failing tests:** a correct send calls the fake browser's `sendMessage` once with the approved text and slug and returns `sent`; a wrong `textHash` rejects `REVIEW_STALE` and the fake browser was never called; a wrong `personId` rejects `RECIPIENT_MISMATCH` and was never called; two concurrent sends of one approval → exactly one browser call, the other rejects `IN_FLIGHT` or `APPROVAL_USED`; sending after `review` was repeated (first approval canceled) rejects `APPROVAL_CANCELED`; an approval whose text was changed in the store after review (test by writing a different text into the approval) rejects `REVIEW_STALE`; text containing `{` that somehow reached an approval is still rejected by `sendMessage` (`FORBIDDEN_CHARACTERS`); an ambiguous browser outcome returns the existing `AMBIGUOUS_WRITE` error with its "do not retry" remedy and the busy hook was released; the route requires the token and returns 403 for a foreign `Origin`.
- [ ] **Step 2: Run** `npx vitest run tests/dashboard/actions-send.test.ts` → Expected: FAIL.
- [ ] **Step 3: Implement** as specified; reuse `requireSameOrigin` from Task 5.
- [ ] **Step 4: Run** the file and `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `feat(dashboard): confirm-and-send with hash, recipient and single-send guards`.

### Task 10: Dashboard UI: draft, edit, review, send

**Files:**
- Create: `src/web/lib/compose.ts`, `src/web/components/ReviewDialog.tsx`, `src/web/components/DraftEditor.tsx`
- Modify: `src/web/views/Outreach.tsx` (replace the disabled "Approve & send" placeholder and the "Open person" area), `src/web/lib/api.ts` only if a helper is needed
- Test: `tests/web/compose.test.ts`, `tests/web/review-dialog.test.tsx`, `tests/web/draft-editor.test.tsx`, update `tests/web/outreach.test.tsx`

**Interfaces:**
- Consumes: Task 7–9 routes and result types (import the types from `src/dashboard/actions.ts` via the shared contract file `src/shared/api-contract.ts`; move the result types there).
- Produces: `canReview(check: DraftCheck, busy: boolean): { enabled: boolean; reason: string | null }`; `<DraftEditor draft onChange check onWriteOwn />` showing the textarea, `n / limit characters`, a green line per passed check and a red line per problem naming the character (for example `Remove [ ] from the message`); `<ReviewDialog review onConfirm onCancel sending error />` showing the exact text, recipient name, photo (`Media`) and profile link, the passed checks, and a button labelled exactly `Yes, send to <name>`; in Outreach, a `Read thread and draft` button when a reply is waiting and no draft exists, a `Review and send` button when `canReview`, and a message `Start the MCP to use this` when the routes answer `DASHBOARD_READONLY`.

- [ ] **Step 1: Write failing tests:** `canReview` is disabled with reason "Remove [ ] from the message" for brackets, "Message is empty" for blank, "Browser is busy" when `busy`, enabled for a clean check; `DraftEditor` markup shows `146 / 1900`, a red line naming `{` when present, and no red line for clean text; `ReviewDialog` markup contains the exact text, the name, the profile URL and a button whose text is `Yes, send to Mohamed Said`, and shows an `ambiguous` error with the "do not retry" text; the Outreach pane markup for a waiting reply shows `Read thread and draft` and does not show a send button; with a saved thread and a draft it shows the editor and `Review and send`; in read-only mode it shows `Start the MCP to use this`.
- [ ] **Step 2: Run** `npx vitest run tests/web/compose.test.ts tests/web/review-dialog.test.tsx tests/web/draft-editor.test.tsx tests/web/outreach.test.tsx` → Expected: FAIL.
- [ ] **Step 3: Implement.** The editor debounces `draft-check` calls (300ms); "Write my own" clears the textarea and focuses it; every edit invalidates an open review. Reuse existing tokens and components; sentence case copy.
- [ ] **Step 4: Run** the four files and `npm run typecheck` → Expected: PASS.
- [ ] **Step 5: Commit** `feat(web): read-and-draft, edit, review and send from Outreach`.

### Task 11: Take-over banner on the older dashboard

**Files:**
- Modify: `src/runtime/instance-lock.ts` (add `takeover-request.json` read/write/clear helpers), `src/tools/runtime.ts` (`take_over` writes the request before signaling), `src/dashboard/server.ts` (`GET /api/runtime`, `POST /api/runtime/handover`, `POST /api/runtime/keep`), `src/web/components/Shell.tsx` (banner)
- Test: `tests/runtime/takeover-request.test.ts`, `tests/dashboard/runtime-routes.test.ts`, `tests/web/takeover-banner.test.tsx`

**Interfaces:**
- Produces: `writeTakeOverRequest(dataDir, { requesterPid }): void`, `readTakeOverRequest(dataDir): { requestedAt: string; requesterPid: number } | null`, `clearTakeOverRequest(dataDir): void`; `GET /api/runtime` → `{ takeOverRequest: { requestedAt: string } | null }`; `handover` runs the same graceful shutdown as SIGTERM; `keep` clears the request.

- [ ] **Step 1: Write failing tests:** the helpers round-trip and ignore a request from a dead pid; `GET /api/runtime` returns the request when one exists; `handover` calls the injected shutdown once; `keep` clears the file and the route then returns `null`; the banner markup shows "A newer MCP session wants to take over" with `Hand over` and `Keep this one` when a request exists and nothing otherwise.
- [ ] **Step 2: Run** the three files → Expected: FAIL.
- [ ] **Step 3: Implement**; the banner polls `/api/runtime` every 5 seconds.
- [ ] **Step 4: Run** the three files and `npm test` → Expected: PASS.
- [ ] **Step 5: Commit** `feat(runtime): take-over banner on the running dashboard`.

### Task 12: End-to-end check, docs and release

**Files:**
- Create: `tests/dashboard/e2e-send-flow.test.ts`
- Modify: `README.md` (new "Dashboard actions" and "One MCP at a time" sections), `docs/superpowers/specs/2026-10-27-dashboard-agent-link-design.md` (status line)

- [ ] **Step 1: Write the end-to-end test** using `startDashboardServer` with `createDashboardActions` over fake `Deps` (fake browser recording calls, fake Claude runner): POST `read-and-draft` → `draft-check` with an edited text → `review` → `send` with the returned hash and person id; assert the fake browser received exactly one `sendMessage` with the reviewed text; then repeat with `[x]` in the edited text and assert every route up to `review` refuses and the browser was never called; and a send with a stale hash is refused. No live LinkedIn access.
- [ ] **Step 2: Run** `npx vitest run tests/dashboard/e2e-send-flow.test.ts` → Expected: PASS once Tasks 1–11 are in.
- [ ] **Step 3: Run the full gate:** `npm test`, `npm run typecheck`, `npm run build` → Expected: all pass (the earlier pre-existing failure was fixed).
- [ ] **Step 4: Manual live check, read-only, with the owner's test account only:** restart the MCP; confirm `mcp_status` is active and the dashboard URL is in the lock file; start a second MCP and confirm standby and the banner; click "Read thread and draft" for the test account and confirm the thread and draft appear; type `[x]` and confirm the review button stays disabled. Do not click send against a real person.
- [ ] **Step 5: Write the README sections and commit** `docs: dashboard actions and the one-MCP rule`; push and update the PR description.

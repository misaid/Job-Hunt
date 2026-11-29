# Extension bridge hardening implementation plan

Date: 2026-11-27
Spec: `docs/superpowers/specs/2026-11-27-extension-bridge-hardening-design.md`
Base: `e792eb5` (`feat/extension-bridge` after the hardening spec)

> Later cutover: the default-browser convention below applied to the hardening phase only. `PRODUCT.md` supersedes it: `jobhunt serve` now defaults to the extension bridge, with headless as an explicit deprecated fallback.

## Conventions

- Work sequentially. Each task is red → green → typecheck → targeted tests → commit.
- Write tests before implementation in every task. Do not edit production code until the new test fails for the intended reason.
- Keep the `Browser` interface, tool layer, approvals, caps, quiet hours, pacing, and `BrowserMutex` unchanged.
- Keep headless Chromium as the default. Do not push or open a PR.
- Use the real Chrome native-messaging constraints: exact `allowed_origins`, no wildcard, 1 MiB host→extension message cap, caller origin as argv[1].
- Track rulings and completion in `.superpowers/sdd/2026-11-27-extension-bridge/progress.md`.

## Task 1 — manifest, bootstrap, and native-host security

**Goal:** The extension can be loaded as a real MV3 ES-module worker, and the native host manifest is Chrome-valid and secret-free.

### Tests first

Create `tests/extension/manifest.test.ts`:

1. Assert `extension/manifest.json` has `manifest_version: 3`, background `service_worker: background.js`, `type: module`, and permissions containing `debugger`, `cookies`, `tabs`, `tabGroups`, `nativeMessaging`, and `storage`.
2. Assert `host_permissions` contains exactly `https://www.linkedin.com/*`.

Modify `tests/cli/native-host.test.ts`:

3. Replace the wildcard-origin assertion with `allowed_origins: ['chrome-extension://abcdefghijklmnopabcdefghijklmnop/']` when bootstrap is called with `--extension-id abcdefghijklmnopabcdefghijklmnop`.
4. Assert the manifest `arguments` contain only a token-file path, never the token.
5. Assert the token file exists, contains the token, and has mode `0600`.
6. Assert a malformed or missing `--extension-id` fails before dependency installation and before writing a manifest.
7. Assert a malformed `JOBHUNT_BRIDGE_TOKEN` fails before dependency installation.
8. Assert bootstrap prints both `extension/` and the manifest path.
9. Spawn the native host with `process.execPath [script, 'chrome-extension://...', tokenFilePath]`; assert it uses the file token in `Sec-WebSocket-Protocol`.
10. Add a case where the mock WebSocket sends a JSON response larger than 1 MiB; assert the child writes multiple complete framed chunks whose combined decoded payload equals the original message.

Run:

```bash
npm test -- tests/extension/manifest.test.ts tests/cli/native-host.test.ts
```

Confirm the failures are the missing manifest fields, wildcard origin, argv token, and missing chunking.

### Implementation

- `extension/manifest.json`: add background `type: module`, `nativeMessaging`, and `storage`.
- `src/cli/bootstrap.ts`:
  - Parse `--extension-id <id>` and `--extension-id=<id>`.
  - Validate `/^[a-p]{32}$/` and the 48-hex token before running `STEPS`.
  - Write the token to `com.jobhunt.bridge.token` next to the manifest using a temp file plus rename and mode `0600`.
  - Write the manifest with the exact origin and token-file path in `arguments`, mode `0600`.
  - Print the extension directory and manifest path.
- `bin/jobhunt-bridge.mjs`:
  - Treat `process.argv[2]` as the caller origin and `process.argv[3]` as the token file path.
  - Read and validate the token from the file.
  - Keep `JOBHUNT_MCP_WS_URL`.
  - Add `ws.ping()` on an interval and capped exponential reconnect backoff.
  - Bound the offline queue with a stderr warning.
  - Chunk outgoing framed messages above a safe threshold into `{ __jobhuntChunk: { id, seq, total, data } }` frames using base64 data; each physical frame stays below 1 MiB.

### Verify

```bash
npm test -- tests/extension/manifest.test.ts tests/cli/native-host.test.ts
npm run typecheck
git add extension/manifest.json src/cli/bootstrap.ts bin/jobhunt-bridge.mjs tests/extension/manifest.test.ts tests/cli/native-host.test.ts
git commit -m "fix: secure extension install and native framing"
```

## Task 2 — transport, route shutdown, and worker lifecycle

**Goal:** CDP events are observable, disconnects fail in-flight calls, shutdown cannot deadlock, and the worker survives restarts without duplicate tabs.

### Tests first

Modify `tests/browser/extension-transport.test.ts`:

1. A channel emitting `{ method: 'Page.frameNavigated', params: ... }` invokes an `onEvent` subscriber and does not resolve request promises.
2. Calling the channel's disconnect handler rejects every pending request with a clear error and leaves `pendingCount() === 0`.

Modify `tests/http/extension-route.test.ts`:

3. A second authenticated connection closes the first and invokes disconnect handlers.
4. An upgrade to `/other` is destroyed instead of left hanging.

Add `tests/http/server-shutdown.test.ts` or extend the route test:

5. Start the real HTTP server, connect an authenticated `/extension` socket, call `close()`, and assert it resolves within a short timeout.

Rewrite `tests/extension/background.test.ts` around a richer fake Chrome:

6. Persist and restore the tab ID through a fake `chrome.storage.session`; a fresh module import without an `onStartup` event must reuse the stored tab instead of creating a second one.
7. Concurrent native messages during initialization create exactly one tab and both receive responses on their own captured ports.
8. `chrome.debugger.onMessage` events are forwarded to the native port as `{ method, params }`.
9. Large chunked envelopes are reassembled and posted as one CDP response; malformed/partial chunks are ignored.
10. A `canceled_by_user` detach closes the old tab and opens a new one; another detach reason reattaches.
11. Invalid envelopes (`id` not string, `method` not string) get an error response and never reach `sendCommand`.

Run:

```bash
npm test -- tests/browser/extension-transport.test.ts tests/http/extension-route.test.ts tests/extension/background.test.ts
```

Confirm the new tests fail.

### Implementation

- `src/browser/extension/transport.ts`:
  - Extend `CdpChannel` with optional `onEvent(cb)` and `onDisconnect(cb)`.
  - Dispatch messages with `method` and no `id` to event subscribers.
  - Reject and clear pending calls on channel disconnect; make `close()` idempotent and reject `send()` after close.
  - Catch synchronous `channel.send()` failures and reject the pending entry.
- `src/http/extension-route.ts`:
  - Implement `onEvent`/`onDisconnect`; notify on socket replacement and socket close.
  - Destroy unmatched upgrade requests.
  - Keep token and loopback checks unchanged.
- `src/http/server.ts`: call `extensionBridge.close()` before `server.close()` in the returned `close()`.
- `extension/background.js`:
  - Persist `jobhunt.ownedTabId` in `chrome.storage.session`.
  - Serialize `ensureTab()` with one in-flight promise.
  - Use the created tab's `windowId` in `groupId()`.
  - Capture the source port in every native message listener.
  - Forward `chrome.debugger.onMessage` events.
  - Reassemble `__jobhuntChunk` envelopes before replying.
  - Handle detach reasons and reconnect the native port with backoff.
  - Remove the module-level export only if the manifest test requires it; with `"type": "module"` the export may stay.

### Verify

```bash
npm test -- tests/browser/extension-transport.test.ts tests/http/extension-route.test.ts tests/extension/background.test.ts
npm run typecheck
git add src/browser/extension/transport.ts src/http/extension-route.ts src/http/server.ts extension/background.js tests/browser/extension-transport.test.ts tests/http/extension-route.test.ts
git commit -m "fix: harden extension transport lifecycle"
```

## Task 3 — shadow-aware shim and navigation installation

**Goal:** Selectors work in LinkedIn's shadow DOM and the shim exists in the document being inspected.

### Tests first

Modify `tests/browser/extension-query-shim.test.ts`:

1. Build a real `div#interop-outlet` with `attachShadow({ mode: 'open' })` containing a conversation bubble, header, editor, and sent body.
2. Assert `resolve`, `count`, and `point` find nodes inside the shadow root.
3. Assert `{ within, selector }` and `{ regex, flags }` scope correctly.
4. Assert `html()` contains the shadow-root content so thread/inbox parsers can read it.
5. Assert `rect()` returns the mocked bounding box and `scrollIntoView()` is callable.
6. Assert `:has-text("Send")` is applied per selector in `button:has-text("Send"), a[aria-label="Send"]`.

Create `tests/browser/extension-page.test.ts`:

7. Use a scripted `CdpChannel` that emits `Page.frameNavigated` and `Page.loadEventFired` after `Page.navigate`.
8. Assert `goto()` waits for the navigation event, calls `Runtime.evaluate` to install the shim only after the new frame commit, and enables `Page`/`Runtime`.
9. Assert `fill()` sends Ctrl+A key events before `Input.insertText` and rejects when post-insert editor text does not match.
10. Assert `screenshot({ clip })` passes the clip to `Page.captureScreenshot`.
11. Fix the cookie path filter to compare the URL pathname.

Run:

```bash
npm test -- tests/browser/extension-query-shim.test.ts tests/browser/extension-page.test.ts
```

Confirm the failures are shadow-root visibility, missing selector forms, missing event wait, and append-only typing.

### Implementation

- `src/browser/extension/query-shim.ts`:
  - Add a recursive root walker over `document` and open shadow roots.
  - Flatten shadow content in `html()`.
  - Support the serializable selector-spec forms and scoped matching.
  - Expose `rect`, `scrollIntoView`, and richer `resolve` output (`src`, `value`, `text`, `html`).
  - Include deep text for shadow hosts and keep `:has-text()` per comma selector.
- `src/browser/extension/page.ts`:
  - Add `onEvent` usage to `goto()`; enable `Page`/`Runtime`; wait for `Page.frameNavigated` and `Page.loadEventFired`; install/recheck shim after commit.
  - Add `fill()`, `rect()`, `scrollIntoView()`, and screenshot `clip`.
  - Compare cookie path against `new URL(url).pathname`.
  - Use `withArtifacts`-compatible error messages where appropriate.

### Verify

```bash
npm test -- tests/browser/extension-query-shim.test.ts tests/browser/extension-page.test.ts
npm run typecheck
git add src/browser/extension/query-shim.ts src/browser/extension/page.ts tests/browser/extension-query-shim.test.ts
git commit -m "fix: make CDP shim shadow aware"
```

## Task 4 — browser write and artifact parity

**Goal:** Sends are bound to one verified conversation and failures carry the same artifacts and error codes.

### Tests first

Modify `tests/browser/extension-browser-writes.test.ts`:

1. A profile-page header containing the recipient must not satisfy the conversation check; require a verified visible bubble.
2. A stale bubble for another recipient blocks the send with `WRONG_RECIPIENT`.
3. `sendMessage()` clears the editor (Ctrl+A) before inserting the approved text and verifies the editor text.
4. Send controls and delivered bodies are resolved inside the verified bubble, not page-wide.
5. `closeOverlay()` closes each bubble via its close control, preserves drafts by recipient, and reports `complete: false` when a read fails.
6. `sendInvite()` uses `SELECTORS.connectControl`, the More/dropdown fallback, note textarea, `sendButton`, and `pendingBadge` statuses.

Modify `tests/browser/extension-browser-reads.test.ts`:

7. `isReady()` uses a fresh 5-second session cache and returns `ready: false` for stale info.

Add `tests/browser/extension-browser-media.test.ts`:

8. `captureCompanyMedia()` uses a scoped image from `main` and `MediaSink`.
9. `getProfile()` captures a scoped person image from `main`.
10. `searchPeople()` captures scoped person images from result cards.
11. A raw CDP failure in `navigate()` is wrapped as `SELECTOR_FAILED` with an artifact path.

Run:

```bash
npm test -- tests/browser/extension-browser-writes.test.ts tests/browser/extension-browser-reads.test.ts tests/browser/extension-browser-media.test.ts
```

Confirm the new tests fail.

### Implementation

- `src/browser/extension/browser.ts`:
  - Add selector-spec serialization for string/regex/object forms using the existing `SELECTORS`.
  - Replace page-wide `readConversationRecipients()` with bubble-scoped reads of header lines and compose pills; filter header noise exactly as the adapter does.
  - Implement a `findConversation(recipientName)` loop with exact normalized name checks.
  - Use `CdpPage.fill()` for editors, recheck the recipient before and after typing, and bound Send/delivery reads to the same bubble.
  - Implement `closeOverlay()` with per-bubble close controls and draft preservation; use `complete: false` on inspection failure.
  - Implement the invite fallback and real status selectors.
  - Use `withArtifacts` for navigate/parse/write failures.
  - Use scoped media capture for company and person reads through `MediaSink`.
  - Change `isReady()` to use the injected clock with a 5-second max age.

### Verify

```bash
npm test -- tests/browser/extension-browser-writes.test.ts tests/browser/extension-browser-reads.test.ts tests/browser/extension-browser-media.test.ts
npm run typecheck
git add src/browser/extension/browser.ts tests/browser/extension-browser-writes.test.ts tests/browser/extension-browser-reads.test.ts
git commit -m "fix: make extension browser writes match safety gates"
```

## Task 5 — parity matrix, docs, and final verification

**Goal:** All 17 methods are covered with behavior-sensitive cases; docs match the real bootstrap flow and experimental status.

### Tests first

Modify `tests/browser/extension-parity.test.ts`:

1. Keep the 17-method `BROWSER_METHODS` assertion.
2. Add a jsdom-backed case using the real `QUERY_SHIM_SOURCE` and a shadow-root conversation; assert `readThread` parses messages only through the shim path.
3. Add a case proving a profile-page header alone cannot pass the recipient guard.
4. Add a case proving a failed write wraps raw CDP errors as `SELECTOR_FAILED` with an artifact path.
5. Keep fixture-backed cases for every method.

Update docs:

- `docs/wiki/Development.md`: load unpacked first, copy ID, run `jobhunt bootstrap --extension-id <id>`, then set `JOBHUNT_BROWSER=extension` on `jobhunt serve`; call the path experimental/opt-in.
- `docs/wiki/Safety-Model.md`: state that the exact origin, file-stored token, and shadow/scoped write checks preserve approvals and recipient safety.
- `docs/wiki/Outreach-Tools.md`: headless remains default; extension mode is opt-in until live parity is proven.

Run:

```bash
npm test -- tests/browser/extension-parity.test.ts
```

Confirm the new behavior-sensitive cases fail before the R3/R4 changes are wired into the matrix. If R3/R4 already made them pass, record that in the ledger and keep the assertions.

### Implementation

- Adjust the parity harness to reuse the real shim in jsdom for the shadow-root recipient/thread case.
- Add the documentation changes above.
- Run final verification:

```bash
npm run typecheck
npm test
```

Expect no failures. Note and investigate any flake rather than assuming it is unrelated.

### Commit and review

```bash
git add tests/browser/extension-parity.test.ts docs/wiki/Development.md docs/wiki/Safety-Model.md docs/wiki/Outreach-Tools.md
git commit -m "test: prove hardened extension browser parity"
```

Then dispatch a fresh read-only code reviewer over `origin/main..HEAD`. Fix all Critical and Important findings test-first, commit each fix, rerun typecheck and full tests, and repeat review until green. Do not push or open a PR.

## Completion criteria

- `npm run typecheck` passes.
- `npm test` passes with zero failures.
- The extension manifest is loadable as an ES module with `nativeMessaging` and `storage`.
- Bootstrap writes an exact extension origin and no secret in argv/manifest.
- Service-worker restart and debugger detach behavior are tested.
- Shim works in a real shadow root and is installed after navigation commits.
- All 17 `Browser` methods remain available through the extension with unchanged safety gates.
- Fresh code review reports no Critical or Important findings.
- Working tree is clean and nothing is pushed.

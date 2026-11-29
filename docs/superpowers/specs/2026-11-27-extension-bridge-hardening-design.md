# Extension bridge hardening design

Date: 2026-11-27
Status: approved design; implementation plan pending

> Later cutover: this hardening work intentionally kept headless Chromium as the default. The product decision recorded in `PRODUCT.md` supersedes that phase constraint: `jobhunt serve` now defaults to the extension bridge, and headless is an explicit deprecated fallback.

## Purpose

Harden the Chrome MV3 extension bridge so it can actually load, connect, survive navigation and service-worker restarts, and preserve the safety and artifact behavior of the headless `Browser`. This is a remediation of the final review findings on `feat/extension-bridge`; it does not change the product goal, the `Browser` interface, or the default browser.

## Scope

- Keep headless Chromium as the default. `JOBHUNT_BROWSER=extension` remains the exact lowercase opt-in.
- Preserve approvals, caps, quiet hours, pacing, recipient validation, artifact diagnostics, and `BrowserMutex`.
- Keep the outbound-only transport: extension → native host → authenticated local WebSocket on the existing MCP HTTP server.
- Keep the file layout: `extension/`, `bin/jobhunt-bridge.mjs`, `src/browser/extension/`.
- Do not flip the default, push, or open a PR in this work.

## Decisions

1. **Bootstrap requires an explicit extension ID.** After loading `extension/` unpacked once, the user copies its 32-character `a`–`p` ID from `chrome://extensions` and runs `jobhunt bootstrap --extension-id <id>`. The ID is validated and written as the sole `allowed_origins` entry. No origin wildcards and no path-derived ID.
2. **The token is a file, not an argument.** Bootstrap writes the registered MCP client token to a `0600` file beside the native-host manifest and fails fast when `JOBHUNT_BRIDGE_TOKEN` is missing or malformed. The native host reads that file and sends the token as the `bearer` WebSocket subprotocol.
3. **The worker is an ES module.** `extension/manifest.json` sets `"type": "module"` on the background worker and adds `nativeMessaging` and `storage` permissions.
4. **Large host→extension envelopes are chunked.** JSON messages over a safe byte threshold are split into framed parts with an envelope ID, sequence, total, and base64 data. The worker reassembles before dispatching a CDP response. Bytes sent from the extension to the host stay within Chrome's 64 MiB host-bound limit.
5. **Navigation is event-aware.** `CdpPage` enables `Page`/`Runtime`, listens for main-frame navigation and load events, and installs the query shim in the new document. It never relies on `Page.navigate` alone to mean the new context is ready.
6. **The shim is shadow-aware and scoped.** It walks open shadow roots, serializes them into `html()`, supports selector objects for roles/regexes/scopes, and exposes rectangles for clipped screenshots.
7. **Writes are pinned to one verified bubble.** Recipient, editor, Send, and delivered-body reads use the same conversation bubble after an exact normalized name check. Editors are cleared before typing and their content is verified.
8. **Parity failures remain diagnostic.** Non-`AppError` failures are wrapped through `withArtifacts`, preserving the `SELECTOR_FAILED` code, artifact paths, and remedy text used by the headless adapter.

## Architecture

### Bootstrap and native host

`jobhunt bootstrap` parses `--extension-id <id>` (also accepted as `--extension-id=<id>`), validates `/^[a-p]{32}$/`, validates the token against the same 48-hex pattern as `clients.json`, and refuses to start dependency installation when either is invalid. It writes the native-host manifest with:

- `name: com.jobhunt.bridge`
- an absolute `path` to `bin/jobhunt-bridge.mjs`
- `type: stdio`
- `allowed_origins: ["chrome-extension://<id>/"]`
- `arguments: [<token file path>]`

Chrome passes the caller origin as the first process argument, so the native host reads the token-file path from the second argument. It writes debug output only to stderr, pings the WebSocket on an interval, reconnects with exponential backoff capped at five seconds, bounds the offline queue, and splits outgoing framed messages into chunks below Chrome's 1 MiB host→extension limit.

### Extension worker

The ES-module worker persists the owned tab ID in `chrome.storage.session` under `jobhunt.ownedTabId`. A single serialized initialization promise prevents concurrent native messages from opening duplicate tabs. `ensureTab()` reattaches to an existing tab or opens a new one in the existing `jobhunt` group, using the created tab's `windowId` when locating groups.

Each native message handler captures its source port, validates `id` and `method`, and wraps `ensureTab()` plus `chrome.debugger.sendCommand()` in one `try/catch` so every accepted envelope gets a correlated response. `chrome.debugger.onMessage` forwards CDP events (messages with `method` and no `id`) to the native host. On debugger detach caused by the user/DevTools, the worker closes and reopens the owned tab; other detachures reattach. The native port reconnects with backoff.

### MCP route and transport

`CdpChannel` gains optional `onEvent` and `onDisconnect` hooks. `CdpTransport` keeps its ID correlation and timeout cleanup, dispatches event messages to subscribers, and rejects pending calls when the bridge socket disconnects or is replaced. `/extension` still authenticates with `identifyClient`, still rejects non-loopback peers, and now destroys unhandled upgrade requests. HTTP shutdown closes the extension bridge before `server.close()` so upgraded sockets cannot deadlock shutdown.

### Query shim and CdpPage

The shim accepts a serializable selector spec:

- `string` CSS selector, including the existing `:has-text("…")` extension, applied to each comma-separated selector independently
- `{ selector, hasText }`, `{ role, name }`, `{ role, nameRegex }`, `{ regex, flags }`, and `{ within, index }` objects
- `visibleOnly: false` to include hidden nodes

`resolve`, `count`, `point`, `scrollTop`, `scrollIntoView`, and `rect` search the document and all open shadow roots. `resolve` exposes `text`, `value`, `src`, and `html`. `html()` returns a flattened serialization that embeds open shadow-root content so the existing regex-based parsers continue to work. The scroll helpers only normalize layout before coordinates are read; they are not activation primitives. Clicks, key events and text insertion remain CDP trusted input, and the shim exposes no `click`, `focus`, selection or `userGesture` entry point.

`CdpPage.goto()` subscribes to `Page.frameNavigated` and `Page.loadEventFired`, navigates, installs the shim after the main-frame commit, and verifies/reinstalls after load. `CdpPage.fill()` clicks the verified editor, sends a Ctrl+A key event, inserts the approved text, and verifies the editor's visible text. `screenshot()` accepts a clip rectangle.

### Browser behavior

`CdpExtensionBrowser` uses the existing parsers and `deliveredCount`. It wraps page methods in `withArtifacts`, uses a 5-second cache for `isReady`, and captures scoped media via `mediaImagesSelector`/`personCardSelector` plus `pickMediaImageIndex`, writing through `MediaSink`.

For messaging, it waits up to the existing timeout for a visible conversation bubble whose header lines or compose-recipient pills exactly match the requested recipient after normalization. If none matches, it returns `WRONG_RECIPIENT` without typing. Similar checks run after typing and before Send confirmations. `closeOverlay()` closes each visible bubble with its own close control, preserves drafts in bubbles with editor text, rechecks after each round, and reports `complete: false` when a frame could not be inspected.

Invite handling uses `SELECTORS.connectControl`, the exact-name More/dropdown selectors, note textarea, `sendButton`, and `pendingBadge`, with the same `AppError` statuses as the headless adapter.

## Testing

Tests are written before implementation. Required coverage:

- Manifest/module/permissions and worker load shape.
- Bootstrap exact origin, token file permissions, token validation, fail-fast order, and printed extension path.
- Native host: caller-origin argument, token-file read, framed forwarding, ping, backoff, queue bound, and chunking of a message larger than 1 MiB.
- Worker: persisted tab ID, serialized initialization, correct port replies, event forwarding, large-message reassembly, and detach reopen/reattach behavior.
- Transport: event dispatch, disconnect rejection, existing correlation/timeout behavior.
- Route/server: non-extension upgrade destruction, socket replacement behavior, and shutdown completing while a socket is connected.
- Shim: real jsdom shadow roots, scoped/role/regex selectors, `:has-text()` per comma selector, flattened `html()`, rects, and scroll helpers.
- Page: shim installed after a simulated navigation and load, not in the outgoing document.
- Browser: exact recipient scoping, editor clearing, scoped Send/delivery, stale-bubble closure with draft preservation, scoped media, `isReady` freshness, and artifact-wrapped failures.
- Updated parity matrix: all 17 guarded methods, including at least one real jsdom/shim case that would fail with the old light-DOM-only shim and stale-header recipient check.

Verification for each commit: targeted test file, `npm run typecheck`, then a final full `npm test`. A fresh read-only code review follows the final green run.

## Rollout

No default change. The docs describe the extension as experimental and opt-in, with this bootstrap order:

1. Load `extension/` unpacked with Developer mode.
2. Copy the extension ID from `chrome://extensions`.
3. Run `JOBHUNT_BRIDGE_TOKEN=<client token> jobhunt bootstrap --extension-id <id>`.
4. Run the central `jobhunt serve` process with `JOBHUNT_BROWSER=extension`.

The stdio entrypoint still refuses extension mode. Headless remains the fallback and default until a separate decision explicitly flips it.

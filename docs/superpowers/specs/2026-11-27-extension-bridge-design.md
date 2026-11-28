# Extension bridge design

Date: 2026-11-27
Status: approved sections; implementation plan pending

## Purpose

Replace the service-owned headless Chromium with a Manifest V3 extension running in the user's regular Chrome. The goal is lower detection exposure: a real signed-in profile, real `window.chrome`, real fonts, extensions, history, TLS stack, IP and timezone, plus CDP input events that arrive as trusted events. The existing `Browser` interface, safety gates and tool surface stay intact.

## Constraints

- Parity means all 15 `Browser` methods work through the extension with the same approval, cap, quiet-hour, recipient-validation, artifact and `BrowserMutex` guarantees.
- One owned LinkedIn tab is opened on Chrome startup in a tab group named `jobhunt`. All MCP browser calls use that tab.
- The extension cannot accept inbound socket connections. Transport is outbound native messaging to a small host, then authenticated WebSocket to the existing MCP server.
- Headless Chromium stays in the repo and remains the default implementation until the parity matrix passes. The fallback decision is deferred until parity.
- DOM work goes through `chrome.debugger` and CDP. No content script is required.
- The extension is unpacked and loaded once manually through `chrome://extensions`; it then persists in the profile across launches.

## Success criteria

- A read-only `readThread` call succeeds through the extension before any send path is enabled.
- The parity matrix passes all 15 methods with the same error and artifact behavior.
- `JOBHUNT_BROWSER=extension` becomes the switch once parity is proven.
- No change to approval semantics, caps, quiet hours, pacing, or the browser queue.

## Architecture

### Extension

MV3 background service worker. On `onStartup` and `onInstalled` it opens the owned LinkedIn tab, creates or joins the `jobhunt` tab group, attaches `chrome.debugger` to the tab, and connects to the native host. Permissions: `debugger`, `cookies`, `tabs`, `tabGroups`, and host access for `https://www.linkedin.com/*`. All CDP work happens here; there is no content script.

If the owned tab is closed, the extension reopens it and reattaches. If DevTools takes over debugging, the debugger detaches and the same reopen-and-attach path runs. The human agrees not to interact with that tab during MCP calls.

### Native host

`com.jobhunt.bridge`, a Node script plus a native-host manifest installed by `jobhunt bootstrap`. Chrome spawns it on `connectNative`; it is a normal process with no MV3 idle lifecycle. It speaks length-prefixed JSON on stdin/stdout to the extension and holds one authenticated WebSocket to `ws://127.0.0.1:8788/extension`. The token is passed as a WebSocket subprotocol (`bearer`, `<token>`) because browser WebSockets cannot set an `Authorization` header. The host forwards CDP envelopes both directions and pings MCP on an interval.

### MCP server

Adds an upgrade route `/extension` to the existing `http.createServer` on `127.0.0.1:8788`, validating the subprotocol token with the same strict check used for HTTP Bearer auth. It holds one registered bridge socket and exposes a `CdpTransport` to the browser implementation. No new listening port is introduced.

### CdpExtensionBrowser

Implements the unchanged `Browser` interface. It translates navigation, DOM reads, frame enumeration, input, screenshots, cookie checks and outbound fetches into CDP commands or service-side `fetch`. A small page-side query shim, installed per document and frame, provides Playwright-like selector, visibility, role, text and coordinate resolution. Service logic, approvals, caps, pacing and `BrowserMutex` are untouched.

## Data flow

1. Tool call enters `withBrowserMutex`.
2. `CdpExtensionBrowser` method calls `CdpTransport.send({ id, method, params, timeoutMs })`.
3. Native host forwards the envelope to the extension.
4. Extension calls `chrome.debugger.sendCommand(tabId, method, params)`.
5. Result or error returns with the same `id`; the pending map resolves or rejects.

Reads use `Runtime.evaluate` with `returnByValue: true` and `awaitPromise: true`. Frames come from `Page.getFrameTree` and are evaluated per execution context. Input resolves a locator to viewport coordinates through the shim, then uses `Input.dispatchMouseEvent` and `Input.dispatchKeyEvent` or `Input.insertText`. Session checks read `li_at` through `chrome.cookies.get`, navigate with `Page.navigate`, and inspect URL via `Runtime.evaluate(location.href)`.

## Artifacts and errors

`Page.captureScreenshot` returns base64; the bridge sends it to MCP, which writes `page.png`. `document.documentElement.outerHTML` supplies `page.html`. Artifact directory naming and `SELECTOR_FAILED` message shape stay the same. CDP and page exceptions map to existing `AppError` codes. Transport loss triggers reconnect and tab reattach. Current timeouts (30s, 15s, 10s) remain unchanged.

## File layout

New: `extension/manifest.json`, `extension/background.js`, `bin/jobhunt-bridge.mjs`, `src/browser/extension/transport.ts`, `src/browser/extension/browser.ts`, `src/browser/extension/query-shim.ts`, `src/http/extension-route.ts`.

Modified: `src/http/server.ts` registers the upgrade route; `src/runtime/runtime.ts` selects the browser implementation behind `JOBHUNT_BROWSER`, defaulting to `headless`; `package.json` adds `ws` and `@types/ws`; docs `Safety-Model.md`, `Outreach-Tools.md`, `Development.md` record the owned tab and bridge.

## Install and cutover

`jobhunt bootstrap` writes the native-host manifest into Chrome's `NativeMessagingHosts` directory and prints the unpacked extension path. The user loads the extension once with Developer mode; it persists across launches. Extension startup then opens the owned tab automatically.

Headless remains default. Once the parity matrix passes, flip `JOBHUNT_BROWSER` to `extension`. Removal or retention of the headless path is decided at that point, not before.

## Testing

- Unit tests for envelope correlation, timeouts and reconnect using a fake debugger.
- Read-only spike: `readThread` through the extension, no sends.
- Parity matrix over all 15 methods with existing fixtures, including shadow-root reads, frames, invite flow, message flow, artifacts and error codes.
- No send path is enabled until recipient validation passes in the extension implementation.

## Risks and mitigations

- MV3 worker idle: native messaging port keeps the worker alive; native host is a normal process.
- Tab closed by user or DevTools: reopen and reattach.
- Human interference: one dedicated tab, grouped, with an explicit convention.
- Locator drift: query shim is owned code, maintained like current selectors.
- Artifact transfer: base64 crosses the authenticated bridge; MCP remains the only writer to disk.
- Native-host install: bootstrap handles manifest registration; one-time extension load is documented.

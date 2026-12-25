# Product

<!-- impeccable:product-schema 1 -->

## Platform

web

## Users

The primary user is the local operator who installed the Job Hunt LinkedIn MCP bridge and uses LinkedIn MCP workflows from their own signed-in Google Chrome. They need to know, at a glance, whether the bridge can safely act through their real browser.

## Product Purpose

Let the operator drive LinkedIn through one owned tab in their regular Google Chrome instead of a separate headless Chromium instance. Success means the MCP can use that tab without sending to the wrong recipient, while the operator can see connection health without exposing secrets or changing state.

## Positioning

The extension makes an outbound native-messaging connection to a local bridge and then speaks over an authenticated local WebSocket. It never accepts an inbound socket. All work happens in one tab the extension owns, grouped as `jobhunt`, so unrelated Chrome tabs stay untouched.

## Operating Context

- Unpacked Manifest V3 extension loaded in Google Chrome.
- `jobhunt serve` starts the local extension bridge path by default; the legacy headless Chromium is an explicit, deprecated fallback.
- MCP access may be local or through an allowed tailnet host.
- Approval, cap, quiet-hour, recipient-validation, and artifact-diagnostic behavior are unchanged from the retained headless path.
- Clicking the toolbar icon opens a read-only status panel.

## Capabilities and Constraints

- Chrome only; the default path needs no separate headless Chromium instance, though the legacy browser is still installed for fallback.
- The popup reports native bridge, owned tab, debugger attach, tab group, last error, and version.
- The popup is read-only: no reconnect, reopen, copy, or other state-changing controls. Autopilot and the Apply Queue switches live on the Settings page, and the in-page apply panel carries the working controls.
- The popup must never show tokens, allowed origins, or page/DOM content.
- The native-host token is a `0600` file beside the native-host manifest, never an argument or manifest field.
- Bootstrap always installs the legacy Chromium fallback; `--extension-id` additionally registers the native host for the owned Chrome tab.
- Full `Browser` parity with the headless path is now enforced; extension mode is the default for `jobhunt serve`.

## Brand Commitments

- Product name: Job Hunt.
- The interface uses the existing brand mark from `src/web/brand/favicon.svg`: charcoal tile, cream bag, coral asterisk, small sun spark.
- The existing token system in `src/web/tokens.css` is the incumbent visual authority.

## Evidence on Hand

- `extension/manifest.json` and `extension/background.js`: current MV3 extension.
- `src/web/brand/favicon.svg`: existing brand mark.
- `src/web/tokens.css`: incumbent color tokens.
- `bin/jobhunt-bridge.mjs` and `src/cli/bootstrap.ts`: native-host transport and token handling.
- `docs/`: project documentation and design system history.

## Product Principles

- The operator stays in control: nothing in the popup changes browser or bridge state.
- Show real health, not a reassuring placeholder; failures are visible and specific.
- Expose the least information needed to diagnose the connection.
- Keep the owned tab isolated from the operator's other work.
- Preserve the retained headless fallback unchanged; the extension bridge is the preferred default.

## Accessibility & Inclusion

- Status must be conveyed by text, not color alone.
- The popup must remain readable at compact toolbar widths and respect reduced-motion preferences.

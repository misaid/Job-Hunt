---
version: 1
slug: "extension-popup-html"
primary_target: "extension/popup.html"
related_targets: []
---

Scope: read-only connection status panel for the unpacked J*b Hunt LinkedIn bridge Chrome extension.

Audience: the local operator who has just clicked the toolbar icon before or during an MCP run.

Job: confirm in a few seconds whether the bridge can safely act through the owned LinkedIn tab.

Content: one overall state plus native bridge, owned tab, debugger attach, tab group, last error, extension ID, and version. No token, allowed origin, or page content.

Constraints: no state-changing controls; compact popup width; text labels carry meaning without relying on color; inherits the existing dashboard palette and brand mark.

Direction contract:
THESIS: A small instrument panel, not a settings surface. It reports the one owned browser session without implying the operator can or should manage it from here.
OWN-WORLD: Charcoal and cream brand tile, restrained neutral sheet, hairline rows, mint for ready, sun for reconnecting, coral for failure; status dots are secondary to literal text.
STORY: The operator sees Ready or Needs attention first, then scans four rows to locate the unhealthy link, and reads the exact last error only when needed.
FIRST VIEWPORT: 360px-wide panel; brand header and overall pill at top, four compact status rows in the middle, one error line and ID/version footer at the bottom. Everything visible without scrolling.
FORM: Compact read-only toolbar panel, chosen directly for a local extension; seed: n/a (local extension, no concept roll).
FINISH: unreviewed and undocumented is unfinished; this build ends with the finish review, the verdict, DESIGN.md, and every shipping raster carrying its provenance.

Unresolved: none for this surface. Reconnect and copy-diagnostics controls are explicitly out of scope.

# Mobile layout and spacing pass — design

**Date:** 2026-11-27
**Branch:** `feat/agent-harness-chat`
**Mode:** Operate (dashboard UI), refinement with targeted redesign where the current structure fights a phone.

## Goal

Make every dashboard page hold up at phone widths: no horizontal overflow, readable hierarchy, consistent spacing rhythm, and usable touch targets, without changing product behavior or the established visual language.

## Scope

- All seven tabs: Board, Outreach, Campaigns, People, Insights, Chat, Settings.
- Campaign detail and person detail drill-downs, plus the job panel where it affects phone layout.
- Shell chrome (header, goal rings, bottom nav, chat buddy) only where it contributes to overflow or spacing.

## Evidence from the first inspection round

- Playwright mobile emulations at 320, 390, and 430px, with every `/api/chat/**` route mocked; zero console/page errors.
- Campaigns: document overflow of **159px at 320**, **90px at 390**, **49px at 430**. Cause: `FilterBar`'s trailing actions are wrapped in a `shrink-0` row; `Show archived`, sort `Segmented`, and `Export CSV` cannot wrap.
- People: 61 person-name buttons measure 222×36px on a phone.
- Campaign detail: 31 LinkedIn profile links measure 14×14px; ~30 person-name buttons measure 134×36px; Company link inputs measure 28px high.
- Person detail: campaign link, Profile link, and Add note button measure 16–17px high.
- Board, Outreach, Insights, Settings, Chat: no document overflow; only false-positive tiny elements (screen-reader-only skip link, wrapped checkbox). Chat composer textarea is 36px high inside a larger composer.

## Requirements

1. **No overflow.** At 320, 390, and 430px, `document.documentElement.scrollWidth === clientWidth` on every in-scope page.
2. **Touch targets.** Every actionable control that is not inside a screen-reader-only wrapper has at least a 44×44px hit area under `(pointer: coarse)`. Visible marks may stay compact; hit areas expand.
3. **Spacing rhythm.** Keep the app's 4px-based scale and existing tokens. Tight groups stay tight; distinct groups get clearer separation where the audit shows cramped rows. Do not introduce a second spacing system.
4. **Preserve behavior.** No data-contract, routing, filtering, sorting, archive/restore, chat, or keyboard-focus changes. Existing desktop layout and reduced-motion behavior must not regress.
5. **Targeted redesign permitted.** If a page's mobile structure is the cause of a problem, change the structure; keep copy, information architecture, and visual identity intact.

## Planned changes

- `FilterBar`: let trailing actions wrap onto their own full-width row on phones instead of forcing a single non-shrinking row.
- `People`, `CampaignDetail`, `PersonDetail`: expand person-name campaign link buttons and icon/text links to 44px coarse hit areas.
- `CampaignDetail`: expand the Company link form inputs, header links, and disclosure summaries to the shared 44px coarse height; grow the target-row profile icon to 20px under coarse pointers so its padded hit area reaches 44px.
- `ChatThread`: give the composer textarea the shared `pointer-coarse:min-h-11` height.

## Out of scope

- New components for desktop-only pages, new color tokens, new fonts, backend work, or new tests for the screen-reader-only skip link.
- Physical-device testing; verification is Chromium device emulation with synthesized touch where relevant. This gap will be reported.

## Verification

- RED tests for each changed contract before implementation.
- Full `npm test`, `npm run typecheck`, then one bounded confirming Playwright round at 320/390/430 with all `/api/chat/**` mocked.
- Final `npm run build && npx jobhunt service stop && npx jobhunt service start`.

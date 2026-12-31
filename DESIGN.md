---
name: Job Hunt
description: A restrained charcoal-and-cream system for a local Job Hunt bridge and its read-only Chrome popup.
colors:
  brand-charcoal: "#3f3f43"
  brand-cream: "#fff8ec"
  brand-coral: "#ff5470"
  brand-sun: "#ffb300"
  surface: "#ffffff"
  surface-2: "#f2f2ef"
  line: "#e8e8e4"
  ink: "#18181a"
  ink-muted: "#555551"
  mint-soft: "#d9f7ee"
  mint-ink: "#08694f"
  sun-soft: "#fff1cc"
  sun-ink: "#8a5a00"
  coral-soft: "#ffe3e8"
  coral-ink: "#b3173a"
typography:
  title:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "15px"
    fontWeight: 650
    lineHeight: 1.4
    letterSpacing: "-0.01em"
  body:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "13px"
    fontWeight: 400
    lineHeight: 1.4
    letterSpacing: "normal"
  label:
    fontFamily: "-apple-system, BlinkMacSystemFont, Segoe UI, sans-serif"
    fontSize: "11px"
    fontWeight: 700
    lineHeight: 1.4
    letterSpacing: "0.12em"
rounded:
  sm: "8px"
  mark: "9px"
  pill: "999px"
spacing:
  xs: "2px"
  sm: "6px"
  md: "10px"
  lg: "16px"
components:
  status-pill:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink-muted}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 9px"
  status-pill-ready:
    backgroundColor: "{colors.mint-soft}"
    textColor: "{colors.mint-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 9px"
  status-pill-warn:
    backgroundColor: "{colors.sun-soft}"
    textColor: "{colors.sun-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 9px"
  status-pill-error:
    backgroundColor: "{colors.coral-soft}"
    textColor: "{colors.coral-ink}"
    typography: "{typography.label}"
    rounded: "{rounded.pill}"
    padding: "5px 9px"
  status-row:
    backgroundColor: "{colors.surface}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "7px 0"
  error-panel:
    backgroundColor: "{colors.surface-2}"
    textColor: "{colors.ink}"
    typography: "{typography.body}"
    rounded: "{rounded.sm}"
    padding: "8px 10px"
---

# Design System: Job Hunt

## Overview

**Creative North Star: "The Instrument Panel"**

This is the language of the Chrome extension popup (the dashboard has its own section at the end): quiet, factual, and built around one owned browser session. Charcoal and cream come from the brand mark; a minimal set of signal colors reports state without turning the interface into a control surface. Density is high but not cramped: rows do one job, labels are literal, and the last error is available without demanding attention.

The read-only popup is a narrow expression of the same system, not a new identity. It inherits the dashboard palette, system font stack, hairline separators, and restrained use of color. Dark mode is a tonal inversion of the same roles, not a separate personality.

**Key Characteristics:**
- Charcoal brand tile with cream bag, coral asterisk, and sun spark.
- Neutral sheets with hairline rings; only the Today card is elevated.
- Literal status text; color is reinforcement, never the only signal.
- Compact rows with one value aligned to the right.
- Secondary detail folds behind one disclosure.
- No state-changing controls in status surfaces.

## Colors

The palette uses brand colors sparingly and semantic tints only for state.

### Primary
- **Brand Charcoal** (#3f3f43): The brand tile and primary ink family; it is the anchor of the mark and the dashboard accent.
- **Brand Cream** (#fff8ec): The painted bag in the mark; reserved for brand assets.

### Secondary
- **Brand Coral** (#ff5470): The asterisk in the mark and the error tint family in UI.
- **Brand Sun** (#ffb300): The spark in the mark and the reconnecting tint family in UI.

### Tertiary
- **Ready Mint** (#10c29a): Healthy state, used through `#d9f7ee` soft background and `#08694f` ink in light mode.

### Neutral
- **Surface** (#ffffff / #1a1a1c): Primary sheet.
- **Surface 2** (#f2f2ef / #202023): Quiet panels, pill defaults, error panel.
- **Line** (#e8e8e4 / #2c2c31): Hairline dividers.
- **Ink** (#18181a / #ededeb): Primary text.
- **Ink Muted** (#555551 / #a8a8a3): Labels and secondary values.

### Named Rules
**The Literal Status Rule.** A state color never carries meaning alone; the row always says Connected, Reconnecting…, Detached, Missing, or None.

**The Signal Budget Rule.** Coral, sun, and mint appear only in state treatments or the brand mark. They are never used as general decoration.

## Typography

**Display Font:** none; this system does not use a display face.
**Body Font:** system UI stack (`-apple-system`, BlinkMacSystemFont, Segoe UI, sans-serif).
**Label/Mono Font:** none; labels use the body stack with tracking and weight.

**Character:** Workhorse and unshowy. The stack prioritizes legibility in small, dense surfaces over a distinctive display voice.

### Hierarchy
- **Title** (650, 15px, 1.4): Product name in the popup header.
- **Body** (400, 13px, 1.4): Detail copy and status row content.
- **Label** (700, 11px, 1.4, tracked): Eyebrow, error label, footer, and pill text.

### Named Rules
**The 11px Floor Rule.** Functional text never drops below 11px, including footers and micro-labels.

## Layout

The popup is a fixed 360px column on the canvas tone with 14px side padding and 8px between blocks. Top to bottom: header (brand mark, "J*b Hunt", status pill), a callout only when the state needs a sentence, a page card that appears only on a job application, an attention list that shows only rows with something to act on, the Today card (three rings in one elevated surface), one Debug disclosure, and a two-part footer. The healthy view off an application is about 360px tall and never scrolls. On an application with Debug closed it is about 425px. Debug opened on an application page with a failing bridge reaches about 686px, which passes Chrome's 600px popup cap and scrolls.

## Progressive Disclosure

Connection rows, the last error, and the updated time live behind one disclosure labeled Debug. It is always folded on open; its summary line reports how many checks pass, and a failing bridge adds a callout that points to it. Attention rows with a zero value never render, and a calm line replaces them when all are quiet. The Today card hides when the background sends no summary.

## Elevation & Depth

One surface is elevated: the Today card, with a hairline ring plus a soft two-layer shadow. Everything else is flat: hairline-ringed sheets on the canvas tone. Dark mode swaps the drop shadow for an inset top highlight.

## Motion

Motion answers an action or marks a live state, nothing else. Rings fill over 520ms (ease-out, 60ms stagger) when values change. The disclosure expands over 220ms with a custom ease-out and the chevron rotates with it. Pressable rows scale to 0.985 on press. The ready dot has one slow halo to show the popup is polling. Reduced motion removes the halo, ring and chevron movement. There is no open animation, since the popup opens many times a day.

## Shapes

Corners: 12px on the brand mark tile, 24px on the Today card, 20px on the other sheets and the Debug toggle, 16px on the callout, 14px on the error panel, and a full pill radius on status chips. Dividers are one-pixel lines. No offset shadows, cut corners, or decorative clipping.

## Components

### Status Pill
- **Shape:** Full pill (`999px`), 5px by 9px padding.
- **Default:** Surface 2 background with muted ink.
- **Ready:** Mint soft background with mint ink.
- **Reconnecting:** Sun soft background with sun ink.
- **Failure:** Coral soft background with coral ink.
- **Motion:** Background and color transition over 140ms; disabled under reduced motion.

### Status Row
- **Shape:** Full-width flex row with 7px vertical padding and a bottom hairline.
- **Content:** Muted label on the left, semibold value on the right.
- **Behavior:** Read-only; the value uses tabular numerals when present.

### Error Panel
- **Shape:** 8px radius, 8px by 10px padding.
- **Content:** Tracked uppercase label above a wrapped message.
- **Behavior:** Long errors wrap within the panel instead of widening the popup.

### Brand Mark
- **Shape:** Rounded square tile, 9px radius at 48px and proportional at smaller sizes.
- **Source:** `src/web/brand/favicon.svg`; shipped rasters preserve the source alpha and transparent corners.

## Do's and Don'ts

### Do:
- **Do** keep status states literal and readable without color.
- **Do** keep the popup at 360px and under 600px tall in every state.
- **Do** use the system font stack and the 11px functional-text floor.
- **Do** derive extension icons from the source SVG with transparency preserved.

### Don't:
- **Don't** add links or state-changing controls to the status popup. The Debug disclosure is the only button and it changes visibility only.
- **Don't** show tokens, allowed origins, or page/DOM content.
- **Don't** add shadows beyond the Today card or introduce a display typeface.
- **Don't** rasterize the brand mark onto an opaque background.

## Dashboard

This is a personal app: keep its own character (the two typefaces, status dots and avatar rings, the full Insights report on one page). Do not strip it toward a generic chat product.

The dashboard (`src/web`) follows the calm of current chat apps, not the popup above. Its tokens come from `docs/redesign/design-system/tokens.json` (`npx tsx scripts/gen-tokens.ts`).

- **Type:** DM Sans for text, Space Grotesk for headings, both self-hosted. Text never drops below 13px. Page title 16px in the header bar, entity titles 20 to 24px.
- **Colour:** neutral canvas and a near-black accent. Coral, sun and mint mean state only.
- **Shell:** from 768px one top bar row (brand, goal rings, sections, search), a bottom bar on phones. Outreach adds a second bar for its view switch; Settings lists its sections at the top of the page.
- **Outreach workspace:** Needs you, People and Campaigns are three views of one section. From 1024px each is a list, a main pane and (from 1280px) details. Below that, a list leads to a page. The full tables stay one click away.
- **Surfaces:** hairlines and space over cards. Controls are 36px (44px for touch) with a 10px radius.
- **Selection:** one quiet grey wash, the same in the top bar, lists and section menus.

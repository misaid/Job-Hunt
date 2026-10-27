Cockpit v2 is the visual system for J*b Hunt, the LinkedIn outreach and job-search dashboard. It replaces the eight-tab v1 with six views: Board, Outreach, Campaigns, People, Insights and Settings. The look is calm: a quiet lilac-grey ground, white surfaces, one violet accent and four status hues that always come with words.

## Content fundamentals

- Write sentence case, in plain words, from the user's side: "Approve & send", "Re-prepare draft", "1 reply waiting". Buttons start with a verb. No exclamation marks except in a confirmation after an offer.
- Address the user as "you" in empty states ("Nothing needs you right now."). Never "we".
- Show a state as a word, never as a raw value. Write "approval expired", not an ISO timestamp. Ages read "3h ago", "applied 9d ago".
- Every rate carries its sample size ("3 of 10 invited", "n=4").
- No emoji. Status uses `Flag`; decoration uses nothing.

## Visual foundations

- **Color.** Page on `canvas`, content on `surface`, sunken areas on `surface-2`, rules in `line`. Text is `ink`, secondary text `ink-muted`. `violet` is the only accent: active tab, primary button, own chat bubbles, selection, default progress. Put `on-violet` on it.
- **Status colors.** `coral` = needs you or failed, `sun` = due or low confidence, `mint` = good, `sky` = neutral count. Use the `-soft` ground with the `-ink` text for flags and the bare hue only for bars and chart marks. Never write text in a bare status hue. Status is always also a word.
- **Type.** `display-*` styles (Bricolage Grotesque, 800) for titles, column headers and figures. `body`, `body-strong`, `small` and `label` (DM Sans) for everything else. Numbers that line up use tabular figures.
- **Spacing.** 4/8/12/16/20/24. Page gutter 16. Gap between cards 12. Panel padding 16.
- **Shape.** `radius-xl` panels and columns, `radius-lg` cards and tiles, `radius-md` rows and buttons, `radius-pill` flags, tabs, switches and segmented controls.
- **Depth.** `shadow-card` on resting cards, `shadow-lift` only while a card is dragged. No borders on panels; `line` only separates rows.
- **Focus.** A 2px `violet-ink` ring with a 2px offset on every focusable element.
- **Both themes.** Dark swaps surfaces to deep indigo and lightens the status hues. Text pairs are checked against 4.5:1 in both. The dark violet fill takes dark text.

## Iconography

Use line icons, 2px stroke, rounded caps, in `currentColor` (Lucide is the reference set). No emoji. The app mark is a code-bracket glyph (`</>`, 2.4px stroke, `on-violet`) on a violet rounded square. The product name is written "J*b Hunt", with the asterisk.

## Motion

See the Motion section. Short version: spring layout moves, one tab pill, numbers that count up once, confetti only on an Offer, all of it off under `prefers-reduced-motion`.

## Libraries

React 18, Framer Motion 10 for layout, drag and presence animation, canvas-confetti for the offer moment. Charts are hand-drawn SVG from the tokens; no chart library.

## Page patterns

See the Pages section for the layout of each of the six views.

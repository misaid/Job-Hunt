# UI copy rubric

Used to decide which words on the dashboard stay. The dashboard is a tool someone uses daily; every sentence is read again and again, so each one has to earn its place.

## The test

For every string in the UI, ask in order:

1. **Is it a name?** (a label, heading, button, tab, column, chip). Keep. Make it as short as it can be and still be unambiguous: buttons 1 to 3 words, headings 1 to 4.
2. **Is it data?** (a count, a date, a person, a status). Keep.
3. **Is it required for access or safety?** (aria-label, sr-only text, error cause and fix, anything that says an outbound send, delete or irreversible change needs confirmation). Keep. Never cut, may be shortened.
4. **Does it unblock someone who is stuck?** (an empty state, a refusal, a failure). Keep one short line that says what to do next. No more.
5. **Anything else is a candidate to cut.** Cut it unless removing it would make someone choose wrong.

## Cut on sight

| Pattern | Example | Action |
| --- | --- | --- |
| Restates what is visible | a "Draft" pill above a box titled Draft; a count in the heading and again in a line below | cut |
| Narrates the screen | "Here you can...", "This shows...", "Use this to..." | cut |
| Explains the mechanism | how the scoring, queue, pacing or archive works | cut, unless the user must know it to act |
| Describes an obvious control | helper text under a toggle that repeats its label | cut |
| Hedging and filler | "just", "simply", "please", "currently", "right now", "yet" when there is no other state | cut the word |
| Duplicated hint | the same instruction in the empty state, the placeholder and the footer | keep one |
| Section subtitle | a grey line under a heading that paraphrases the heading | cut, unless it changes a decision (a unit, a limit, a consequence) |
| Keyboard cheat sheet inline | repeated key lists next to buttons | keep in the shortcut sheet only |
| Tooltip on a labelled control | `title` on a button that already says the same | cut. Keep tooltips for icon-only controls and truncated text |
| Soft apology or praise | "Nothing to see here", "All caught up!" | cut or shorten to the fact |

## Budgets

- Empty state: one sentence, 12 words or fewer, plus at most one action.
- Helper text under an input: only when the unit, format or limit is not obvious. 12 words or fewer.
- Error: say the cause and the fix in 20 words or fewer. Keep the specific detail (names, numbers).
- Toast: 6 words or fewer where possible ("Sent to Ana", "Snoozed until Tue").
- Same fact appears once per view.

## Voice

Plain and direct. No dashes as punctuation in UI text. No exclamation marks. Sentence case. Numbers as digits.

## What stays whatever the score

- The sentence that says nothing is sent until the user confirms a review.
- Read-only and view-only notices (they explain why a control is disabled).
- Error causes and their remedy.
- All aria-label, aria-describedby targets, sr-only and alt text. Shorten only if still unambiguous.
- Anything a test or the product spec treats as required for a destructive action.

## Process

Per file: list each user-visible string, mark keep, shorten or cut with the rule that applied, edit, and update the tests that asserted the removed text (drop the assertion or point it at what remains; do not delete a test that guards behaviour). Report totals: strings kept, shortened, cut, and the longest remaining ones.

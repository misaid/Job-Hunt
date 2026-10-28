The page navigation: one pill bar with a violet pill under the active tab, and a coral badge for what needs you.

**Provide:** the tab list (Board, Outreach, Campaigns, People, Insights, Settings), the active id, and a count for Outreach only.

- The badge counts people waiting on you and updates live; it bounces once when the number changes.
- The violet pill slides between tabs (shared layout animation, spring, no overshoot beyond 5%).
- On narrow screens the bar scrolls sideways; it never wraps to two rows.
- Use `role="tablist"` and `aria-selected`. Keep labels to one word.

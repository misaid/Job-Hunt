A job on the kanban board. It can be dragged between stage columns.

**Provide:** title, company, a meta line (place, work type, age), a fit score 0 to 100, and the outreach flags for that company.

- Title in `body-strong`, meta in `ink-muted`. Fit bar: `mint` 75+, `sun` 50 to 74, `coral` below 50, with the number printed.
- Flags are buttons that open Outreach filtered to this job.
- While dragging: scale to 1.04, `shadow-lift`, the card snaps back if dropped nowhere. The column under the pointer gets `ck-col--over` (violet-soft ground, 1px violet border) and its empty text reads "Drop here".
- A "Move to <next stage> →" chip is always present as the keyboard path.
- A × in the top right clears the job. A toast offers Undo for 6 s; cleared jobs wait in the "Cleared jobs" section and can be restored.
- Moving a job to Offer is the only place confetti fires.

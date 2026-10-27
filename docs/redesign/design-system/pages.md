# Pages

Every page shares one shell: a header, the tab bar, then one view. The header holds the title, a health line and the goal rings.

**Header.** Left: the code-bracket app mark, the name "J*b Hunt", and a health line (LinkedIn session, invites and messages pace, quiet hours). Right: goal rings (Applied, Invites, Messages today) and a Next interview card. On narrow screens the rings wrap beneath the title.

**Board.** A `Segmented` Board / List switch, an "+ Add application" button and a count line. The board holds only jobs you have applied to: four stage columns (Applied, Phone screen, Onsite, Offer) of `JobCard`s, dragged between columns; scroll sideways when narrow. Each card has a × that clears it, with an Undo toast; cleared jobs wait in a "Cleared jobs" section under the board, each with Restore. List view: the applications `DataTable` with search, stage filter (including Cleared), sort by newest, A to Z or fit, and a stage select per row.

**Outreach.** A stat strip (sent, accepted, need you, applied) above three panes: `QueueRow` list (290px), `Conversation` (flexible), and a side panel with the score breakdown, company outreach counts and your note. Below 980px the side panel drops under the conversation; below 640px the panes stack. The "High score, never contacted" pool is the fourth queue group.

**Campaigns.** A filter `Segmented` and a "+ New campaign" button above a grid of campaign cards (company mark, role, status flag, four counts, a progress track). A card opens the detail: KPI tiles, the job description, actions (Open in Outreach, Pause, Close) and a ranked target table.

**People.** Search, status filter and sort above a `DataTable`. A row opens a 300px detail panel to the right with the person, flags, score breakdown, notes and the full timeline including failed sends and drafts.

**Insights.** Six KPI tiles, then a 3-column grid of `Panel`s: rates over time (2 wide), funnel, rates by group, sentiment, score distribution, time to accept, time to reply, send-time heatmap, pacing, job pipeline, needs attention, and a full-width campaign leaderboard.

**Settings.** Panels: Daily and weekly caps, Timing (delays, follow-up days, quiet hours, timezone, character limits), Session and data, and Message variants (cards with template, rates and a confidence flag, plus "+ New variant").

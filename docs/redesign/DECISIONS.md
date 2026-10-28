# Dashboard redesign ("J*b Hunt") — design and technical decisions

Handoff from the design thread. Nothing here is implemented in `src/` yet.

## Reference files (in this folder)
- `prototype.html` — working React prototype, the source of truth for behaviour and layout. Open it in a browser (loads React/framer-motion/htm from CDNs). Sample data is fake.
- `design-system/` — tokens (`tokens.json`), `bundle.css`, per-component READMEs, `README.md` (voice, visual foundations, iconography), `motion.md`, `pages.md`.
- `mocks-static.html` — static mocks of every page. NOTE: still shows the older one-job-per-campaign model; the prototype is newer and wins.

## Product decisions
- Name/brand: header reads `J*b Hunt` with a code-bracket (`</>`) icon.
- Layout: tabs **Board, Outreach, Campaigns, People, Insights, Settings**. Variants (message templates) live inside Settings.
- Palette: bright but calm violet-led, with coral/sun/mint/sky accents each having -soft/-ink pairs; full light + dark (`prefers-color-scheme` plus `data-theme` toggle). An earlier, more saturated pass was "too close to the sun" — keep it calm.
- **Board** shows only applied jobs (Applied, Phone screen, Onsite, Offer). No "New jobs" column. Drag-and-drop between stages (kanban); also a List view. Jobs can be cleared (×) with Undo and restored; applications can be added manually.
- Each card has an (i) button next to the title that opens the **job panel**. Card click/drag must NOT open it.
- **Job panel** (right drawer): title, company, stage, location, work type, fit score with breakdown (skills/title/location), matched vs missing skills, collapsible description, the **top 3 best-match contacts** for that job, "See all N in <Company> campaign →" (jumps to Campaigns), Open in Outreach, Clear/Restore. Esc and scrim close it.
- **Campaigns are company-level and hold several jobs.** Job-specific info (description, skills, fit) lives on the job. People stay with the campaign; each person has a best-match job. Campaign detail lists its jobs (Open job) and the full people table with a job filter and "Best for" column when there are 2+ jobs.
- **Outreach** is a focus inbox (the "B" direction): queue on the left, conversation + draft on the right, approve & send / skip / re-prepare.
- **Insights** is maximal (KPIs, trend, funnel, rates by group, score distribution, heatmap, pacing, attention list, leaderboard) — see `prototype.html` Insights component for the full list.
- Known losses vs v1 still to decide: person detail page, high-score pool, skipped/rejected statuses, photos/logos.

## Technical decisions
- Real build target: the existing `src/web` (React + Vite + shadcn + Tailwind) and API in `src/dashboard/api.ts`; payloads in `src/shared/api-contract.ts` and `analytics-contract.ts`. Reuse existing rungs/queues (accepted_not_messaged, replied_awaiting, drafted_unsent, followups_due, etc.) for Outreach.
- Prototype stack is only for the mock: React 18 UMD, framer-motion 10, canvas-confetti, htm. In the real app use `framer-motion` (or `motion`) and `canvas-confetti` as npm deps; use Tailwind theme tokens generated from `design-system/tokens.json`.
- Motion: springs, `layout`/`layoutId` for the tab pill and cards, `AnimatePresence` for drawers/toasts, `MotionConfig reducedMotion="user"`. Kanban drag uses `drag` + `dragSnapToOrigin`, with drop stage found via `document.elementsFromPoint` on `data-stage` columns.
- Data model gaps the UI needs (not in the store today): per-job stage-change dates, interview dates, goals/targets, reply text, job description + required skills + location/work type on the job, campaign→jobs (one-to-many) and per-person best-match job, cleared/skipped jobs with previous stage (for undo).
- Suggested order: tokens + shell → Board (read-only, then drag/stage writes) → job panel → Outreach read-only, then sending → Campaigns/People → Insights → Settings/variants.

## Process
Use the superpowers workflow (brainstorm → plan → TDD → review) for the implementation. Work on a NEW branch off `main` (not on `claude/project-thread-7c7nq4`); keep this `docs/redesign/` folder as reference.

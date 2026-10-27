# J*b Hunt v2 — Plan 1: Tokens, Shell, Board and Job Panel

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship the first slice of the v2 dashboard: the new palette and app shell, a working Board (kanban + list) of applied jobs with drag-to-change-stage, clear/undo/restore, manual add, and the job panel drawer.

**Architecture:** Extend the existing `src/web` React + Vite + Tailwind app in place. Generate theme CSS from `docs/redesign/design-system/tokens.json`; keep the old shadcn variable names pointed at the new palette so untouched views keep working. Board logic (grouping, drop-target lookup, next stage) lives in pure functions in `src/web/lib/board.ts` so it is testable under the repo's node-only vitest setup (static markup, no jsdom). New server routes follow the existing pattern in `src/dashboard/server.ts`.

**Tech Stack:** React 19, Vite 6, Tailwind 4, `motion` (framer-motion successor, `motion/react`), `canvas-confetti`, vitest.

**Spec:** `docs/redesign/DECISIONS.md` (behaviour source of truth: `docs/redesign/prototype.html`, components `Header`, `JobCard`, `Board`, `JobsList`, `AddApp`, `BoardPage`, `JobDrawer`, `App`).

**Later plans (not in this one):** 2 Outreach inbox (read-only, then sending); 3 company-level Campaigns + People (campaign→jobs one-to-many, per-person best-match job); 4 Insights; 5 Settings with Variants inside. Until those land, the new tabs host the existing views: Outreach→`Today`, Campaigns→`Campaigns`/`CampaignDetail`, People→`People`/`PersonDetail`, Insights→`Performance`, Settings→`Settings` then `Variants` below it.

## Global Constraints

- Header text exactly `J*b Hunt`, with the `</>` code-bracket SVG from the prototype `Header`.
- Tabs in this order, these labels: `Board`, `Outreach`, `Campaigns`, `People`, `Insights`, `Settings`.
- Board stages (columns): `applied` "Applied", `phone_screen` "Phone screen", `onsite` "Onsite", `offer` "Offer". No "New jobs" column. `skipped` = cleared. `rejected` jobs are not shown on the board (known loss, see DECISIONS).
- Light + dark via `prefers-color-scheme`, overridable by `data-theme="light"|"dark"` on `<html>`.
- Wrap the app in `<MotionConfig reducedMotion="user">`.
- Card click or drag must NOT open the job panel; only the (i) button does.
- Node ≥ 22; no new test environment (keep `environment: 'node'`, assert with `renderToStaticMarkup`).

## Review Focus

1. Drop on the column the card already sits in → no write, no toast. (Task 6 test `dropTarget returns null for same stage`.)
2. Clearing a job then restoring it returns it to the stage it was in, not `applied`; restoring a job with no recorded previous stage goes to `applied`. (Task 5 store tests.)
3. A failed status write must leave the card where it was and show the server's error. (Task 6: optimistic update rolls back; test on `applyStageChange` reducer.)
4. A job with no linked campaign / no description opens the panel without crashing: fit shows "partial", skills section says "No description saved", contacts says "No contacts found yet." (Task 4 + Task 7 tests.)
5. Long titles and company names on cards wrap instead of pushing the × and (i) buttons off the card. (Task 6: card markup puts buttons in a fixed-width `shrink-0` slot; checked in browser during Task 8.)

---

### Task 1: Design tokens → theme CSS

**Files:**
- Create: `scripts/gen-tokens.ts`, `src/web/tokens.css` (generated, committed)
- Modify: `src/web/index.css` (import tokens.css, remap `--lmcp-*` to new tokens), `package.json` (script `gen:tokens`)
- Test: `tests/web/tokens.test.ts`

**Interfaces:**
- Produces: CSS vars `--jh-<token>` for every `color.tokens[].name` in tokens.json (e.g. `--jh-canvas`, `--jh-violet-soft`); Tailwind colors `bg-canvas`, `bg-surface`, `bg-surface-2`, `text-ink`, `text-ink-muted`, `bg-violet`, `text-on-violet`, `bg-violet-soft`, `text-violet-ink`, and coral/sun/mint/sky with `-soft`/`-ink` (whatever tokens.json lists). Also export `renderTokensCss(tokens: TokensJson): string` from the script for the test.

- [ ] Step 1: Write failing test `tests/web/tokens.test.ts`: `it('tokens.css is up to date with tokens.json')` — reads tokens.json, `expect(readFileSync('src/web/tokens.css','utf8')).toBe(renderTokensCss(json))`; `it('emits light, dark media and data-theme blocks')` — output contains `:root {`, `@media (prefers-color-scheme: dark)`, `:root:not([data-theme="light"])`, `:root[data-theme="dark"]`, and `--jh-canvas: #f6f6fa` / `--jh-canvas: #14122b`.
- [ ] Step 2: `npx vitest run tests/web/tokens.test.ts` → FAIL (module missing).
- [ ] Step 3: Implement `renderTokensCss` + CLI writer; also emit an `@theme inline` block mapping `--color-<name>: var(--jh-<name>)`. Run `npm run gen:tokens`. In `index.css`, `@import "./tokens.css";` and point `--lmcp-background→--jh-canvas`, `card/popover→surface`, `foreground→ink`, `muted-foreground→ink-muted`, `muted/secondary/accent→surface-2`, `border/input→line`, `primary/ring→violet`, `primary-foreground→on-violet`, `destructive→coral-ink`; delete the old hsl dark block (the tokens' dark values now handle it).
- [ ] Step 4: tests pass; `npm run typecheck` passes.
- [ ] Step 5: Commit `feat(web): generate v2 design tokens and remap theme`.

### Task 2: App shell (brand, six tabs, theme toggle)

**Files:**
- Create: `src/web/components/Shell.tsx`, `src/web/lib/tabs.ts`
- Modify: `src/web/App.tsx`, `package.json` (deps `motion`, `canvas-confetti`, `@types/canvas-confetti`)
- Test: `tests/web/shell.test.tsx`

**Interfaces:**
- Produces: `type Tab = 'board'|'outreach'|'campaigns'|'people'|'insights'|'settings'`, `TABS: readonly {id: Tab; label: string}[]` in `lib/tabs.ts`; `<Shell tab onTab needCount generatedAt onRefresh theme onTheme>{children}</Shell>`; `type ThemePref = 'system'|'light'|'dark'`, `applyTheme(pref)` sets/removes `data-theme` on `document.documentElement` and stores it in localStorage (`jh-theme`, wrapped in try/catch).
- `Today`'s existing `Tab` type is internal to old views; map its `onNavigate` targets in App (`'jobs'|'applied'→'board'`, `'performance'→'insights'`, `'variants'→'settings'`).

- [ ] Step 1: Failing test: render `<Shell tab="board" …>` to static markup; expect `J*b Hunt`, the six labels in order (regex over markup), `role="tablist"`, `aria-selected="true"` on Board only, and an Outreach badge with `3` when `needCount={3}` and none when `0`.
- [ ] Step 2: Run → FAIL.
- [ ] Step 3: Implement Shell per prototype `Header` (drop the fake rings/health row; keep brand, tabs with `motion.span layoutId="tabpill"`, refresh + "as of" on the right, theme toggle button cycling system→light→dark). Rewrite `App.tsx` to the six tabs hosting existing views as listed above; wrap in `MotionConfig reducedMotion="user"`; `needCount` = `summary.counts.pendingApprovals`.
- [ ] Step 4: tests pass (including existing `tests/web/*`); typecheck passes.
- [ ] Step 5: Commit `feat(web): J*b Hunt shell with six tabs`.

### Task 3: Store — remember the stage a job was cleared from

**Files:**
- Modify: `src/types.ts` (`Job.previousStatus?: JobStatus`), `src/store/repository.ts` (`setJobStatus`, new `restoreJob`)
- Test: `tests/store/` (existing repository test file for jobs; add cases)

**Interfaces:**
- Produces: `setJobStatus(id, status, note?)` sets `previousStatus = <old status>` when moving to `'skipped'` from a non-skipped status, and deletes `previousStatus` when moving out of `'skipped'`. `restoreJob(id: string): Job` → status = `previousStatus ?? 'applied'`, clears `previousStatus`; throws the same not-found error as `getJob`.

- [ ] Step 1: Failing tests: `it('records the stage a job was cleared from')` (onsite → skipped ⇒ previousStatus 'onsite'); `it('restores a cleared job to its previous stage')`; `it('restores to applied when no previous stage was recorded')`; `it('clearing an already cleared job keeps the original previous stage')`.
- [ ] Step 2: Run → FAIL. Step 3: implement. Step 4: pass. Step 5: Commit `feat(store): remember and restore a cleared job's stage`.

### Task 4: API — job fields, job detail, writes

**Files:**
- Modify: `src/shared/api-contract.ts`, `src/dashboard/api.ts`, `src/dashboard/server.ts`
- Test: `tests/dashboard/api.test.ts`, `tests/dashboard/server.test.ts`

**Interfaces:**
- `JobPayload` gains `previousStatus: string | null` and `appliedAt: string | null` (from linked campaign's `appliedAt`, else null).
- New `JobDetailPayload { job: JobPayload; fit: { total: number; partial: boolean; breakdown: { skills: number; title: number; location: number }; matchedSkills: string[]; missingSkills: string[] } | null; description: string; campaign: { id: string; company: string; targets: number } | null; topContacts: CampaignTargetPayload[] }` — description from the linked campaign's `jobDescription` (else `''`); fit via `scoreJobFit(profile, job, description)` (null without profile); `topContacts` = campaign targets by score desc, first 3.
- `jobDetailPayload(state, id): JobDetailPayload | null` in api.ts; `GET /api/job/:id` → 404 `{error:'job not found'}` when null.
- `POST /api/job/:id/status` body `{status}`; status must be one of `applied|phone_screen|onsite|offer|skipped` else 400; returns the updated `JobPayload`.
- `POST /api/job/:id/restore` → updated `JobPayload`.
- `POST /api/jobs` body `{title, company}` (both non-empty trimmed strings, else 400) → `store.addAppliedJob({title, company})` → `JobPayload`, status 201.

- [ ] Step 1: Failing api tests: detail for job with campaign returns description, fit breakdown, 3 contacts sorted by score from 4 targets, `campaign.targets === 4`; detail for job without campaign returns `campaign: null`, `topContacts: []`, `description: ''`, `fit.partial === true`; unknown id → null. Server tests: status write 200 + persisted; bad status 400; restore round-trip; add job 201; missing title 400; unknown job 404.
- [ ] Step 2: FAIL. Step 3: implement (reuse `jobsPayload`'s row builder by extracting `jobRow(state, job)`). Step 4: pass. Step 5: Commit `feat(dashboard): job detail and job write endpoints`.

### Task 5: Board logic (pure)

**Files:**
- Create: `src/web/lib/board.ts`
- Test: `tests/web/board-logic.test.ts`

**Interfaces:**
- `STAGES: readonly { id: BoardStage; name: string }[]` with the four columns; `type BoardStage = 'applied'|'phone_screen'|'onsite'|'offer'`.
- `groupByStage(jobs: JobPayload[]): Record<BoardStage, JobPayload[]>` — each column sorted by `appliedAt ?? postedAt` newest first; `new`, `rejected`, `skipped` excluded.
- `clearedJobs(jobs): JobPayload[]` — status `skipped`.
- `nextStage(status: string): BoardStage | null` — offer → null.
- `dropTarget(elements: readonly { dataset?: Record<string,string|undefined> }[], current: string): BoardStage | null` — first element with `dataset.stage`; null if none or equals `current`.
- `applyStageChange(jobs, id, status): JobPayload[]` — returns a new array with that job's status (and `previousStatus` when clearing), for optimistic update and rollback.
- `fitTone(fit: number | null): 'mint'|'sun'|'coral'|'mute'` — ≥75 mint, ≥50 sun, else coral, null mute.

- [ ] Step 1: Failing tests for each (include Review Focus #1 `dropTarget returns null for same stage`, and rejected/new excluded from groups).
- [ ] Step 2: FAIL. Step 3: implement. Step 4: pass. Step 5: Commit `feat(web): board grouping and drop logic`.

### Task 6: Board view (kanban + list, drag, clear/undo, add)

**Files:**
- Create: `src/web/views/Board.tsx`, `src/web/components/JobCard.tsx`, `src/web/components/Toast.tsx`, `src/web/components/Segmented.tsx`, `src/web/lib/confetti.ts`
- Modify: `src/web/App.tsx` (Board tab), `src/web/lib/api.ts` if needed
- Test: `tests/web/board.test.tsx`

**Interfaces:**
- `<Board payload={JobsPayload} onOpenJob={(id)=>void} onOpenOutreach={(jobId)=>void} />` owns local job state seeded from payload; writes through `postJson` to Task 4 routes; on failure rolls back via `applyStageChange` with the old status and shows the error in the toast.
- `<JobCard job onOpenJob onClear onAdvance onDrop onHover />`: `motion.div` with `drag dragSnapToOrigin dragMomentum={false}`, `onDragEnd` uses `dropTarget(document.elementsFromPoint(...), job.status)`; (i) and × buttons stop propagation on click and pointerdown, live in a `shrink-0` slot; fit bar colored by `fitTone`; "Move to <next> →" button when `nextStage` is non-null.
- `<Toast message undo? onDone />` — 2.2s, 6s with Undo; `role="status"`.
- Offer drop/advance fires `celebrate()` from `lib/confetti.ts` (no-op when `matchMedia('(prefers-reduced-motion: reduce)')` matches).
- Segmented Board/List; List = table with search, stage filter (Open, Applied, Phone, Onsite, Offer, Cleared), sort (Newest, A–Z, Fit), stage `<select>`.
- "+ Add application" inline form (title, company) → `POST /api/jobs`, new card lands in Applied.
- "Cleared jobs" collapsible panel with Restore buttons; hint "`N` applications · drag a card to change its stage".

- [ ] Step 1: Failing static-markup tests: four column headings with counts; a `new` job and a `rejected` job not rendered; card has `aria-label="Details for <title>"` and `aria-label="Clear <title>"`; offer card has no "Move to" button, applied card shows "Move to Phone screen →"; empty offer column says "Drag a job here when an offer lands."; cleared count shows in "Cleared jobs" header.
- [ ] Step 2: FAIL. Step 3: implement, porting prototype markup to Tailwind classes using the Task 1 colors. Step 4: pass; typecheck. Step 5: Commit `feat(web): kanban board with drag, clear/undo and add`.

### Task 7: Job panel drawer

**Files:**
- Create: `src/web/components/JobPanel.tsx`
- Modify: `src/web/App.tsx` (open state, Esc listener, fetch `/api/job/:id`)
- Test: `tests/web/job-panel.test.tsx`

**Interfaces:**
- `<JobPanel detail={JobDetailPayload} onClose onOpenCampaign={(id)=>void} onOpenOutreach={(jobId)=>void} onClear={(id)=>void} onRestore={(id)=>void} />` rendered inside `AnimatePresence` with a scrim (`motion.div`, click closes) and `motion.aside role="dialog" aria-label={title}`; App closes it on Escape.
- Content per prototype `JobDrawer`: title, company, stage chip ("Cleared" for skipped), location, work type, posted text; fit total colored by `fitTone` + breakdown `Skills match · s/50`, `Title match · t/40`, `Location · l/10`; matched (`✓ skill`) vs missing skills; description clamped with Show more/Show less; "Best contacts for this job" (top 3, name, status, score); link `See all N in <Company> campaign →` when N>3 else `Open <Company> campaign →`; buttons Open in Outreach (hidden when cleared), Clear job / Restore.
- Opening a campaign closes the panel and switches to Campaigns with that campaign open.

- [ ] Step 1: Failing tests: full detail renders breakdown lines and "See all 4 in Acme campaign →"; no-campaign detail renders "No contacts found yet." and "No description saved for this job." and no campaign link; cleared job shows "Cleared" and "Restore" and no "Open in Outreach".
- [ ] Step 2: FAIL. Step 3: implement. Step 4: pass. Step 5: Commit `feat(web): job panel drawer`.

### Task 8: Verify in the browser and review

- [ ] Step 1: `npm test` and `npm run typecheck` all green; `npm run build` succeeds.
- [ ] Step 2: Run dashboard + `npm run dev:web`; in the browser check light and dark, drag a card across columns (and back onto its own column: no toast), clear + Undo, clear + Restore, add application, (i) opens panel while card click does not, Esc and scrim close it, long-title card at narrow width (Review Focus #5), reduced motion.
- [ ] Step 3: Whole-branch review (superpowers:requesting-code-review); fix findings; commit.

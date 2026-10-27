# Outreach Loop and Operations Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Complete the outreach loop — reply capture, candidate profile, follow-ups, approval management, job/campaign/fit operations, MCP extras, state migration, and dashboard operations — while keeping every send behind a single-use approval.

**Architecture:** Extend the existing layers rather than adding a new one: pure domain functions (`followup`, `fit`, `timezone`), store methods on the locked `StateFile`, browser reads behind the `Browser` interface with pure HTML parsers, thin MCP tool modules, and dashboard routes that reuse the same validation as the tools. State moves to version 2 with an in-place migration.

**Tech Stack:** TypeScript, Node 22+, Zod, MCP SDK, Playwright, React 19 + Vite + Tailwind, Vitest.

**Spec:** `docs/superpowers/specs/2026-10-26-outreach-loop-and-ops-design.md`

## Global Constraints

- No send path may bypass `prepare_*` → approval → `send_*`.
- No background timers, watchers, or polling.
- New browser reads are read-only, paced, and return selector-failure artifacts.
- `STATE_BUSY` concurrency semantics and `0600` state permissions must survive.
- Existing tool names, response shapes, and error codes remain compatible.
- All new tests must run without network access.

## Review Focus

- A thread with no outbound message or a group thread must never be reported as a reply.
- A draft with no approval record must not vanish; only an expired approval hides it.
- Importing a v1 bundle must migrate it, and importing a future version must not overwrite current state.
- A timezone string that `Intl` rejects must fail validation, not silently fall back to the host zone.
- A per-campaign cap of 0 means unlimited, not "blocked" (unlike the global caps, where 0 blocks).

---

### Task 0: Repair the stale People table assertion

**Files:**
- Modify: `tests/web/tables.test.tsx:173-175`

**Interfaces:**
- Consumes: nothing.
- Produces: a green baseline.

- [ ] **Step 1: Update the matcher** to accept the current class list:

```ts
const names = [...html.matchAll(/<span class="[^"]*truncate[^"]*">([^<]*)<\/span>/g)].map((m) => m[1]);
```

- [ ] **Step 2: Run** `npx vitest run tests/web/tables.test.tsx` → PASS.
- [ ] **Step 3: Commit** `chore: repair legacy people table assertion`.

---

### Task 1: State v2 — profile, settings, approval cancel, job link, person verification

**Files:**
- Modify: `src/types.ts`, `src/config.ts`, `src/store/state.ts`, `src/store/repository.ts`, `src/errors.ts`
- Create: `src/store/migrate.ts`
- Test: `tests/store/migrate.test.ts`, `tests/store/variants-settings.test.ts`

**Interfaces:**
- Produces:
  - `type StateVersion = 2`
  - `interface CandidateProfile { headline: string; summary: string; skills: string[]; targetRoles: string[]; proofPoints: string[]; location?: string; links?: string[]; updatedAt: string }`
  - `Settings` gains `followUpAfterDays: number` (7), `timezone: string` (host zone), `maxInvitesPerCampaignPerDay: number` (0), `maxMessagesPerCampaignPerDay: number` (0).
  - `Approval.canceledAt?: string`; `Interaction.sentiment?`, `Interaction.stage?: 'follow_up'`; `Person.lastVerifiedAt?`, `Person.companyChangedAt?`; `StateDoc.version: 2`, `StateDoc.profile`.
  - `migrateState(raw: unknown, now: Date): StateDoc`
  - `Store.getProfile(): CandidateProfile | null`, `Store.saveProfile(input: Omit<CandidateProfile,'updatedAt'>): CandidateProfile`
  - `Store.cancelApproval(id: string): Approval`
  - `Store.setJobCampaign(jobId: string, campaignId: string): Job`
  - `Store.applyProfileRefresh(personId, raw: RawProfile, now: Date): { person: Person; companyChangedFrom: string | null }`
  - `Store.replaceAll(doc: StateDoc): void`

- [ ] **Step 1: Write failing migration tests.** Cover: v1 gains profile/settings/version; v2 passes through; version 99 throws `STATE_VERSION`; malformed shape throws `INVALID_INPUT`; a `.bak` file is written once.

```ts
it('migrates v1 to v2 with profile and new settings', () => {
  const doc = migrateState({ version: 1, campaigns: [], settings: { invitesPerDay: 4 } }, now);
  expect(doc.version).toBe(2);
  expect(doc.profile).toBeNull();
  expect(doc.settings.invitesPerDay).toBe(4);
  expect(doc.settings.followUpAfterDays).toBe(7);
});
```

- [ ] **Step 2: Implement `migrateState`.** Keep the existing per-collection defaults; add `profile` and settings merge. `StateFile.read()` calls it, and on a successful v1→v2 upgrade copies the original file to `${filePath}.v1.bak` (only if absent).
- [ ] **Step 3: Add store methods and tests.** `saveProfile` trims strings and stamps `updatedAt`; `cancelApproval` rejects used approvals with `APPROVAL_USED`; `applyProfileRefresh` keeps `companyChangedAt` only on a real change; `replaceAll` writes a timestamped `.bak-<iso>` first.
- [ ] **Step 4: Run** `npm test` and commit `feat(store): add state v2 profile and operational fields`.

---

### Task 2: Timezone-aware quiet hours and per-campaign caps

**Files:**
- Create: `src/domain/timezone.ts`
- Modify: `src/domain/pacing.ts`, `src/domain/validation.ts`, `src/tools/stats.ts`
- Test: `tests/domain/timezone.test.ts`, `tests/domain/pacing.test.ts`

**Interfaces:**
- Produces:
  - `hourInZone(now: Date, timeZone: string): number`
  - `assertTimeZone(tz: string): void` (throws `INVALID_INPUT`)
  - `evaluatePacing(kind, counter, settings, now, opts?: { campaignId?: string; campaignCounter?: CampaignCounter }): PacingDecision`
  - `CampaignCounter.countInteractions(type, since, campaignId): number`
  - `applySettingsPatch(current: Settings, patch: Partial<Settings>): Settings`

- [ ] **Step 1: Write failing tests.** `hourInZone(new Date('2026-10-26T02:00:00Z'), 'America/Vancouver') === 19` (PDT). Invalid zone throws. Quiet hours crossing midnight respects the zone. A campaign at its cap is refused; cap 0 is unlimited.
- [ ] **Step 2: Implement** `hourInZone` with `Intl.DateTimeFormat('en-US', { timeZone, hour: 'numeric', hour12: false }).formatToParts`; replace `now.getHours()` in `isQuietHours`.
- [ ] **Step 3: Add campaign counts.** Extend `Counter` with an optional `countCampaignInteractions`. `Store` implements it by filtering `interactions` on `campaignId`. `evaluatePacing` checks `maxInvitesPerCampaignPerDay` / `maxMessagesPerCampaignPerDay` only when `> 0`.
- [ ] **Step 4: Move settings validation** from `updateSettings` into `applySettingsPatch`, used by both the tool and the dashboard. Validate timezone and non-negative integers.
- [ ] **Step 5: Run tests; commit** `feat(domain): timezone quiet hours and per-campaign caps`.

---

### Task 3: Follow-up due state and expired-draft suppression

**Files:**
- Create: `src/domain/followup.ts`
- Modify: `src/domain/analytics.ts`, `src/shared/analytics-contract.ts`, `src/types.ts`
- Test: `tests/domain/followup.test.ts`, `tests/domain/today-clear.test.ts` (or `tests/web/today.test.tsx` for the rung)

**Interfaces:**
- Produces:
  - `type FollowUpReason = 'not_connected' | 'disabled' | 'no_message' | 'replied' | 'recent' | 'due'`
  - `followUpStatus(input: { person: Person; campaignId?: string; interactions: Interaction[]; settings: Settings; now: Date }): { due: boolean; dueAt: string | null; daysSinceLastMessage: number | null; reason: FollowUpReason }`
  - `RungKey` adds `'followups_due'`.
  - `todayRungs` omits `drafted_unsent` entries whose approval is expired.

- [ ] **Step 1: Write failing tests.** Not connected; no message; reply after send; 7 days exactly; 6 days; disabled (0); follow-up refresh resets the clock; expired approval hides a draft; a draft without an approval stays.
- [ ] **Step 2: Implement `followUpStatus`** using the interaction list filtered to the person (and campaign when given).
- [ ] **Step 3: Wire into `todayRungs`.** Compute one entry per due person/campaign, newest due first, label `Follow-ups due`. Exclude anyone already in `replied_awaiting`. Keep the rung non-clearable.
- [ ] **Step 4: Hide expired drafts.** In the `drafted` loop, `if (approval && approval.expiresAt <= now.toISOString()) continue;`.
- [ ] **Step 5: Run tests; commit** `feat(domain): follow-up due state and expired draft suppression`.

---

### Task 4: Job fit scoring, sentiment persistence, confidence labels

**Files:**
- Create: `src/domain/fit.ts`
- Modify: `src/domain/analytics.ts`, `src/shared/analytics-contract.ts`, `src/tools/stats.ts`
- Test: `tests/domain/fit.test.ts`, `tests/domain/analytics-scores.test.ts` (new rate cases), `tests/tools/stats.test.ts`

**Interfaces:**
- Produces:
  - `scoreJobFit(profile: CandidateProfile, job: Job, description?: string): { total: number; matchedSkills: string[]; missingSkills: string[]; titleMatches: string[]; locationMatch: boolean; partial: boolean; breakdown: { title: number; skills: number; location: number } }`
  - `RateGroup` gains `confidence: 'low' | 'medium' | 'good'`, `positive: number`, `neutral: number`, `negative: number`, `positiveRate: number`.
  - `logReply` persists `sentiment` and accepts `summary` as before.

- [ ] **Step 1: Write failing fit tests.** Full skill coverage scores higher than partial; title role match adds 40; no description sets `partial: true`; missing profile is handled by the caller.
- [ ] **Step 2: Implement `scoreJobFit`** with normalized token matching of `targetRoles` and `skills`.
- [ ] **Step 3: Persist sentiment.** `appendInteraction({ type:'reply_logged', ..., sentiment, text: summary })`.
- [ ] **Step 4: Add confidence + sentiment to `groupRates`.** Counts come from `reply_logged` interactions in each group; confidence: `<5 low`, `<20 medium`, else `good`.
- [ ] **Step 5: Run tests; commit** `feat(domain): job fit and reply outcome analytics`.

---

### Task 5: Browser reads — threads and job descriptions

**Files:**
- Modify: `src/browser/parsers.ts`, `src/browser/linkedin.ts`, `src/browser/adapter.ts`, `src/types.ts`
- Create: `tests/fixtures/thread.html`, `tests/fixtures/job-detail.html`
- Test: `tests/browser/parsers.test.ts`, `tests/browser/adapter-reads.test.ts`

**Interfaces:**
- Produces:
  - `interface ThreadMessage { direction: 'in' | 'out'; text: string; atText?: string }`
  - `parseThreadHtml(html: string): ThreadMessage[]`
  - `parseJobDetailHtml(html: string): { description: string }`
  - `Browser.readThread(slug: string, recipientName: string): Promise<ThreadMessage[]>`
  - `Browser.getJobDescription(url: string): Promise<{ description: string }>`

- [ ] **Step 1: Add fixtures and failing parser tests.** The thread fixture has two outbound and one inbound item using `msg-s-event-listitem--self` / `--other`; the job fixture has a description container with nested markup and entities.
- [ ] **Step 2: Implement parsers.** Split on list items, classify direction by class, strip tags and decode entities for text. Job detail extracts the first matching container (`#job-details`, `.jobs-description-content__text`, `.show-more-less-html__markup`) and returns trimmed text.
- [ ] **Step 3: Implement adapter reads.** `readThread` checks the session, navigates the profile, clicks `Message`, waits for the conversation bubble, parses `page.content()`, then clicks the close control if present. `getJobDescription` navigates the URL and parses. Both wrap with `withArtifacts`.
- [ ] **Step 4: Add adapter tests** with the fake session; assert the profile URL, that no send control is clicked, and the parsed messages. Run `npm test`; commit `feat(browser): read threads and job descriptions`.

---

### Task 6: MCP loop tools — profile, replies, follow-ups, approvals, batch

**Files:**
- Create: `src/tools/profile.ts`
- Modify: `src/tools/actions.ts`, `src/tools/discovery.ts`, `src/tools/stats.ts`, `src/index.ts`
- Test: `tests/tools/profile.test.ts`, `tests/tools/actions.test.ts`, `tests/tools/discovery.test.ts`, `tests/tools/approvals.test.ts`

**Interfaces:**
- Produces:
  - `saveMyProfile`, `getMyProfile`
  - `checkReplies(deps, { campaignId?, personId?, limit? })`
  - `prepareFollowUp(deps, { personId, campaignId?, text, variantId? })`
  - `listApprovals`, `cancelApproval`
  - `prepareConnectionRequests(deps, { requests })`
  - `getOutreachContext` now returns `profile` and `followUp`.
  - `sendMessage` rejects canceled approvals, reads `approval.payload.stage` and logs `stage: 'follow_up'`.

- [ ] **Step 1: Write failing tool tests.** Profile save/get round-trip and trimming; `check_replies` returns inbound-only messages and per-person failures; follow-up refuses when not due (`NOT_DUE`) and succeeds when due; canceled approval cannot send (`APPROVAL_CANCELED`); batch returns one approval per success and partial failures; context contains profile and follow-up.
- [ ] **Step 2: Implement profile tools** with Zod limits (summary ≤ 4000, ≤ 30 skills, each ≤ 60 chars).
- [ ] **Step 3: Implement reply scanning.** Select connected targets with a sent message, newest first, default limit 10; pace between reads; catch per-person errors.
- [ ] **Step 4: Implement follow-ups and approvals.** Extend `ApprovalPayload` with `stage?: 'follow_up'`.
- [ ] **Step 5: Implement batch prepare** (max 25) by reusing `prepareConnectionRequest` and catching `AppError` per item.
- [ ] **Step 6: Register everything; run tests; commit** `feat(mcp): reply, profile, follow-up, approval, and batch tools`.

---

### Task 7: MCP operations — jobs, fit, refresh, resolve, export/import

**Files:**
- Create: `src/tools/data.ts`
- Modify: `src/tools/jobs.ts`, `src/tools/discovery.ts`, `src/index.ts`
- Test: `tests/tools/jobs.test.ts`, `tests/tools/discovery.test.ts`, `tests/tools/data.test.ts`

**Interfaces:**
- Produces:
  - `createCampaignFromJob(deps, { jobId, fetchDescription?, jobDescription? })`
  - `scoreJobFitTool(deps, { jobId })`; `listJobs` adds `fit` when a profile exists.
  - `refreshPeople(deps, { campaignId?, personIds?, limit? })`
  - `resolveUnknown(deps, { personId, campaignId?, outcome, note? })`
  - `exportData(deps)`, `importData(deps, { data, mode })`

- [ ] **Step 1: Write failing tests.** Job→campaign is idempotent and links the job; fetch failure creates no campaign; fit requires a profile; refresh records a company change and per-person failures; resolve only accepts `unknown`; export/import round-trips and import rejects a future version.
- [ ] **Step 2: Implement job tools.** Fetch the JD via the adapter when requested; on failure rethrow `SELECTOR_FAILED`.
- [ ] **Step 3: Implement refresh and resolve.**
- [ ] **Step 4: Implement export/import** with `migrateState` and `Store.replaceAll`; `mode` must be `"replace"`.
- [ ] **Step 5: Run tests; commit** `feat(mcp): job, profile, refresh, resolve, and data tools`.

---

### Task 8: MCP prompt and resources

**Files:**
- Create: `src/mcp/extras.ts`
- Modify: `src/index.ts`
- Test: `tests/mcp/extras.test.ts`

**Interfaces:**
- Produces: `registerExtras(server, deps)` registering:
  - prompt `draft_outreach` (args: `personId`, `campaignId?`, `stage?`);
  - resources `linkedin-mcp://today`, `linkedin-mcp://approvals`, `linkedin-mcp://profile`.

- [ ] **Step 1: Write a failing registration test** using a fake server that records `registerPrompt`/`registerResource` calls, then reads each resource callback and parses JSON.
- [ ] **Step 2: Implement** with the drafting packet embedded in the prompt text and JSON resources computed from the store.
- [ ] **Step 3: Run tests; commit** `feat(mcp): add drafting prompt and local resources`.

---

### Task 9: Dashboard — expired drafts, follow-up rung, settings writes, analytics UI

**Files:**
- Modify: `src/dashboard/server.ts`, `src/dashboard/api.ts`, `src/shared/api-contract.ts`, `src/shared/analytics-contract.ts`, `src/web/views/Settings.tsx`, `src/web/views/Performance.tsx`, `src/web/views/Today.tsx`, `src/web/components/charts/GroupBars.tsx`
- Test: `tests/dashboard/api.test.ts`, `tests/dashboard/server.test.ts`, `tests/web/settings.test.tsx`, `tests/web/today.test.tsx`, `tests/web/performance.test.tsx`

**Interfaces:**
- Produces: `POST /api/settings` with the same `applySettingsPatch` validation; `SettingsPayload` includes new fields; `PerfPayload` rate groups include confidence/sentiment; an editable Settings form; a `followups_due` section; expired drafts absent.

- [ ] **Step 1: Write failing tests.** POST accepts a valid patch and returns it; invalid timezone returns 400; expired draft absent; follow-up rung present; rate group carries confidence.
- [ ] **Step 2: Implement the route** (token-gated, JSON body, 64KB cap) returning `settingsPayload`.
- [ ] **Step 3: Update the Settings view** with a form (caps, delays, note/message limits, quiet hours + timezone, follow-up days, per-campaign caps) and a save status.
- [ ] **Step 4: Update Performance** to render `n`/confidence and sentiment counts without changing the chart math.
- [ ] **Step 5: Run web tests + build; commit** `feat(dashboard): follow-up rung, settings writes, and richer rates`.

---

### Task 10: Documentation and full verification

**Files:**
- Modify: `README.md`

- [ ] **Step 1: Document** the new tools, settings, migration/backup, MCP prompt/resources, and dashboard behaviour (including expired drafts disappearing).
- [ ] **Step 2: Run** `npm test`, `npm run typecheck`, `npm run build`.
- [ ] **Step 3: Commit** `docs: document the completed outreach loop`.
- [ ] **Step 4: Push and open the PR** with a summary and test evidence.

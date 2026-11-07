# jobhunt All-in-One Package Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Ship one installable Claude Code plugin, `jobhunt`, that bundles the outreach MCP and dashboard, copies of the Proficiently skills and humanizer, an always-on local service, and enforced rules for humanizing text and logging submissions.

**Architecture:** The existing TypeScript MCP and dashboard stay the core. Phase 1 changes it (new `campaign_started` job status, discovered-job and submission tools, variant codes, a patient browser queue). Phase 2 adds a `jobhunt` command line tool that installs `npm run serve` as a systemd or launchd user service. Phase 3 adds the plugin: vendored skills renamed to jobhunt, a humanizer ledger checked by MCP tools, a Claude Code hook and the compile scripts, and the skill text that carries the flow.

**Tech Stack:** Node >= 22.13, TypeScript, vitest, `node:sqlite`, React (dashboard), zod, Claude Code plugin format (skills, hooks, marketplace).

**Spec:** `docs/superpowers/specs/2026-11-06-jobhunt-all-in-one-design.md`

## Global Constraints

- Node >= 22.13 (already required).
- Project, plugin, CLI, command namespace and data folder are all named `jobhunt`: `~/.jobhunt`, `/jobhunt:search`, `jobhunt service install`. No "proficiently" string remains in shipped skills except in `UPSTREAM.json` and license/credit text.
- New job status id is `campaign_started`, shown as "Campaign started", placed before Applied on the Board. State version becomes 4 and the upgrade takes a backup first.
- Variant codes: `M<n>` first_message, `F<n>` follow_up, `N<n>` connection_note. A code is never changed or reused.
- The agent never clicks submit and never ticks privacy or consent boxes. Messages and follow-ups send only after the user's approval. Connection requests stay without a note within the existing caps (10 a day, 40 a week).
- Humanizer means the full skill (all 25 patterns), never a partial pass.
- Browser queue wait defaults to 180000 ms (3 minutes). One headless Chromium, owned by the service.
- Service listens on 127.0.0.1 only: dashboard 8787, MCP 8788. Linux (systemd user) and macOS (launchd) only.
- Existing safety rules stay: single-use approvals, forbidden characters `[ ] < > { }`, pacing and quiet hours, one MCP and one Chromium at a time.

## Review Focus

1. The same job from Indeed and LinkedIn with different title casing, spacing, or location format must dedupe to one stored job (Task 3).
2. "Submitted" said twice, said for a job that is `skipped`, or for a job with no campaign must not create duplicates or crash (Task 4).
3. A behavioral answer just under the long-text threshold, and a long factual value (a street address), must behave as the documented threshold says, with a message that tells the agent how to proceed (Task 11).
4. A plugin update that changes the plugin folder path must be reported by `service status`, not leave a dead unit silently (Task 8).
5. Importing from a missing `~/.proficiently`, or into an existing `~/.jobhunt`, must never delete or overwrite (Task 15). A state file already at version 3 with a campaign job still `new` must backfill to `campaign_started` (Task 1).

---

## Phase 1: Core changes

### Task 1: `campaign_started` status and state version 4

**Files:**
- Modify: `src/types.ts:234` (JobStatus), `src/tools/jobs.ts:31` (JOB_STATUSES), `src/store/migrate.ts` (CURRENT_STATE_VERSION, backfill), `src/tools/jobs.ts:48` (createCampaignFromJob), `src/store/repository.ts:658` (addCampaignForJob)
- Modify: `src/web/lib/board.ts`, `src/web/views/Board.tsx`, `src/domain/analytics.ts`, `src/shared/analytics-contract.ts` (keep funnel stage list unchanged; only Board and filters change)
- Test: `tests/store/migrate.test.ts`, `tests/store/jobs.test.ts`, `tests/tools/jobs.test.ts`, `tests/web/board-logic.test.ts`, `tests/domain/` (analytics test file that covers the funnel)

**Interfaces:**
- Produces: `JobStatus` includes `'campaign_started'`; `BoardStage` includes `'campaign_started'` as the first entry of `STAGES` with name "Campaign started"; `CURRENT_STATE_VERSION = 4`.

- [ ] **Step 1: Write failing tests**
  - `migrate.test.ts` `'v3 to v4 moves jobs that have a campaign without appliedAt from new to campaign_started'`: input doc version 3 with a `new` job whose `campaignId` points to a campaign with no `appliedAt` → output status `campaign_started`, `history` gains `{status:'campaign_started'}`. A `new` job with no campaign stays `new`. An `applied` job is untouched. Output `version === 4`.
  - `jobs.test.ts` `'addCampaignForJob on a new job without appliedAt sets campaign_started'` and `'... on an applied job leaves status applied'`.
  - `tools/jobs.test.ts` `'createCampaignFromJob moves a new job to campaign_started'`.
  - `board-logic.test.ts` `'groupByStage puts campaign_started jobs in their own first column'` and `'nextStage(campaign_started) === applied'`.
  - Analytics test `'a campaign_started job is not counted as applied'`: KPI applied count and funnel applied stage ignore it.
  - A test that the version upgrade writes a backup first (extend `tests/store/backup.test.ts` using the existing backup helper).
- [ ] **Step 2: Run** `npx vitest run tests/store tests/tools/jobs.test.ts tests/web/board-logic.test.ts tests/domain` and see them fail.
- [ ] **Step 3: Implement.** Add the status everywhere statuses are enumerated (`grep -rn "phone_screen" src` finds them). `migrateState` backfills as above when `version < 4`. Set `status = 'campaign_started'` inside the store methods when the job is `new` and the resulting campaign has no `appliedAt`; push the history entry like `setJobStatus` does. Board: add the stage, a filter option labelled "Campaign started", and let dragging a card between it and Applied call the existing status write.
- [ ] **Step 4: Run** the same command plus `npm run typecheck`. Expected: PASS.
- [ ] **Step 5: Commit** `feat: campaign_started job status and state v4`.

### Task 2: Variant codes

**Files:**
- Create: `src/domain/variants.ts`
- Modify: `src/types.ts:165` (Variant), `src/store/repository.ts:829` (saveVariant), `src/store/migrate.ts` (backfill, same v3 to v4 step), `src/tools/actions.ts:262` and every other place a `variantId` is accepted (`grep -rn "variantId" src`), `src/domain/analytics.ts` variant labels, `src/web` variants list in Settings and the Insights variant labels
- Test: `tests/store/variants-settings.test.ts`, `tests/domain/variants.test.ts`, `tests/tools/actions.test.ts`, `tests/store/migrate.test.ts`, a web test for the Settings variants list

**Interfaces:**
- Produces: `Variant.code: string`; `resolveVariantId(store: Store, ref: string): string` (accepts an id or a case-insensitive code, throws `NOT_FOUND` with hint "Call list_variants for valid codes."); `codePrefix(stage: VariantStage): 'N' | 'M' | 'F'`.

- [ ] **Step 1: Write failing tests**
  - `saveVariant` assigns `M1`, then `M2` for first_message; `F1` for follow_up; `N1` for connection_note.
  - Updating an existing variant keeps its code even if its stage changes? Decision: stage change keeps the old code (codes never change). Assert that.
  - `resolveVariantId(store, 'm2')` returns the id of M2; an unknown ref throws `NOT_FOUND`.
  - `prepare_message` with `variantId: 'M2'` stores the real id on the approval.
  - Migration: variants without `code` get codes in array order per stage.
  - Insights variant label renders `M1 · <name>`; Settings list shows the code.
- [ ] **Step 2: Run** the listed test files; expect FAIL.
- [ ] **Step 3: Implement.** Next number is max existing numeric suffix for that prefix plus one. Replace the direct id lookups with `resolveVariantId`. Keep `name` as the label.
- [ ] **Step 4: Run** tests and `npm run typecheck`; expect PASS.
- [ ] **Step 5: Commit** `feat: short variant codes M, F, N`.

### Task 3: `save_discovered_job`

**Files:**
- Modify: `src/store/repository.ts` (new method near `addAppliedJob`), `src/tools/jobs.ts` (new tool)
- Test: `tests/store/jobs.test.ts`, `tests/tools/jobs.test.ts`

**Interfaces:**
- Produces:
  ```ts
  type DiscoverySource = 'indeed' | 'linkedin' | 'hiringcafe' | 'other';
  Store.upsertDiscoveredJob(input: { source: DiscoverySource; title: string; company: string; location?: string; workplaceType?: WorkplaceType; url?: string; postedAt?: string }): { job: Job; created: boolean }
  ```
  MCP tool `save_discovered_job` (same fields, returns `{ job, created }`). Status of a created job is `new`. Never changes the status of an existing job.

- [ ] **Step 1: Write failing tests**
  - Creates a `new` job with `postingId` starting `discovered:`.
  - `'Senior IT Admin '` at `'Acme Corp.'` in `'Edmonton, AB'` from indeed, then `'senior it admin'` at `'acme corp'` in `'Edmonton, Alberta'` from hiringcafe returns `created: false` and the same id (match on normalized company + title, with location compared by first comma-separated token).
  - Same `url` with different title text also matches.
  - An existing `applied` job stays `applied` when rediscovered.
  - A job found by `search_jobs` (LinkedIn postingId) matches a discovered copy of it.
  - Empty company or title throws `INVALID_INPUT`.
- [ ] **Step 2: Run** `npx vitest run tests/store/jobs.test.ts tests/tools/jobs.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** with a private `normalizeKey(s: string): string` (lowercase, strip punctuation, collapse spaces). Register the tool beside `add_applied_job` with a description that says it is for jobs found outside `search_jobs` and is safe to call repeatedly.
- [ ] **Step 4: Run** the same command; expect PASS.
- [ ] **Step 5: Commit** `feat: save_discovered_job with cross-source dedupe`.

### Task 4: `record_submission`

**Files:**
- Modify: `src/store/repository.ts`, `src/tools/jobs.ts`
- Test: `tests/store/jobs.test.ts`, `tests/tools/jobs.test.ts`

**Interfaces:**
- Consumes: `addCampaignForJob`, `setJobStatus`, `updateCampaign` (existing; `appliedAt` is in `UpdateCampaignPatch`).
- Produces: `Store.recordSubmission(jobId: string, opts?: { appliedAt?: string }): { job: Job; campaign: Campaign; alreadyRecorded: boolean }` and MCP tool `record_submission({ jobId, appliedAt? })`.

Behavior: job `new` or `campaign_started` → set `applied` (history entry), ensure a campaign exists (create via `addCampaignForJob` with `appliedAt`), set the campaign's `appliedAt` if unset. Job already `applied` or later → no change, `alreadyRecorded: true`. Job `skipped` → `INVALID_INPUT` "restore it first".

- [ ] **Step 1: Write failing tests**: from `new` (creates campaign, status applied, `alreadyRecorded: false`); from `campaign_started` (reuses the campaign, sets `appliedAt`, no second campaign); second call returns `alreadyRecorded: true` and `campaigns.length` unchanged; `skipped` throws; unknown id throws `NOT_FOUND`; `appliedAt` normalization uses the existing `normalizeAppliedAt` rules.
- [ ] **Step 2: Run** the two test files; expect FAIL.
- [ ] **Step 3: Implement** in one `this.update` transaction so a crash cannot leave a half-recorded job.
- [ ] **Step 4: Run** the same command; expect PASS.
- [ ] **Step 5: Commit** `feat: idempotent record_submission`.

### Task 5: Patient browser queue

**Files:**
- Modify: `src/runtime/browser-mutex.ts`, `src/config.ts` (`browserWaitMs`, env `LINKEDIN_MCP_BROWSER_WAIT_MS`, `DEFAULT_BROWSER_WAIT_MS = 180_000`), `src/runtime/activate.ts:91` (pass `waitMs` from config), `src/tools/runtime.ts` (`mcp_status` payload), the dashboard status payload in `src/dashboard/api.ts` and `src/shared/api-contract.ts`, and the status strip in `src/web`
- Test: `tests/runtime/` (browser mutex test file), `tests/tools/runtime-tools.test.ts`, `tests/config.test.ts`

**Interfaces:**
- Produces: `BrowserMutex.snapshot(): { holding: string | null; waiting: { label: string; priority: BrowserPriority }[] }`; `mcp_status` gains `browserQueue: { holding: string | null; waiting: number }`; `BROWSER_BUSY` message becomes ``browser busy: queued behind "<label>" (position <n>) and waited <seconds>s`` with the same hint.

- [ ] **Step 1: Write failing tests**: default `waitMs` is 180000 when built from config; with a fake timer a second request waits 25 s (more than the old 20 s) and then runs; `snapshot()` lists holder and waiters in grant order (interactive before routine); a timed-out waiter's error names the holder and a position; `mcp_status` includes `browserQueue`; `LINKEDIN_MCP_BROWSER_WAIT_MS=1000` overrides.
- [ ] **Step 2: Run** `npx vitest run tests/runtime tests/tools/runtime-tools.test.ts tests/config.test.ts`; expect FAIL.
- [ ] **Step 3: Implement.** The spec says "adjustable in settings"; this plan uses the config env var because the mutex is built before the store is read. Flag this in the final handoff.
- [ ] **Step 4: Run** the same command plus `npm run typecheck`; expect PASS.
- [ ] **Step 5: Commit** `feat: patient browser queue with visible status`.

---

## Phase 2: Always-on service and command line tool

### Task 6: CLI skeleton and `doctor`

**Files:**
- Create: `src/cli/main.ts`, `src/cli/io.ts`, `src/cli/doctor.ts`, `src/cli-main.ts` (executable entry)
- Modify: `package.json` (`"bin": { "jobhunt": "dist/cli-main.js" }`, script `"jobhunt": "tsx src/cli-main.ts"`), `src/errors.ts` untouched
- Test: `tests/cli/main.test.ts`, `tests/cli/doctor.test.ts`

**Interfaces:**
- Produces: `interface CliIo { out(line: string): void; err(line: string): void; env: Record<string, string | undefined>; home: string; platform: NodeJS.Platform; run(cmd: string, args: string[]): Promise<{ code: number; stdout: string; stderr: string }> }`; `runCli(argv: string[], io: CliIo): Promise<number>` (exit code); `runDoctor(io: CliIo): Promise<{ checks: { name: string; ok: boolean; detail: string }[] }>`. Later tasks register subcommands in a table `commands: Record<string, (args: string[], io: CliIo) => Promise<number>>`.

- [ ] **Step 1: Write failing tests**: `runCli(['nope'], io)` returns 2 and prints usage listing `service`, `open`, `doctor`, `bootstrap`, `login`, `humanize`, `hook`, `import-proficiently`; `doctor` reports Node version ok/not ok against `>=22.13`, `pdflatex` found or not (via `io.run('which', ['pdflatex'])`), service installed or not, and never throws when a command is missing.
- [ ] **Step 2: Run** `npx vitest run tests/cli`; expect FAIL.
- [ ] **Step 3: Implement** with no CLI framework; plain argv dispatch.
- [ ] **Step 4: Run** the same command; expect PASS.
- [ ] **Step 5: Commit** `feat: jobhunt CLI skeleton and doctor`.

### Task 7: Service unit files

**Files:**
- Create: `src/cli/service-units.ts`
- Test: `tests/cli/service-units.test.ts`

**Interfaces:**
- Produces:
  ```ts
  interface ServiceSpec { nodePath: string; entry: string; workingDir: string; env: Record<string, string>; logPath: string }
  renderSystemdUnit(spec: ServiceSpec): string
  renderLaunchdPlist(spec: ServiceSpec): string
  servicePaths(platform: 'linux' | 'darwin', home: string): { unitPath: string; label: string }
  ```
  Label/unit name: `jobhunt` (`~/.config/systemd/user/jobhunt.service`, `~/Library/LaunchAgents/com.jobhunt.service.plist`).

- [ ] **Step 1: Write failing tests**: systemd output contains `ExecStart=<nodePath> <entry>`, `Restart=on-failure`, `RestartSec=5`, `WantedBy=default.target`, each env as `Environment="K=V"`; plist is valid XML with `KeepAlive`, `RunAtLoad`, `StandardOutPath`; paths with spaces are quoted correctly; env values containing `"` or `&` are escaped.
- [ ] **Step 2: Run** `npx vitest run tests/cli/service-units.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** as pure string builders.
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat: systemd and launchd unit renderers`.

### Task 8: Service manager and `jobhunt service` / `open`

**Files:**
- Create: `src/cli/service.ts`, `src/cli/dashboard-url.ts`
- Modify: `src/cli/main.ts` (register `service`, `open`)
- Test: `tests/cli/service.test.ts`, `tests/cli/dashboard-url.test.ts`

**Interfaces:**
- Consumes: `renderSystemdUnit`, `renderLaunchdPlist`, `servicePaths`, `CliIo`.
- Produces: `class ServiceManager { constructor(opts: { platform: 'linux' | 'darwin'; home: string; io: CliIo; spec: ServiceSpec }); install(): Promise<void>; start(): Promise<void>; stop(): Promise<void>; restart(): Promise<void>; uninstall(): Promise<void>; status(): Promise<{ installed: boolean; running: boolean; pathMatches: boolean; detail: string }>; logs(lines: number): Promise<string> }`; `dashboardUrl(dataDir: string, port?: number): string | null` (reads `<dataDir>/dashboard-token`, returns `http://127.0.0.1:<port>/?t=<token>` or null if no token yet).

`install` writes the unit, then on Linux runs `systemctl --user daemon-reload` and `systemctl --user enable --now jobhunt`, and prints a note about `loginctl enable-linger $USER` when linger is off. On macOS it runs `launchctl bootstrap gui/<uid> <plist>`. `status().pathMatches` is false when the unit's `ExecStart` entry differs from the current `spec.entry` (plugin updated); `detail` then says "run `jobhunt service install` again".

- [ ] **Step 1: Write failing tests** with a fake `io.run` recorder: install on linux issues the expected systemctl calls in order and writes the unit file under a temp `home`; install twice is idempotent; uninstall removes the file and disables; `status` returns `pathMatches: false` after the spec entry changes; macOS path issues launchctl calls; unsupported platform (`win32`) throws a clear error; `dashboardUrl` returns null without a token and the right URL with one; `jobhunt open` prints the URL and calls `xdg-open` / `open` through `io.run`.
- [ ] **Step 2: Run** `npx vitest run tests/cli/service.test.ts tests/cli/dashboard-url.test.ts`; expect FAIL.
- [ ] **Step 3: Implement.** The entry is `dist/serve.js` resolved relative to the CLI file; `workingDir` is the package root.
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat: jobhunt service and open commands`.

### Task 9: Bootstrap, login, and Claude Code registration

**Files:**
- Create: `src/cli/bootstrap.ts`, `src/cli/register.ts`
- Modify: `src/cli/main.ts` (register `bootstrap`, `login`, `register`)
- Test: `tests/cli/bootstrap.test.ts`, `tests/cli/register.test.ts`

**Interfaces:**
- Consumes: `loadOrCreateClientTokens`, `clientsPath` from `src/http/clients.ts`; `ServiceManager`.
- Produces: `runBootstrap(io: CliIo, pluginRoot: string): Promise<number>` (runs `npm ci` if `node_modules` is missing, `npm run build` if `dist/serve.js` is missing, `npx playwright install chromium`); `registerWithClaudeCode(io: CliIo, opts: { dataDir: string; port?: number }): Promise<{ added: boolean; reusedExisting: boolean }>`; `jobhunt login` runs `tsx src/login.ts` / `dist/login.js` headed.

`registerWithClaudeCode` creates or reads the `claude` client token, then runs `claude mcp add --transport http --scope user jobhunt http://127.0.0.1:<port>/mcp --header "Authorization: Bearer <token>"`. If `claude mcp list` already shows a `jobhunt` or `linkedin-outreach` entry pointing at the local port it reports `reusedExisting: true` and adds nothing. If something already answers on the MCP port (`mcp_status` over HTTP) setup must not install a second service; `registerWithClaudeCode` returns `reusedExisting: true` in that case.

- [ ] **Step 1: Write failing tests**: bootstrap skips steps whose output exists; registration builds the exact `claude mcp add` args above; token never appears in `io.out` (print `Bearer ****`); an existing entry is not re-added; a port already in use is reported as `reusedExisting`.
- [ ] **Step 2: Run** `npx vitest run tests/cli/bootstrap.test.ts tests/cli/register.test.ts`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat: bootstrap, login and Claude Code registration`.

---

## Phase 3: Plugin, enforcement and skills

### Task 10: Humanizer ledger and MCP gate

**Files:**
- Create: `src/humanize/ledger.ts`, `src/humanize/gate.ts`
- Modify: `src/config.ts` (`jobhuntDir` from `JOBHUNT_DIR` or `~/.jobhunt`; `requireHumanizer` default true, env `JOBHUNT_REQUIRE_HUMANIZER=0` disables), `src/errors.ts` (add `'HUMANIZER_REQUIRED'`), `src/tools/actions.ts` (`prepare_message`, `prepare_follow_up`), `src/tools/stats.ts` or `src/tools/profile.ts` (register `record_humanized`), test deps builders under `tests/` that must set `requireHumanizer: false`
- Modify: `src/cli/main.ts` (`humanize record <file>`, `humanize check <file>`, `humanize register-source <file...>`)
- Test: `tests/humanize/ledger.test.ts`, `tests/tools/actions.test.ts`, `tests/cli/humanize.test.ts`

**Interfaces:**
- Produces:
  ```ts
  normalizeText(text: string): string                       // trim, collapse whitespace, unify quotes
  hashText(text: string): string                            // sha256 hex of normalizeText
  recordHumanized(dir: string, texts: string[], opts?: { skippedByUser?: { reason: string } }): void
  registerSource(dir: string, fileContent: string): void    // an unedited resume variant counts as already fine
  isHumanized(dir: string, text: string): boolean            // true if recorded (full pass or user skip) or registered source
  assertHumanized(deps: { config: { jobhuntDir: string; requireHumanizer: boolean } }, text: string): void  // throws AppError('HUMANIZER_REQUIRED', ..., hint)
  ```
  Ledger file `<dir>/humanized.json`, atomic write (temp file then rename). MCP tool `record_humanized({ texts: string[], skippedByUser?: { reason: string } })`. The `HUMANIZER_REQUIRED` hint says: "Run the full humanizer skill on this text, then call record_humanized with the final text."

- [ ] **Step 1: Write failing tests**: normalization makes text differing only in whitespace or curly vs straight quotes hash the same; `isHumanized` is false before and true after `recordHumanized`; a skip with a reason is accepted and stored with the reason; `registerSource` makes identical content pass; `prepare_message` with unrecorded text throws `HUMANIZER_REQUIRED` and records nothing; after `record_humanized` it passes; `requireHumanizer: false` bypasses; a corrupt ledger file is treated as empty and not overwritten until the next record; concurrent `recordHumanized` calls do not lose entries.
- [ ] **Step 2: Run** `npx vitest run tests/humanize tests/tools/actions.test.ts tests/cli/humanize.test.ts`; expect FAIL.
- [ ] **Step 3: Implement.** Existing test fixtures that call `prepare_message` set `requireHumanizer: false` in their config stub; the new tests turn it on.
- [ ] **Step 4: Run** `npx vitest run` (whole suite) and `npm run typecheck`; expect PASS.
- [ ] **Step 5: Commit** `feat: humanizer ledger and gate on outreach messages`.

### Task 11: Form-fill hook

**Files:**
- Create: `src/hook/form-gate.ts`, `hooks/hooks.json`
- Modify: `src/cli/main.ts` (`hook form-gate` reads the hook JSON from stdin)
- Test: `tests/hook/form-gate.test.ts`

**Interfaces:**
- Consumes: `isHumanized`.
- Produces: `LONG_TEXT_WORDS = 20`; `decideFormGate(input: { tool_name: string; tool_input: Record<string, unknown> }, jobhuntDir: string): { allow: true } | { allow: false; message: string }`. The hook script exits 2 with the message on stderr when blocked, 0 otherwise.

Rule: only for tool names matching `mcp__claude-in-chrome__form_input`; take the text value from `tool_input` (confirm the field name against that tool's schema with ToolSearch when implementing; fall back to scanning string values); block when the value has at least 20 words and `isHumanized` is false. Message: "This answer is 20+ words and has not been through humanizer. Run the full humanizer skill on all open-ended answers for this job together, call `record_humanized` once, then fill it in. If the user told you to skip humanizer, call `record_humanized` with skippedByUser." `hooks/hooks.json` registers a `PreToolUse` matcher for that tool running `node ${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js hook form-gate`.

- [ ] **Step 1: Write failing tests**: a 19-word value passes unrecorded; a 20-word value is blocked unrecorded and passes once recorded; a name, an email and a street address (long but under 20 words) pass; other tools pass; malformed hook input allows (never blocks the user's browser on a hook bug) but writes a warning to stderr; `hooks.json` parses and its command string includes `form-gate`.
- [ ] **Step 2: Run** `npx vitest run tests/hook`; expect FAIL.
- [ ] **Step 3: Implement.** Known gap, to be listed in the README: text typed through `javascript_tool` is not inspected.
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat: hook gating long form answers on humanizer`.

### Task 12: Vendor upstream skills

**Files:**
- Create: `skills/` (copies of the upstream Proficiently skills and `shared/`, plus `skills/humanizer`), `skills/UPSTREAM.json`, `LICENSES/proficiently-claude-skills-MIT.txt`, `LICENSES/humanizer-MIT.txt`, `scripts/vendor-upstream.ts`
- Test: `tests/plugin/vendor.test.ts`

**Interfaces:**
- Produces: `UPSTREAM.json` shape `{ "proficiently": { "repo": "https://github.com/proficientlyjobs/proficiently-claude-skills", "commit": "<sha>" }, "humanizer": { "repo": "https://github.com/blader/humanizer", "commit": "<sha>" } }`. `scripts/vendor-upstream.ts [--update]` clones each upstream into a fresh temp directory, copies files, and records the commit. With `--update` it never overwrites: it writes `upstream-<name>.patch` (diff between the recorded commit and the new one) for the owner to apply with `git apply --3way`.

Copy plan: `job-search` becomes `skills/search`; `setup`, `tailor-resume`, `cover-letter`, `apply`, `network-scan`, `jobsearch-telegram` keep their names; `shared/` keeps its place beside them; humanizer goes to `skills/humanizer`. Keep each upstream copyright line.

- [ ] **Step 1: Write failing tests** in `tests/plugin/vendor.test.ts`: every skill directory has a `SKILL.md` with `name` and `description` frontmatter; both license files exist and contain "MIT License"; `UPSTREAM.json` has 40-character hex commits for both entries; no file under `skills/` contains the string `.proficiently` or `proficiently:` (this fails until Task 13 renames them, so mark that assertion as the Task 13 test and keep this task's tests to the first three).
- [ ] **Step 2: Run** `npx vitest run tests/plugin/vendor.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** `scripts/vendor-upstream.ts`, run it once in a scratch directory outside the repo (never run interpreters from inside the cloned upstream), and commit the copies.
- [ ] **Step 4: Run** the test; expect PASS.
- [ ] **Step 5: Commit** `chore: vendor Proficiently skills and humanizer`.

### Task 13: Rename to jobhunt

**Files:**
- Modify: every file under `skills/` that mentions `.proficiently`, `/proficiently:` or the plugin name (13 files mention the data folder; confirm with `grep -rl proficiently skills`), including `skills/shared/references/data-directory.md` (resolution order becomes cwd `.jobhunt/`, then `~/.jobhunt/`; setup tells users to run `/jobhunt:setup`)
- Test: `tests/plugin/rename.test.ts`

- [ ] **Step 1: Write failing tests**: no file under `skills/` contains `.proficiently` or `proficiently:`; `data-directory.md` mentions `~/.jobhunt/`; credits still name the upstream project in `LICENSES/` and `README` only.
- [ ] **Step 2: Run** `npx vitest run tests/plugin/rename.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** the rename with a scripted replace followed by reading the changed lines; fix prose that mentions "Proficiently" as a product name to say jobhunt.
- [ ] **Step 4: Run** `npx vitest run tests/plugin`; expect PASS.
- [ ] **Step 5: Commit** `refactor: rename packaged skills and data folder to jobhunt`.

### Task 14: Plugin manifest, marketplace, packaging

**Files:**
- Create: `.claude-plugin/plugin.json`, `.claude-plugin/marketplace.json`
- Modify: `package.json` (`name: "jobhunt"`, `files`), `.gitignore` if `dist` must be built on install
- Test: `tests/plugin/manifest.test.ts`

**Interfaces:**
- `plugin.json`: `{ "name": "jobhunt", "description": ..., "version": "1.0.0", "license": "MIT" }`. `marketplace.json` lists one plugin `jobhunt` with `source: "./"`. Hooks come from `hooks/hooks.json` (Task 11). The outreach MCP is registered by `jobhunt register` (Task 9), not by the plugin, because it is an HTTP service the user installs.

- [ ] **Step 1: Write failing tests**: both JSON files parse; plugin name is `jobhunt`; marketplace references that name; `hooks/hooks.json` exists; every skill folder is discoverable (has `SKILL.md`); `package.json` has a `bin.jobhunt` entry and Node `>=22.13`.
- [ ] **Step 2: Run** `npx vitest run tests/plugin/manifest.test.ts`; expect FAIL.
- [ ] **Step 3: Implement.** Verify against the current Claude Code plugin documentation that `source: "./"`, `${CLAUDE_PLUGIN_ROOT}` and the hooks file location are correct before finalizing; fix the files and the test if the format differs.
- [ ] **Step 4: Run** the test and `npm run build`; expect PASS and `dist/cli-main.js` present.
- [ ] **Step 5: Commit** `feat: jobhunt plugin manifest and marketplace`.

### Task 15: Import from `~/.proficiently`

**Files:**
- Create: `src/cli/import-proficiently.ts`
- Modify: `src/cli/main.ts`
- Test: `tests/cli/import-proficiently.test.ts`

**Interfaces:**
- Produces: `importProficiently(io: CliIo, opts: { from?: string; to?: string }): Promise<{ copied: string[]; skipped: string[] }>`. Defaults `from = ~/.proficiently`, `to = ~/.jobhunt`. Copies files recursively; skips any destination file that already exists; never deletes; never writes to `from`. Prints what was copied and skipped.

- [ ] **Step 1: Write failing tests** in a temp home: copies `profile.md`, `preferences.md`, `job-history.md`, `jobs/**`, `resume/**`; an existing destination file is skipped and left intact; missing source prints a clear message and returns empty lists with exit code 0; source files are byte-identical afterwards; a symlink in the source is skipped.
- [ ] **Step 2: Run** `npx vitest run tests/cli/import-proficiently.test.ts`; expect FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run**; expect PASS.
- [ ] **Step 5: Commit** `feat: import existing proficiently data into jobhunt`.

### Task 16: Compile and document gates

**Files:**
- Modify: the vendored resume and cover letter scripts under `skills/tailor-resume/scripts/` and `skills/cover-letter/scripts/` (read them first; add one pre-compile call each), `skills/tailor-resume/SKILL.md`, `skills/cover-letter/SKILL.md`
- Test: `tests/plugin/gates.test.ts`

**Interfaces:**
- Consumes: `jobhunt humanize check <file>` (exit 0 when `isHumanized` or the file matches a registered source, exit 1 with the ledger hint otherwise) and `jobhunt humanize register-source <file...>`.

Rules to encode in the skills: setup registers every resume variant as a source; the tailoring skill picks the closest variant, edits prose, runs the full humanizer on the edited prose, records it with `jobhunt humanize record <file>`, then compiles; the cover letter skill keeps the body in its own file, humanizes that body once, records it, and only then fills placeholders (name, company, role) into the base letter, which does not need a second pass; compile scripts refuse with exit 1 if the check fails.

- [ ] **Step 1: Write failing tests**: each compile script text contains the `humanize check` call before the compiler call (assert order by index); both `SKILL.md` files state "full humanizer" and "once"; the cover letter skill says placeholders are filled after the body is recorded.
- [ ] **Step 2: Run** `npx vitest run tests/plugin/gates.test.ts`; expect FAIL.
- [ ] **Step 3: Implement** the script and skill edits.
- [ ] **Step 4: Run** `npx vitest run tests/plugin`; expect PASS.
- [ ] **Step 5: Commit** `feat: humanizer checks before resume and cover letter compile`.

### Task 17: Flow skills (search, campaign, apply rules, submitted, setup)

**Files:**
- Modify: `skills/search/SKILL.md`, `skills/apply/SKILL.md`, `skills/setup/SKILL.md`
- Create: `skills/campaign/SKILL.md`, `skills/submitted/SKILL.md`
- Test: `tests/plugin/flow.test.ts`

**Required content** (each bullet gets an assertion by phrase in the test):
- `search`: one request may name several titles and locations; sources are the Indeed connector, the Indeed "Jobs for you" feed and hiring.cafe in Claude in Chrome, and LinkedIn `search_jobs`; only available sources run and the final message lists every skipped source with its reason; results are saved with `save_discovered_job`, dropped if in `job-history.md`, scored with `score_job_fit` (passing the description when known), ranked by score and the user's preference order, each row showing source and score; then ask apply now, campaign first, or skip per job.
- `campaign`: campaign-first calls `create_campaign_from_job` (passing `jobDescription` for non-LinkedIn sources), which moves the job to `campaign_started`, then prepares and sends connection requests without a note within the caps.
- `apply`: fixed rules block: never click submit; never tick privacy or consent boxes; parallel applications; a blocked job is parked and revisited after the others reach review; own tabs only; humanize resume edits, cover letter body and all open-ended answers once each, never facts or placeholders.
- `submitted`: runs when the user says a job is submitted; calls `record_submission`, then (for jobs that had no campaign) starts the campaign and sends connection requests within caps, reports first-degree connections, leaves messages as drafts for approval; says nothing was duplicated when `alreadyRecorded` is true.
- `setup`: runs inline when `~/.jobhunt` is missing; asks for the resume variants folder and optional base cover letter and runs `jobhunt humanize register-source`; interview, preferences and answer bank; `save_my_profile`; runs `jobhunt doctor`, checks the Indeed connector, LinkedIn session (`auth_status`) and Claude in Chrome and reports gaps without stopping; runs `jobhunt bootstrap`, `jobhunt login`, `jobhunt service install`, `jobhunt register`, then prints the dashboard address from `jobhunt open`; offers `jobhunt import-proficiently` when `~/.proficiently` exists.

- [ ] **Step 1: Write failing tests** asserting each bullet's key phrases and that skill descriptions let "search for X jobs" route to `search`.
- [ ] **Step 2: Run** `npx vitest run tests/plugin/flow.test.ts`; expect FAIL.
- [ ] **Step 3: Write the skill text.**
- [ ] **Step 4: Run** `npx vitest run tests/plugin`; expect PASS.
- [ ] **Step 5: Commit** `feat: jobhunt flow skills`.

### Task 18: Docs and end-to-end check

**Files:**
- Modify: `README.md` (install, first run, service commands, variant codes, humanizer scope and known gap, platforms), `docs/connect/claude.md` (local service path)
- Create: `docs/jobhunt-smoke-checklist.md`

- [ ] **Step 1:** Write the README sections and the manual checklist: install from the marketplace on a clean user, say "search for X jobs", pick one apply-now and one campaign-first, confirm the Board column, say "submitted" twice, reboot and open the dashboard, kill the service and watch it return, ask two sessions for LinkedIn actions at once.
- [ ] **Step 2: Run** the whole suite `npx vitest run` and `npm run typecheck`; expect PASS.
- [ ] **Step 3: Commit** `docs: jobhunt install, service and smoke checklist`.

---

## Self-review

- **Spec coverage:** one install (Tasks 12, 14), search and sources (17), scoring (17, uses existing `score_job_fit`), two paths and the Board stage (1, 3, 17), automatic logging on "submitted" with the double-add guard (4, 17), humanizer scope, depth and enforcement (10, 11, 16, 17), LaTeX variants and base letter (16, 17), variant codes (2), persistent service and one-command setup (6 to 9), one browser and patient queue (5), naming and import (13, 15), apply rules (17). Not covered by a task: scheduled daily routines and Windows, both out of scope by the spec.
- **Decisions to confirm at handoff:** the wait setting is an env var, not a state setting (Task 5); the long-text rule is 20 words (Task 11); `javascript_tool` typing is not inspected (Task 11); the unit points at the plugin folder and `service status` reports when that moves (Task 8).
- **Types:** `campaign_started`, `Variant.code`, `resolveVariantId`, `upsertDiscoveredJob`, `recordSubmission`, `BrowserMutex.snapshot`, `CliIo`, `ServiceSpec`, `ServiceManager`, `isHumanized`, `assertHumanized` are named identically wherever they appear above.

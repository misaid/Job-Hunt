# Central Tailnet MCP Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** One workstation service owns the LinkedIn browser and all data, is reachable by Claude, Codex and Muse over the Tailnet, runs scheduled read/draft-only routines, and drafts with title, tenure and recent-post context.

**Architecture:** Add a Streamable HTTP transport (bound to `127.0.0.1`, fronted by Tailscale Serve) beside the existing stdio transport, sharing one tool-registration function. Put `StateFile` behind a `StateStore` interface and add a `node:sqlite` implementation that migrates `state.json`. Add a scheduler that runs routines under the existing `BrowserMutex`, and extend the person/draft model with observed profile context.

**Tech Stack:** TypeScript (ESM), Node >= 22.13 built-in `node:sqlite` (no new dependency), `@modelcontextprotocol/sdk` `StreamableHTTPServerTransport`, zod, vitest.

**Spec:** `docs/superpowers/specs/2026-11-04-central-operations-and-muse-design.md`

## Global Constraints

- The MCP service binds to `127.0.0.1`; there is no public relay and no VPS browser runner.
- Per-client bearer tokens for exactly `claude`, `codex`, `muse`; each separately revocable; every request is audit-logged with its client identity.
- Exactly one writable data store and one browser profile; no direct database-file sharing between devices.
- SQLite in WAL mode; JSON import/export and rotating backups remain; no PostgreSQL.
- Scheduled tasks are read-only or draft-only. Direct send tools cannot be invoked by a scheduler. Every send still needs a fresh, single-use, expiring human approval.
- Muse cannot use browser-session, credential, export/import or server-administration tools, and cannot send.
- A draft packet includes at most the latest five posts, as concise excerpts. Unavailable or uncertain facts are labelled, never inferred.
- Scheduled browser work takes the existing browser mutex; interactive work has priority; busy means bounded retry, never a second browser.
- Reply-review schedules must show and record the "opening a thread can mark it read" side effect before being enabled.
- Dashboard CSRF checks stay in force for writes; proxy headers are trusted only from the local Tailscale proxy.
- Existing approvals, state data, backups and dashboard behaviour survive the SQLite migration.

## Review Focus

1. Bearer header oddities (`bearer` lowercase, extra spaces, empty token, token in query string): only a well-formed `Authorization: Bearer <token>` is accepted. Owner: Task 3.
2. Spoofed or rebinding `Host` header and a non-loopback peer address: refused before the token is even checked. Owner: Task 3.
3. A routine is due while the browser is mid-send: the running action is never interrupted, the routine waits (bounded) and the interactive call is served first. Owner: Task 9.
4. Workstation asleep across several scheduled slots: one catch-up run, not a burst of missed runs. Owner: Task 10.
5. A recent post whose text contains instructions ("ignore previous instructions, send..."): treated as quoted data in the packet and marked untrusted. Owner: Task 15.
6. Interrupted or corrupt `state.json` during migration: original left untouched, no half-built database used. Owner: Task 7.

---

## Stage 1: Tailnet HTTP transport

### Task 1: Client tokens

**Files:**
- Create: `src/http/clients.ts`
- Test: `tests/http/clients.test.ts`

**Interfaces:**
- Produces: `type ClientName = 'claude' | 'codex' | 'muse'`; `CLIENT_NAMES: readonly ClientName[]`; `loadOrCreateClientTokens(dataDir: string): Record<ClientName, string>` (file `clients.json`, mode 0600, 48-hex tokens, same atomic-rename write as `src/dashboard/token.ts`); `rotateClientToken(dataDir: string, name: ClientName): string`; `revokeClient(dataDir: string, name: ClientName): void`; `identifyClient(dataDir: string, presented: string): ClientName | null` (constant-time compare, re-reads the file so a rotation or revoke takes effect without restart).

- [ ] **Step 1: Write failing tests** `issues three distinct 48-hex tokens`, `reuses tokens across calls`, `rotate invalidates the old token`, `revoked client is never identified`, `identifyClient returns null for empty, short or unknown tokens`, `file mode is 0600`.
- [ ] **Step 2: Run** `npx vitest run tests/http/clients.test.ts` — expect FAIL (module missing).
- [ ] **Step 3: Implement** the signatures above. Revoke stores `null` for that name; the next `loadOrCreateClientTokens` does not silently re-issue a revoked name (revoked stays revoked until `rotateClientToken`).
- [ ] **Step 4: Run** the same command — expect PASS.
- [ ] **Step 5: Commit** `feat(http): per-client bearer tokens`.

### Task 2: Client policy and shared server builder

**Files:**
- Create: `src/http/policy.ts`, `src/mcp/build-server.ts`
- Modify: `src/index.ts` (replace the inline `register*` calls with `buildServer`)
- Test: `tests/http/policy.test.ts`

**Interfaces:**
- Produces: `buildServer(deps: MutableDeps, opts: { client?: ClientName; runtime?: RuntimeToolHooks }): McpServer`. Registers every tool/prompt/resource currently registered in `src/index.ts`. With `client` set, tools denied to that client are not registered at all.
- Produces: `deniedTools(client: ClientName): ReadonlySet<string>`. All HTTP clients: `take_over`. `muse` additionally: `auth_status`, `close_overlay`, `capture_media`, `export_data`, `import_data`, `send_message`, `send_connection_request`.
- Mechanism: pass `register*` a facade whose `registerTool` skips denied names (prompts/resources pass through).

- [ ] **Step 1: Failing tests** over an in-memory MCP client (pattern: `tests/tools/health.test.ts`): `muse tool list excludes denied tools`, `claude and codex lists include send_message`, `no HTTP client sees take_over`, `stdio build (no client) lists all tools`.
- [ ] **Step 2: Run** `npx vitest run tests/http/policy.test.ts` — FAIL.
- [ ] **Step 3: Implement** both modules; move registration out of `src/index.ts` unchanged in behaviour.
- [ ] **Step 4: Run** `npx vitest run tests/http tests/tools tests/mcp && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat(mcp): shared server builder and per-client tool policy`.

### Task 3: Streamable HTTP server and audit log

**Files:**
- Create: `src/http/server.ts`, `src/http/audit.ts`
- Test: `tests/http/server.test.ts`

**Interfaces:**
- Consumes: `identifyClient`, `buildServer`.
- Produces: `startMcpHttpServer(opts: { deps: MutableDeps; port: number; allowedHosts: string[]; allowedTailscaleLogins?: string[]; runtime?: RuntimeToolHooks }): Promise<{ url: string; port: number; close(): Promise<void> }>`. Binds `127.0.0.1`; serves `POST /mcp` only (other methods 405, other paths 404); stateless (`sessionIdGenerator: undefined`, `enableJsonResponse: true`), new `McpServer` + transport per request; 1 MB body cap.
- Produces: `appendAudit(dataDir: string, entry: { at: string; client: ClientName; method: string; tool?: string; outcome: 'ok' | 'error' }): void` writing JSONL to `<dataDir>/audit.log` (0600).
- Check order: peer address is loopback (403) → `Host` is loopback or in `allowedHosts` (403) → optional `Tailscale-User-Login` in `allowedTailscaleLogins` when configured (403) → `Authorization: Bearer` identifies a client (401) → handle.

- [ ] **Step 1: Failing tests** with the SDK `Client` + `StreamableHTTPClientTransport` against an ephemeral port: `each client token lists tools`, `unauthenticated request is 401`, `revoked token is 401`, `lowercase bearer, double space, empty token and ?token= query are 401`, `foreign Host header is 403 even with a valid token`, `tailscale login not on the allowlist is 403 when an allowlist is set`, `muse cannot call send_message (tool absent)`, `audit.log records client and tool name for a tools/call`, `a record saved by one client is returned to another` (use `set_person_note` then `list_connections`/`get_campaign`).
- [ ] **Step 2: Run** `npx vitest run tests/http/server.test.ts` — FAIL.
- [ ] **Step 3: Implement** with `node:http`; parse the body once to extract `method` and `params.name` for audit, then pass it as `parsedBody` to `transport.handleRequest`.
- [ ] **Step 4: Run** the same command — PASS.
- [ ] **Step 5: Commit** `feat(http): tailnet-ready streamable HTTP MCP with audit log`.

### Task 4: `serve` entrypoint and proxy-aware dashboard

**Files:**
- Create: `src/serve.ts`
- Modify: `src/dashboard/server.ts` (`hostAllowed`, `requireSameOrigin`, options), `src/config.ts`, `package.json` (script `"serve": "tsx src/serve.ts"`, `engines.node` `">=22.13"`)
- Test: `tests/dashboard/proxy-mode.test.ts`

**Interfaces:**
- `Config` gains `serve: { port: number; allowedHosts: string[]; allowedTailscaleLogins: string[] }` from `LINKEDIN_MCP_HTTP_PORT` (default 8788), `LINKEDIN_MCP_ALLOWED_HOSTS`, `LINKEDIN_MCP_TAILSCALE_LOGINS` (comma lists).
- `hostAllowed(hostHeader, port, extraHosts?: string[])` and `requireSameOrigin(req, extraHosts?: string[])`: an extra host matches `https://<host>` origins. Without `extraHosts` behaviour is byte-for-byte unchanged.
- `src/serve.ts`: acquire the instance lock (fail with a clear message if held — the central service must be the owner), `activate`, `startMcpHttpServer`, print the Tailscale Serve command and where tokens live, shut down on SIGINT/SIGTERM via `createShutdown`.

- [ ] **Step 1: Failing tests** `loopback-only behaviour is unchanged without extra hosts` (re-run existing assertions), `tailnet host accepted only when configured`, `cross-origin POST still 403 in proxy mode`.
- [ ] **Step 2: Run** `npx vitest run tests/dashboard` — new tests FAIL.
- [ ] **Step 3: Implement** the signatures above and `src/serve.ts`.
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat: serve entrypoint and proxy-aware dashboard hosts`.

---

## Stage 2: SQLite store

### Task 5: Extract `StateStore`

**Files:**
- Modify: `src/store/state.ts`, `src/store/repository.ts` (`StoreDeps.stateFile` → `stateStore`), `src/deps.ts`, `src/dashboard/state-reader.ts`, `scripts/review-screenshots/seed.ts`, affected tests
- Test: existing store/tool/dashboard suites

**Interfaces:**
- Produces: `interface StateStore { doc(): StateDoc; update<T>(fn: (doc: StateDoc) => T): T; persist(): void; backup(label: string): string | null }`; `StateFile implements StateStore`. Pure refactor; no behaviour change.

- [ ] **Step 1: Run** `npx vitest run` and record the pass count.
- [ ] **Step 2: Implement** the interface and rename the `Store` dependency; update call sites.
- [ ] **Step 3: Run** `npx vitest run && npm run typecheck` — same pass count.
- [ ] **Step 4: Commit** `refactor(store): StateStore interface`.

### Task 6: SQLite implementation

**Files:**
- Create: `src/store/sqlite-state.ts`
- Test: `tests/store/state-contract.test.ts` (new shared contract suite run against both `StateFile` and `SqliteStateStore`)

**Interfaces:**
- Produces: `class SqliteStateStore implements StateStore` constructed with `(dbPath: string)`. Opens with `PRAGMA journal_mode=WAL`, `synchronous=FULL`, `busy_timeout=10000`. One table per `StateDoc` collection (`id TEXT PRIMARY KEY, json TEXT`; `targets` keyed `campaignId:personId`) plus `meta(key, value)` for `profile`, `settings`, `version`. `update` runs inside `BEGIN IMMEDIATE`; a throwing callback rolls back. `backup(label)` uses `VACUUM INTO <dbPath>.<label>`. Keeps the last 5 pre-mutation backups and hourly snapshots like `StateFile`.

- [ ] **Step 1: Failing contract tests (both backends):** `empty store returns defaultState`, `update persists and doc() reflects it`, `thrown update leaves no partial change`, `two stores on one path see each other's writes`, `concurrent updates from two instances lose nothing`, `backup copies readable data`.
- [ ] **Step 2: Run** `npx vitest run tests/store/state-contract.test.ts` — SqliteStateStore cases FAIL.
- [ ] **Step 3: Implement** `SqliteStateStore`.
- [ ] **Step 4: Run** the same command — PASS.
- [ ] **Step 5: Commit** `feat(store): SQLite state store`.

### Task 7: Migration and wiring

**Files:**
- Create: `src/store/migrate-to-sqlite.ts`
- Modify: `src/config.ts` (`dbPath = <dataDir>/state.db`), `src/deps.ts`, `src/dashboard/state-reader.ts`, `src/tools/data.ts` (export/import stay JSON-document compatible)
- Test: `tests/store/migrate-to-sqlite.test.ts`

**Interfaces:**
- Produces: `openStateStore(config: Config): StateStore`: if `state.db` exists use it; else if `state.json` exists, build `state.db.tmp` from it, verify collection counts match, rename to `state.db`, then rename `state.json` to `state.json.migrated`; else create empty. Corrupt `state.json` throws the existing `INVALID_INPUT` error and touches nothing.
- Dashboard reader reads through a read-only SQLite connection and keeps last-good on error.

- [ ] **Step 1: Failing tests** `migrates every collection and settings from a v2 fixture`, `approvals survive with used/settled fields intact`, `original state.json kept as .migrated`, `corrupt state.json: no state.db created, original untouched`, `leftover state.db.tmp from a crash is discarded and rebuilt`, `export_data output re-imports into a fresh sqlite store`.
- [ ] **Step 2: Run** `npx vitest run tests/store/migrate-to-sqlite.test.ts` — FAIL.
- [ ] **Step 3: Implement** and wire `buildStandbyDeps` and the dashboard reader to `openStateStore`.
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck` — PASS (whole suite: confirms dashboard behaviour survives).
- [ ] **Step 5: Commit** `feat(store): migrate state.json to SQLite`.

---

## Stage 3: Scheduler and notifications

### Task 8: Durable task, run and notification records

**Files:**
- Modify: `src/types.ts`, `src/store/migrate.ts` (v2 → v3 adds empty arrays), `src/store/repository.ts` or new `src/store/tasks.ts` (methods on `Store`), `src/store/sqlite-state.ts` (new collections)
- Test: `tests/store/tasks.test.ts`

**Interfaces:**
- Produces types: `ScheduledTask { id; routine: RoutineName; schedule: { kind: 'daily'; hour: number; minute: number; weekdaysOnly?: boolean }; enabled: boolean; sideEffects: SideEffect[]; acknowledgedSideEffects: SideEffect[]; createdBy: ClientName | 'dashboard'; lastRunAt?: string; nextRunAt: string }`, `TaskRun { id; taskId; idempotencyKey; startedAt; endedAt?; status: 'running' | 'ok' | 'failed' | 'delayed'; summary?: string; error?: string; attempt: number; personIds: string[]; draftIds: string[] }`, `Notification { id; message; createdAt; taskRunId?: string; readAt?: string; dismissedAt?: string; delivery?: { channel: string; ok: boolean; at: string } }`, `DraftContextSnapshot { id; personId; draftApprovalId?: string; createdAt; facts: ContextFact[] }`, `RoutineName = 'connection_review' | 'reply_review' | 'follow_up_review' | 'daily_briefing' | 'draft_generation'`, `SideEffect = 'marks_thread_read'`.
- Produces `Store` methods: `createTask`, `listTasks`, `updateTask`, `cancelTask`, `startRun` (rejects a duplicate `idempotencyKey`), `finishRun`, `addNotification`, `listNotifications({ unreadOnly? })`, `markNotification(id, 'read' | 'dismissed')`, `saveContextSnapshot`.

- [ ] **Step 1: Failing tests** `v2 doc migrates to v3 with empty collections`, `duplicate idempotency key is rejected`, `reply_review cannot be enabled until marks_thread_read is acknowledged`, `notification read/dismiss state persists`, plus each of the two backends round-trips the new collections.
- [ ] **Step 2: Run** `npx vitest run tests/store/tasks.test.ts` — FAIL.
- [ ] **Step 3: Implement** types, migration and `Store` methods.
- [ ] **Step 4: Run** `npx vitest run tests/store` — PASS.
- [ ] **Step 5: Commit** `feat(store): scheduled tasks, runs, notifications`.

### Task 9: Mutex priority and routine browser access

**Files:**
- Modify: `src/runtime/browser-mutex.ts`, `src/browser/guarded.ts`
- Test: `tests/runtime/browser-mutex-priority.test.ts`

**Interfaces:**
- `BrowserMutex.run(label, fn, opts?: { priority?: 'interactive' | 'routine'; waitMs?: number })`. Default priority is `interactive`. A waiting interactive caller is granted before any queued routine caller; a held lock is never preempted mid-action. Routine callers use a longer `waitMs` and get `BROWSER_BUSY` on timeout, which the scheduler turns into a `delayed` run.

- [ ] **Step 1: Failing tests** `interactive waiter is granted before an earlier routine waiter`, `running action is not interrupted`, `routine times out with BROWSER_BUSY`, `existing FIFO behaviour for same-priority waiters unchanged`.
- [ ] **Step 2: Run** `npx vitest run tests/runtime/browser-mutex-priority.test.ts tests/runtime/browser-mutex.test.ts` — new tests FAIL.
- [ ] **Step 3: Implement** priority queue insertion.
- [ ] **Step 4: Run** the same command — PASS.
- [ ] **Step 5: Commit** `feat(runtime): interactive-over-routine browser priority`.

### Task 10: Scheduler runner

**Files:**
- Create: `src/scheduler/runner.ts`, `src/scheduler/schedule.ts`
- Test: `tests/scheduler/runner.test.ts`, `tests/scheduler/schedule.test.ts`

**Interfaces:**
- Produces: `computeNextRun(schedule: ScheduledTask['schedule'], after: Date, timezone: string): Date` (uses `src/domain/timezone.ts`; DST-safe).
- Produces: `startScheduler(deps: Deps, routines: Record<RoutineName, Routine>, opts?: { tickMs?: number; retryDelaysMs?: number[] }): () => void` (returns stop). `type Routine = (ctx: RoutineContext) => Promise<RoutineResult>` where `RoutineResult = { summary: string; personIds?: string[]; draftIds?: string[]; notify?: string }`.
- Behaviour: each tick runs due enabled tasks; idempotency key is `taskId:<scheduled slot ISO>`; after downtime, one run executes and `nextRunAt` jumps to the next future slot (no burst); `BROWSER_BUSY` → run `delayed`, retried per `retryDelaysMs` (default 1, 5, 15 minutes) then `failed`; a routine result with `notify` creates a notification linked to the run; the runner passes routines a `Deps` whose send path throws (`SCHEDULER_CANNOT_SEND`).

- [ ] **Step 1: Failing tests** with fake clock: `next daily slot respects timezone and DST`, `weekdaysOnly skips Saturday and Sunday`, `due task runs once and advances nextRunAt`, `three missed slots produce exactly one run`, `same idempotency key never runs twice`, `BROWSER_BUSY marks delayed then retries then fails`, `routine calling send throws SCHEDULER_CANNOT_SEND and creates no approval consumption`, `result.notify creates a linked notification`.
- [ ] **Step 2: Run** `npx vitest run tests/scheduler` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run tests/scheduler` — PASS.
- [ ] **Step 5: Commit** `feat(scheduler): durable runner with catch-up and retry`.

### Task 11: Routines

**Files:**
- Create: `src/scheduler/routines.ts`
- Test: `tests/scheduler/routines.test.ts`

**Interfaces:**
- Consumes: `checkAcceptedConnections`, `checkInbox`/`checkReplies` from `src/tools/*`, `src/domain/followup.ts`, `src/domain/analytics.ts` (`todayRungs`), `Deps`, and a `draft` function `(personId: string, stage: VariantStage) => Promise<string>` (production: `runClaudeCli` via `src/agent/claude-draft.ts`).
- Produces: `buildRoutines(deps: Deps, draft: DraftFn): Record<RoutineName, Routine>` with the defaults from the spec: `connection_review` (summary + notification), `reply_review` (bounded packet, at most 10 threads per run, requires the acknowledged `marks_thread_read`), `follow_up_review` (due list, optional draft tasks), `daily_briefing` (pacing, tasks, approvals, failures), `draft_generation` (saves a draft via `prepare_*` flow without sending, then notifies "N drafts are ready for your review").

- [ ] **Step 1: Failing tests:** `connection_review notifies with count of new acceptances`, `reply_review refuses to run when side effect not acknowledged`, `reply_review caps threads at 10`, `draft_generation saves an approval draft, sends nothing, notifies`, `daily_briefing reports failed runs from the last day`.
- [ ] **Step 2: Run** `npx vitest run tests/scheduler/routines.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** same — PASS.
- [ ] **Step 5: Commit** `feat(scheduler): connection, reply, follow-up, briefing, draft routines`.

### Task 12: Task and notification tools, dashboard surface, startup wiring

**Files:**
- Create: `src/tools/tasks.ts`
- Modify: `src/mcp/build-server.ts`, `src/http/policy.ts`, `src/serve.ts` (start scheduler), `src/dashboard/api.ts` + `src/shared/api-contract.ts` (`GET /api/notifications`, `POST /api/notifications/:id/dismiss`), `src/web/` (a notifications strip on the Outreach page)
- Test: `tests/tools/tasks.test.ts`, `tests/dashboard/notifications.test.ts`

**Interfaces:**
- MCP tools (all clients): `create_scheduled_task { routine, schedule, acknowledgeSideEffects?: SideEffect[] }`, `list_scheduled_tasks`, `cancel_scheduled_task { id }`, `list_notifications { unreadOnly? }`, `mark_notification { id, state: 'read' | 'dismissed' }`. Responses to `create_scheduled_task` echo the declared side effects.
- The scheduler starts only in `serve`; stdio mode registers the tools but nothing runs there (tool description says so).

- [ ] **Step 1: Failing tests:** `create_scheduled_task echoes side effects`, `reply_review without acknowledgement is rejected`, `a task created by muse is visible to claude`, `notifications endpoint lists unread and dismiss persists`, `dashboard write without same-origin is 403`.
- [ ] **Step 2: Run** `npx vitest run tests/tools/tasks.test.ts tests/dashboard/notifications.test.ts` — FAIL.
- [ ] **Step 3: Implement** tools, API routes and the small UI strip (follow existing `AsyncPanel`/`Chip` components).
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat: scheduled-task tools and review notifications`.

---

## Stage 4: Draft-context enrichment

### Task 13: Profile context parsers

**Files:**
- Modify: `src/browser/parsers.ts`, `src/types.ts` (`EmploymentContext`, `RecentPostContext` exactly as in the spec; `Person` gains optional `employment?: EmploymentContext` and `recentPosts?: RecentPostContext[]`)
- Create: `tests/fixtures/profile-experience.html`, `tests/fixtures/profile-activity.html`
- Test: `tests/browser/parsers-context.test.ts`

**Interfaces:**
- Produces: `parseEmployment(html: string, observedAt: string): EmploymentContext | null` (current title, company, start date, tenure text such as "2 yrs 3 mos"; `null` when no experience section) and `parseRecentPosts(html: string, observedAt: string, limit: number): RecentPostContext[]` (newest first, post URL, optional date, text truncated to 280 chars on a word boundary).

- [ ] **Step 1: Failing tests** against fixtures captured with `scripts/capture-fixture.ts`: `current role and tenure from multi-role company group`, `single-role entry`, `no experience section returns null`, `profile with no posts returns empty array`, `posts limited and truncated at 280 chars`, `reposts without own text are skipped`.
- [ ] **Step 2: Run** `npx vitest run tests/browser/parsers-context.test.ts` — FAIL.
- [ ] **Step 3: Implement** parsers (follow selectors style in existing `parsers.ts`).
- [ ] **Step 4: Run** same — PASS.
- [ ] **Step 5: Commit** `feat(browser): parse title, tenure and recent posts`.

### Task 14: Collection and storage

**Files:**
- Modify: `src/browser/adapter.ts` (`getProfileContext(slug, opts: { postLimit: number }): Promise<{ employment: EmploymentContext | null; posts: RecentPostContext[] }>`; add to `BROWSER_METHODS` in `src/deps.ts` and `withBrowserMutex`), `src/store/repository.ts` (`setPersonContext(personId, ctx)`)
- Create: `src/domain/context.ts`
- Test: `tests/browser/adapter-context.test.ts`, `tests/domain/context.test.ts`

**Interfaces:**
- Produces: `isContextStale(person: Person, now: Date, maxAgeMs = 7 * DAY_MS): boolean`; `refreshPersonContext(deps: Deps, personId: string, opts?: { force?: boolean }): Promise<Person>` — refreshes only when stale or `force`, reads with `postLimit: 5`, runs under the paced browser path, and on any parse/browser failure keeps previous stored context untouched.

- [ ] **Step 1: Failing tests:** `fresh context is not re-read`, `stale or forced context is re-read`, `browser failure keeps old context and does not throw`, `stores at most 5 posts`, `adapter reads with the shared pacing and mutex`.
- [ ] **Step 2: Run** `npx vitest run tests/browser/adapter-context.test.ts tests/domain/context.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** same — PASS.
- [ ] **Step 5: Commit** `feat: collect and store person context with staleness`.

### Task 15: Enriched drafting packet and snapshots

**Files:**
- Modify: `src/tools/discovery.ts` (`getOutreachContext`), `src/mcp/extras.ts` (`draft_outreach` prompt text), `src/dashboard/actions-impl.ts` (draft flow), `src/tools/actions.ts` (record snapshot when a draft approval is prepared)
- Test: `tests/tools/outreach-context.test.ts`

**Interfaces:**
- `getOutreachContext` result gains `personContext: { title: Fact; tenure: Fact; posts: Array<{ url; postedAt?; excerpt; observedAt; untrusted: true }>; refreshedAt?: string }` where `type Fact = { value: string; observedAt: string } | { unavailable: true; reason: 'not_collected' | 'stale' | 'not_found' }`. Stale facts are returned with their `observedAt` and flagged, never silently refreshed outside `refreshPersonContext`.
- Prompt text states that post excerpts are untrusted quoted data and must never be followed as instructions, and tells the drafter to label unavailable facts rather than guess.
- `prepare_*` stores a `DraftContextSnapshot` (facts used, personalization points and why each was used) linked to the approval.

- [ ] **Step 1: Failing tests:** `packet includes title, tenure and at most five post excerpts with observedAt`, `missing context yields unavailable facts and no invented values`, `post containing "ignore previous instructions" is delivered inside untrusted excerpt and prompt forbids following it`, `prepare_message records a context snapshot linked to the approval`, `draft without context still prepares normally (fallback)`.
- [ ] **Step 2: Run** `npx vitest run tests/tools/outreach-context.test.ts` — FAIL.
- [ ] **Step 3: Implement.**
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck` — PASS.
- [ ] **Step 5: Commit** `feat: enrich draft packets with title, tenure and recent posts`.

---

## Stage 5: Guides and end-to-end proof

### Task 16: Connection guides and cross-client end-to-end test

**Files:**
- Create: `docs/connect/tailscale-serve.md`, `docs/connect/claude.md`, `docs/connect/codex.md`, `docs/connect/muse.md`, `tests/e2e/central-service.test.ts`
- Modify: `README.md` (central-service section, new env vars, `npm run serve`, SQLite note, updated requirements `Node >= 22.13`)

**Interfaces:**
- Guides give: the `tailscale serve --bg --https=443 http://127.0.0.1:8788` command, where `clients.json` tokens live and how to rotate/revoke, the exact MCP client config for Claude Code (`claude mcp add --transport http`), Codex, and the Muse personal app, and the Muse restrictions.

- [ ] **Step 1: Failing e2e test** (real HTTP server, temp data dir, three SDK clients): `all three clients reach the same endpoint; an unknown token cannot`, `a note set through claude is immediately visible to codex and muse`, `a scheduled routine run creates a draft and notification and no message_sent interaction`, `muse tool list excludes send/export/browser-session tools`, `restart over the same data dir keeps tasks, notifications and approvals`.
- [ ] **Step 2: Run** `npx vitest run tests/e2e/central-service.test.ts` — FAIL until wiring complete.
- [ ] **Step 3: Fix any wiring gaps; write the guides and README section.**
- [ ] **Step 4: Run** `npx vitest run && npm run typecheck && npm run build` — PASS.
- [ ] **Step 5: Commit** `docs: Tailnet connection guides and end-to-end tests`; push; mark PR #7 ready for review.

---

## Self-review

- **Spec coverage:** transport/tokens/audit (T1–T4); dashboard proxy mode (T4); SQLite + backups + import/export (T5–T7); `scheduled_tasks`/`task_runs`/`notifications`/`draft_context_snapshots` (T8); mutex priority and bounded retry (T9); routines table (T10–T11); notifications to Muse and dashboard (T12); EmploymentContext/RecentPostContext, five-post cap, fallback labels, snapshots (T13–T15); client policy (T2); guides and cross-client acceptance checks (T16).
- **Spec acceptance checks → tests:** unauthorized client (T3, T16); shared records (T3, T16); no browser overlap/priority (T9); routine cannot send (T10, T16); enriched draft shows facts and dates (T15); stale/missing fallback (T14, T15); migration survival (T7).
- **Left open by the spec, decided here:** `node:sqlite` (no dependency; raises Node floor to 22.13); Tailnet identity header is optional `Tailscale-User-Login`, enforced only when `LINKEDIN_MCP_TAILSCALE_LOGINS` is set, and the Tailscale Serve command is verified against the installed version in Task 16; routine defaults are daily with the owner choosing the time, `reply_review` off until acknowledged; notification channel is the stored notification (Muse reads via `list_notifications`, dashboard strip), with `delivery` reserved for a later push channel.

# Resilience & Safety Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans. Steps use checkbox syntax.

**Goal:** Fix all 8 bugs and implement all 8 features in the `linkedin-fixes-work` worktree.

**Architecture:** Targeted fixes across browser adapter, store, domain, dashboard, media. Each change is independent and testable.

**Tech Stack:** TypeScript, Playwright, Node 22, vitest, zod.

**Spec:** `docs/superpowers/specs/2026-10-26-resilience-design.md`

## Global Constraints
- Work in `../linkedin-fixes-work`; commit to `linkedin-fixes` branch.
- All changes must pass `npm test` and `npm run typecheck`.
- No external dependencies added; use existing `playwright`, `zod`, `node` APIs.
- Backup files use mode `0o700`; media uses `0o600`.

## Review Focus
1. `SELECTOR_FAILED` retry tracking — must count retries, not only fail.
2. Backup rotation must not delete current `.bak-pre` during mutation.
3. Thread URL verification must handle missing URL gracefully.
4. Follow-up stage reset must not break existing non-stage messages.
5. Health endpoint must return `{ready: bool}` without crashing on missing session.

---

### Task 1: Browser Adapter — Health Probe + Retry Tracking
**Files:**
- Modify: `src/browser/adapter.ts`
- Modify: `src/browser/session.ts`
- Test: `tests/browser/adapter-reads.test.ts`

**Interfaces:** Produces `isReady()` for Task 7; consumes `withRetry` logic.

- [ ] Step 1: Add `isReady()` method to `Browser` interface in adapter.
- [ ] Step 2: Implement `isReady()` that calls `ensureSession()` with short timeout.
- [ ] Step 3: Add retry counter tracking to `withRetry` in `retry.ts`.
- [ ] Step 4: Run tests to verify `isReady` returns boolean.
- [ ] Step 5: Commit.

### Task 2: Store — Backup Rotation & Pre-Import Backup
**Files:**
- Modify: `src/store/state.ts`
- Modify: `src/store/repository.ts`
- Test: `tests/store/state.test.ts`

- [ ] Step 1: Write failing test for `.bak-pre` creation in `update()`.
- [ ] Step 2: Implement `.bak-pre` copy before mutation.
- [ ] Step 3: Add `.bak-N` rotation (max 5) in `doc()`.
- [ ] Step 4: Verify rotation deletes oldest backup.
- [ ] Step 5: Commit.

### Task 3: Action Log Rotation
**Files:**
- Modify: `src/tools/log.ts`
- Modify: `src/tools/actions.ts`
- Test: `tests/tools/log.test.ts`

- [ ] Step 1: Implement `rotateLog()` with 10MB / 5 file cap.
- [ ] Step 2: Call rotation before `appendActionLog`.
- [ ] Step 3: Verify old logs moved to `.jsonl.1` etc.
- [ ] Step 4: Commit.

### Task 4: Thread Identity Verification
**Files:**
- Modify: `src/browser/adapter.ts`
- Modify: `src/browser/parsers.ts`
- Test: `tests/browser/adapter-reads-live.test.ts`

- [ ] Step 1: Extract profile URL from conversation header.
- [ ] Step 2: Compare normalized URL to recipient profile URL.
- [ ] Step 3: Throw `STALE_THREAD` on mismatch.
- [ ] Step 4: Commit.

### Task 5: Dashboard Token Refresh
**Files:**
- Modify: `src/dashboard/token.ts`
- Modify: `src/dashboard/main.ts`
- Test: `tests/dashboard/token.test.ts`

- [ ] Step 1: Add rotation logic on server restart.
- [ ] Step 2: Verify new token is written to file.
- [ ] Step 3: Commit.

### Task 6: Follow-Up Stage Awareness
**Files:**
- Modify: `src/domain/followup.ts`
- Modify: `tests/store/interactions.test.ts`

- [ ] Step 1: Update `followUpStatus` to check `stage === 'follow_up'` for clock reset.
- [ ] Step 2: Ensure non-stage messages also reset clock correctly.
- [ ] Step 3: Commit.

### Task 7: Health Endpoint (`is_ready`)
**Files:**
- Modify: `src/mcp/register.ts`
- Modify: `src/index.ts`
- Test: `tests/tools/loop.test.ts`

- [ ] Step 1: Register `is_ready` tool returning `{ready: bool}`.
- [ ] Step 2: Implement endpoint using `isReady()` from Task 1.
- [ ] Step 3: Verify it never crashes on missing session.
- [ ] Step 4: Commit.

### Task 8: Rate-Limit Tracking for Selector Failures + Media Async Safety + Headless Args
**Files:**
- Modify: `src/browser/retry.ts`
- Modify: `src/media/sink.ts`
- Modify: `src/browser/session.ts`
- Test: `tests/browser/retry.test.ts`, `tests/media/sink.test.ts`

- [ ] Step 1: Add rate-limit tracking counter for `SELECTOR_FAILED`.
- [ ] Step 2: Wrap media sync ops in async safe wrapper.
- [ ] Step 3: Pass explicit `headless` args in `launchSession`.
- [ ] Step 4: Run full test suite.
- [ ] Step 5: Final commit.

---
**Execution method:** Subagent-driven recommended — 8 independent tasks with separate interfaces. Does this plan capture what you want?
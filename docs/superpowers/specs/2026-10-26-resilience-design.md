# LinkedIn MCP Resilience & Safety Design

Worktree: `linkedin-fixes-work`
Path: `docs/superpowers/specs/2026-10-26-resilience-design.md`

## Scope
All bugs (HIGH, MEDIUM, LOW) + all 8 features.

### Bugs Fixed
1. HIGH — Selector failure has no recovery/backoff; add health check + retry tracking.
2. HIGH — `replaceAll` has no pre-import backup; add `.bak-pre` copy.
3. HIGH — Action log `.jsonl` unbounded; add rotation (max 10MB / 5 files).
4. MEDIUM — `readThread` identity weak; add profile URL verification.
5. MEDIUM — Dashboard token has no refresh; add rotation on restart.
6. MEDIUM — Follow-up ignores stage; respect `stage === 'follow_up'` in clock reset.
7. LOW — `media/sink` sync file ops in async; wrap in async try.
8. LOW — `headless` boolean ambiguity; pass explicit args.

### Features (1–8)
1. Selector-change detection / fallback parser health endpoint.
2. State file auto-backup rotation (`.bak-N`, max 5).
3. Action log rotation/truncation.
4. Thread identity verification (profile URL match).
5. Dashboard token refresh mechanism.
6. Follow-up stage awareness in `followUpStatus`.
7. Health/readiness probe endpoint (`is_ready`).
8. Rate-limit tracking for `SELECTOR_FAILED`.

## Design Sections
- Browser adapter: add `withRetry` for selectors; `is_ready` endpoint.
- Store: backup rotation, pre-import `.bak-pre`, log rotation.
- Domain: `followUpStatus` stage check, `readThread` URL match.
- Dashboard: token rotation in `loadOrCreateDashboardToken`.
- Tests: each change gets test updates.

Approval needed before implementation plan.

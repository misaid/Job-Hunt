# Central Operations, Tailnet MCP, and Muse Review Workflows

Date: 2026-11-04
Status: awaiting approval

## Intent

The owner wants one workstation to hold the LinkedIn browser session and all
application data, while using Claude, Codex, and the cloud-hosted Meta Muse
personal app from other devices. Every client should see one current record of
people, conversations, drafts, tasks, approvals, and activity. Muse should
run conservative routine checks and create richer drafts, then notify the
owner for review. It must not send on the owner's behalf.

The workstation is already the natural browser owner: this codebase has a
single-instance lock, a browser mutex, expiring approval tokens, and a
file-backed shared state document. Its MCP entrypoint currently accepts only
local `stdio`, and the dashboard is deliberately loopback-only.

## Goals

- Let Claude, Codex, and the personal Muse app invoke one workstation MCP
  service over the owner's Tailnet.
- Keep exactly one writable data store and browser profile; devices never sync
  or maintain their own data copy.
- Persist recurring task definitions, runs, notifications, and draft context.
- Allow scheduled connection/reply review and draft creation, followed by a
  notification requiring the owner's review.
- Give draft creation the person's title, tenure at the current employer, and
  recent public-post context when available.
- Preserve the existing rule that every send requires a fresh, single-use,
  expiring human approval.

## Non-goals and anti-goals

- No public relay, VPS browser runner, or public exposure of the MCP service.
- Tailscale grants private access to the workstation service; it does not proxy
  or route the workstation's LinkedIn browser traffic.
- No automatic sends, connection requests, applications, or changes to a
  person's LinkedIn account state.
- No direct database-file sharing between devices.
- No Muse access to browser profiles, LinkedIn credentials, exports, or broad
  filesystem/network access.

## Approaches considered

### 1. Tailnet-only Streamable HTTP MCP — chosen

The workstation hosts one authenticated Streamable HTTP MCP endpoint bound to
loopback. Tailscale exposes it only to authorized Tailnet identities. Claude,
Codex, and Muse use that endpoint directly because the owner's Muse personal
app is connected to the Tailnet. The browser and database remain on the
workstation.

This minimizes exposed surface area and gives all agents one source of truth.
It does require the workstation to remain awake and connected to Tailscale.

### 2. Public agent relay

An internet-facing gateway would forward Muse requests to the workstation over
an outbound connection. It can support a cloud agent that cannot reach a
Tailnet, but it introduces a public service, additional credential handling,
and a larger attack surface. The owner confirmed this is unnecessary because
Muse is already Tailnet-connected.

### 3. Separate MCP/data instance on each device

Each device could host its own MCP process and synchronize data. This conflicts
with a single browser owner, creates write-conflict and migration problems, and
would make approvals ambiguous. It is rejected.

## Chosen architecture

```text
Claude / Codex on laptop ─┐
Muse personal app ────────┼─ Tailnet-only HTTPS ─┐
                           │                      v
                           └──────── workstation MCP service
                                                    |- shared database
                                                    |- scheduler + notifications
                                                    `- one guarded browser profile
```

The service adds a Streamable HTTP transport alongside the existing `stdio`
transport. It binds to `127.0.0.1`; Tailscale Serve terminates Tailnet HTTPS
and proxies only authorized devices/users. The MCP endpoint validates both the
trusted local proxy source and a per-client bearer token. Client identities are
separate and revocable (`claude`, `codex`, `muse`), and every request is added
to the audit log with its client identity.

The dashboard uses the same private transport model. Its current loopback
host/origin checks become an explicit proxy-aware mode that only trusts headers
from the local Tailscale proxy; CSRF checks remain in force for writes.

## Data and scheduling

The current `state.json` store moves behind repository interfaces and migrates
to a workstation-owned SQLite database in WAL mode. SQLite is sufficient while
one workstation service owns all writes. JSON import/export and rotating
backups remain available. PostgreSQL is not part of the initial build.

New durable records:

- `scheduled_tasks`: routine, schedule, enabled state, declared side effects,
  client that created it, and last/next run.
- `task_runs`: start/end, status, result summary, failure/retry information,
  idempotency key, and related person/draft/approval IDs.
- `notifications`: review-needed message, read/dismiss state, linked task run,
  and delivery result.
- `draft_context_snapshots`: the exact facts and public content supplied to a
  draft so its provenance can be reviewed later.

Scheduled browser work acquires the existing browser mutex. Interactive user
work has priority. A busy or unavailable browser delays a task with bounded
retry; it never starts a second browser.

Initial scheduled routines:

| Routine | Default | Effect |
| --- | --- | --- |
| connection review | owner-selected, at most daily | summary + review notification |
| reply review | explicit opt-in | bounded review packet + notification |
| follow-up review | daily | due list and optional draft tasks |
| daily briefing | daily | pacing, tasks, approvals, and failures |
| draft generation | triggered by a reviewed item | saved draft + review notification |

Opening a thread can mark it read. Reply-review schedules must explicitly show
and record that side effect before they are enabled.

## Draft-context enrichment

The existing person model gains optional, observed profile context:

```ts
type EmploymentContext = {
  currentTitle?: string;
  currentCompany?: string;
  startedAt?: string;
  tenureText?: string;
  observedAt: string;
};

type RecentPostContext = {
  postUrl: string;
  postedAt?: string;
  text: string;
  observedAt: string;
};
```

Before generating a draft, the service reads the stored profile, refreshes
title and employer tenure only when stale or requested, and collects a bounded
set of recent public posts. The draft packet includes no more than the latest
five posts and uses concise excerpts rather than entire histories. It labels
unavailable or uncertain facts instead of inferring them.

The resulting draft records the context snapshot, personalization points, and
why each point was used. Standard validation, duplicate checks, pacing, and
human approval occur unchanged after drafting.

## Client policy

All clients can use read, briefing, task creation/cancellation, draft creation,
and approval-status tools. Scheduled tasks are limited to read-only or
draft-only outcomes. The direct send tools continue to require the project's
fresh human approval and cannot be invoked by a scheduler. Browser-session,
credential, export/import, and server-administration tools are unavailable to
Muse.

## User experience

```text
Muse: "Check for new replies each weekday morning and draft responses."
  → creates a side-effect-labelled scheduled task
  → workstation runs it under the browser lock
  → draft contains title, tenure, and relevant recent-post references
  → Muse and dashboard receive: "3 drafts are ready for your review"
  → owner reviews and explicitly approves one send at a time
```

## Delivery order

1. Add the Streamable HTTP MCP server, Tailnet proxy mode, per-client tokens,
   audit attribution, and transport/security tests.
2. Extract the state repository and migrate `state.json` to SQLite with
   backup, import/export compatibility, and migration tests.
3. Add the durable scheduler, task runs, notifications, browser-lock priority,
   and draft-only task policies.
4. Add profile/tenure/post collection, bounded storage, context snapshots, and
   enriched drafting packets.
5. Add Claude, Codex, and Muse connection guides plus end-to-end tests that
   prove all clients observe the same state.

## Acceptance checks

- Each authorized client reaches the same Tailnet MCP endpoint; an unauthorized
  client cannot.
- A record created through one client appears immediately to the other two.
- No browser task overlaps another; interactive work preempts routine work.
- A routine can create a draft and notification but cannot send a message.
- Every enriched draft shows the title, tenure/post facts it used and when they
  were observed.
- Missing or stale profile/post data produces a transparent fallback draft,
  never fabricated context.
- Existing approvals, state data, backups, and dashboard behavior survive the
  SQLite migration.

## Builder decisions intentionally left open

- Exact database library and schema/migration framework, selected to fit the
  existing TypeScript runtime and keep the dependency surface small.
- Exact Tailnet identity-header format, taken from the installed Tailscale
  proxy version and tested rather than assumed.
- Per-routine default schedules and notification delivery channel, surfaced as
  user settings with conservative defaults.

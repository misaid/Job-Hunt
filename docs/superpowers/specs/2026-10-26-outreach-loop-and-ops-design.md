# Outreach Loop and Operations — Design Spec

Date: 2026-10-26
Status: approved by direct instruction ("do all of tiers")

## Purpose

The server already finds people, ranks them, sends approved connection requests
and first messages, tracks jobs, and renders a read-only cockpit. It stops short
of a complete loop: replies must be pasted in by hand, the candidate's own story
is not part of the drafting packet, follow-ups exist as a variant stage with no
workflow, jobs cannot become campaigns, and several operational edges (approval
management, state versioning, import/export, per-campaign caps) are missing.

This change closes that loop without weakening the core safety property:
**nothing is sent without a single-use, expiring approval created by a human
call.** No background work, no scheduler, no auto-apply, no auto-reply.

## Intended outcome and success criteria

- A user can ask "who replied?" and get read-only thread contents back, then
  confirm and record a reply with its sentiment and text.
- A stored candidate profile is automatically present in every drafting packet,
  so drafts use the user's real background instead of the chat's memory.
- The dashboard surfaces follow-ups that are due, and an expired draft
  disappears from the Today rung instead of lingering as dead work.
- A discovered job can become a campaign in one call, with its description
  fetched from the posting.
- Every listed Tier 1–3 feature from the prior review exists, is tested, and is
  documented.
- `state.json` upgrades from version 1 to 2 in place, with a backup.

## Scope

### In scope

**Tier 1 — loop closure**
- `check_replies`: read-only read of one person's thread (no bulk mode, since opening a thread marks it read); never records a reply.
- Candidate profile: `save_my_profile`, `get_my_profile`, included in
  `get_outreach_context`.
- Follow-ups: due-state derivation, `prepare_follow_up`, dashboard rung.
- Approval management: `list_approvals`, `cancel_approval`; canceled approvals
  cannot be sent.

**Tier 2 — workflow depth**
- Persist reply sentiment and reply text; report sentiment by group.
- `create_campaign_from_job` with optional JD fetch from the posting page.
- `score_job_fit`: deterministic fit score against the candidate profile.
- `refresh_people`: re-read stored people, record company changes and
  verification time.
- `resolve_unknown`: guided resolution of the `unknown` state left by an
  ambiguous write.

**Tier 3 — operations**
- MCP prompt `draft_outreach` and resources `today`, `approvals`, `profile`.
- `export_data` / `import_data`; state migration with a `.bak` backup.
- Timezone-aware quiet hours; per-campaign daily caps.
- `prepare_connection_requests` batch prepare (one approval per person).
- Confidence labels on rate groups; sentiment counts.
- Dashboard settings write path using the same validation as `update_settings`.

**Dashboard**
- Expired drafts are excluded from the `drafted_unsent` rung.
- New `followups_due` rung.
- Performance shows confidence and sentiment.

### Out of scope

- Background polling, automatic reply detection/recording, auto-apply.
- Sending from the dashboard.
- Multi-account support, InMail, attachments.
- Rewriting the user's uncommitted job-search work (prune/location).

## Data model (state version 2)

```ts
interface CandidateProfile {
  headline: string;
  summary: string;
  skills: string[];
  targetRoles: string[];
  proofPoints: string[];
  location?: string;
  links?: string[];
  updatedAt: string;
}

interface Settings {
  // existing…
  followUpAfterDays: number;              // default 7; 0 disables follow-ups
  timezone: string;                       // IANA zone; default from the host
  maxInvitesPerCampaignPerDay: number;     // 0 = unlimited
  maxMessagesPerCampaignPerDay: number;    // 0 = unlimited
}

interface Person {
  // existing…
  lastVerifiedAt?: string;
  companyChangedAt?: string;
}

interface Interaction {
  // existing…
  sentiment?: 'positive' | 'neutral' | 'negative';
  stage?: 'follow_up';                     // set on follow-up sends
}

interface Approval {
  // existing…
  canceledAt?: string;
}

interface StateDoc {
  version: 2;
  profile: CandidateProfile | null;
  // existing collections…
}
```

Migration: version 1 documents gain `profile: null` and the new settings
defaults. A future version fails with `STATE_VERSION`. The first migration
copies the original file to `state.json.v1.bak` before writing.

## Behaviour

### Reply scan

`check_replies({personId, campaignId?})` reads exactly one person's conversation.
Opening a thread marks it read on LinkedIn, so there is deliberately no bulk mode:
`personId` is required and the person must be a confirmed connection. The adapter
opens the existing conversation read-only, captures the page HTML, and parses
delivered messages with `parseThreadHtml`. It returns every message plus the
inbound messages that arrived after the last outbound one. It never writes. An
unreadable thread is reported as `{personId, code, message}` in `failed`.

### Follow-ups

Due state is derived, never stored:

- not connected → not due;
- no outbound message → not due;
- a reply after the last outbound message → not due;
- `now >= lastOutbound + followUpAfterDays` → due.

`prepare_follow_up` validates due-ness plus the usual message rules, creates a
message approval marked `stage: 'follow_up'`, and lets `send_message` log the
send with that stage. Sending resets the due clock. The dashboard adds a
`followups_due` rung (not clearable; it clears by sending).

### Expired drafts

A prepared draft whose approval exists and has expired is omitted from the
`drafted_unsent` rung. Drafts with no approval record still show (they predate
the current approval scheme and may need re-preparing).

### Approvals

`list_approvals({status?})` reports derived status `pending | expired | used |
canceled`. `cancel_approval` sets `canceledAt`; sending returns
`APPROVAL_CANCELED`. `pendingApprovals` counts only pending, non-canceled.

### Candidate profile and fit

The profile is structured text the user owns; no resume file is stored.
`get_outreach_context` includes it. `score_job_fit` tokenizes `targetRoles` and
`skills` against the job title and description:

- title relevance: 0–40;
- skill coverage: 0–50, proportional to matched skills;
- location: 0–10 when the profile's city appears in the job location;
- total clamped 0–100; matched/missing skills returned.

Without a profile the tool fails with `PROFILE_MISSING`. `list_jobs` adds a
`fit` field when a profile exists.

### Jobs into campaigns

`create_campaign_from_job({jobId, fetchDescription?, jobDescription?})`:

- idempotent: if the job already links a campaign, return it;
- fetch the JD from the posting unless `jobDescription` is supplied;
- on fetch failure return `SELECTOR_FAILED` with the artifact path and do not
  create a campaign;
- link the job's `campaignId` and return `{campaign, job, descriptionFetched}`.

### Refresh and unknown resolution

`refresh_people({campaignId?, personIds?, limit?})` re-reads profiles (paced),
updates headline/company/location/degree/relationship, sets `lastVerifiedAt`,
and records `companyChangedAt` plus a `note` interaction when the company
changed. Per-person failures are reported.

`resolve_unknown({personId, campaignId?, outcome, note?})` accepts only a target
currently `unknown`: `requested`, `connected`, `not_sent`, or
`not_reached_out`. It updates person relationship where implied and appends a
`note` interaction.

### Operations

- Quiet hours use `Intl.DateTimeFormat` in `settings.timezone`, not the host
  process zone.
- Per-campaign caps count `invite_sent` / `message_sent` interactions for the
  campaign in the last 24h. 0 means unlimited.
- `prepare_connection_requests` prepares a list of up to 25, returning partial
  failures; each success has its own approval.
- `export_data` returns `{version, exportedAt, state}`. `import_data({data,
  mode:"replace"})` validates and migrates the bundle, backs up the current
  state, then replaces it.
- `update_settings` validates timezone (IANA) and non-negative integers.

## Error codes added

`APPROVAL_CANCELED`, `PROFILE_MISSING`, `NOT_DUE`, `STATE_VERSION`.

## Testing

- Pure domain tests: migration, follow-up due math, fit scoring, timezone hour,
  per-campaign pacing, confidence/sentiment, expired-draft suppression.
- Parser tests with committed fixtures: thread HTML, job detail HTML.
- Tool tests with the real store and a fake browser: replies, profile, follow-up,
  approvals, batch, job→campaign, fit, refresh, resolve, export/import.
- Dashboard tests: settings POST validation, expired draft absent, follow-up
  rung present, confidence/sentiment in the payload.
- Existing suite stays green; `npm run typecheck` and `npm run build` pass.

## Risks

| risk | mitigation |
|---|---|
| Thread DOM is unstable | pure parser behind a fixture; selector failure returns artifacts and a per-person error |
| Job detail fetch changes markup | pure parser + fixture; failure creates no campaign |
| Import replaces data | explicit `mode:"replace"`, backup written first, migration validates |
| Follow-up nags | off switch (`followUpAfterDays: 0`), derived not scheduled |
| Scanning threads resembles scraping | read-only, paced, explicit call, bounded limit |

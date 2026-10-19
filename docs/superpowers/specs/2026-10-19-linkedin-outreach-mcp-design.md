# LinkedIn Outreach MCP — Design Spec

Date: 2026-10-19
Status: approved in conversation, awaiting written-spec review

## Purpose

A local MCP server that lets an AI client (Claude) run job-hunting outreach on the
user's own LinkedIn account: find people at a target company for a specific role,
rank them, send connection requests with the user's approval, and — once someone
accepts — draft and send a first message that is grounded in the job the user
applied for.

The server is a capability provider, not an agent. It never generates copy. Claude
drafts; the server supplies structured context and enforces guardrails.

## Intended outcome and success criteria

- With one conversation, the user can go from "I applied to Staff Engineer at Acme"
  to ranked people at Acme, with a shortlist the user chooses from.
- Connection requests are never sent without the user seeing a preview first.
- When a request is accepted, a later "check if anybody accepted" call returns the
  new connection together with the company and role they were found for, so the
  drafted message references the actual job rather than a generic template.
- Message performance is measurable: variants are stored, and accept/reply rates
  are reported per variant.
- The server is inert between calls. There is no scheduler, watcher, or background
  activity of any kind.

## Scope

### In scope (v1)

- One-time browser login, persisted session, reused headlessly.
- Campaigns (one per job being pursued), with full job-description storage.
- People search by company, with ranking and relationship awareness.
- Existing (1st-degree) connections at a company.
- Prepared-then-confirmed connection requests with optional note.
- Detection of accepted invitations on demand.
- Prepared-then-confirmed messages, drafted by Claude from stored context.
- Message variants and per-variant outcome statistics.
- Server-side pacing caps and an append-only interaction log.

### Out of scope (v1)

Deliberately deferred; each is a new decision, not a small feature.

- InMail and open-profile messaging.
- Profile-view scraping and visitor analytics.
- Attachments, links, or resumes in first messages.
- Automatic reply detection (no inbox polling).
- Multi-account support.
- Any scheduled or background sending.

## Constraints

- **Terms of service.** LinkedIn's User Agreement prohibits most automation and
  scraping. This design does not make automation permitted. It reduces blast radius:
  human-initiated actions only, conservative caps, no background activity, no
  scraping at scale, no resale or sharing of collected data. The user accepts the
  risk of account restriction on their own account.
- **Single user, local only.** No server deployment, no multi-tenant concerns.
- **Runtime.** TypeScript on Node (Node 26 available), official MCP SDK,
  Playwright driving a real persistent Chromium profile.
- **No live network in tests.** Only a gated, read-only manual smoke run.

## Architecture

### Approach

UI automation for all operations (chosen over alternatives).

- *Rejected:* LinkedIn's internal Voyager API for reads — faster and structured, but
  undocumented, requires rotating query IDs and CSRF headers, and fails silently.
  Two code paths to maintain for one user.
- *Rejected:* third-party people-data API — costs money, exposes the user's
  professional graph to a vendor, and still cannot reliably detect accepted
  invitations.

With a personal, low-volume tool, debuggability beats speed. When LinkedIn changes
its markup, a UI-driven flow shows a broken page and a screenshot instead of a
mysterious empty result.

### Process model

- MCP server over stdio, launched by the AI client.
- Login is a separate CLI command, not an MCP tool: it needs a visible browser
  window and an interactive sign-in.
- No daemon, no scheduler. State changes only in response to a tool call.

### Storage

A single data directory, default `~/.local/share/linkedin-mcp/`, overridable by
environment variable. Never inside the repository.

```
profile/         persistent Chromium profile created by the login command
state.json       campaigns, people, targets, interactions, approvals, variants, settings
logs/            JSONL append-only action log (`logs/actions.jsonl`), one line per attempted write
screenshots/     failure captures (screenshot + page HTML) for debugging
```

`state.json` is created with mode `0600`. JSON rather than a database because at
personal volume (dozens of people, hundreds of events) a single atomic-write file is
inspectable and greppable and needs no native build step. A repository layer keeps the
storage shape swappable if it outgrows this.

No copy of the user's own profile, resume, or credentials is stored. The only
credentials-equivalent artifact is the browser profile directory containing the live
session, which is why it is `0600` and outside the repo.

## Data model

Six entities. `profileSlug` (the LinkedIn public identifier) is the stable identity
key for a person; internal IDs reference it.

### campaign

One job the user is pursuing.

| field | notes |
|---|---|
| `id` | internal, prefixed (`cmp_`) |
| `company` | display name as found |
| `companyUrl` | optional, used to resolve company filters |
| `roleTitle` | the role applied for; drives ranking relevance |
| `jobUrl` | optional |
| `jobDescription` | full text, stored verbatim; this is what makes later drafts specific |
| `appliedAt` | optional date |
| `status` | `active` \| `paused` \| `closed` |
| `createdAt` | |

### person

Someone discovered once, reusable across campaigns.

| field | notes |
|---|---|
| `id` | internal, prefixed (`per_`) |
| `profileSlug` | stable identity key |
| `name`, `headline`, `location`, `company` | as shown in search results |
| `profileUrl` | |
| `degree` | 1 \| 2 \| 3 \| null |
| `relationship` | `none` \| `pending` \| `connected` |
| `mutualConnections` | optional, when available from a profile view |
| `discoveredAt`, `lastSeenAt` | |
| `notes` | personalization hook found by Claude (a post, a shared school, a project) |

### target

Join between a campaign and a person; holds per-campaign progress.

| field | notes |
|---|---|
| `campaignId`, `personId` | |
| `score`, `scoreBreakdown` | ranking result and its components |
| `status` | `new` → `requested` → `connected` → `messaged` → `replied`, plus `skipped` and `unknown` |
| `variant` | message variant last used |

`unknown` means a write whose outcome could not be determined (see Failure handling).

### interaction

Append-only. Never edited, never deleted.

| field | notes |
|---|---|
| `id` | |
| `type` | `search` \| `invite_prepared` \| `invite_sent` \| `accept_detected` \| `message_prepared` \| `message_sent` \| `reply_logged` \| `note` |
| `campaignId?`, `personId?` | |
| `variant?` | for A/B attribution |
| `text?` | connection note or message body actually sent |
| `approvalId?` | links a send back to its approval |
| `at` | timestamp |
| `outcome`, `error?` | |

Daily and weekly pacing counters are **derived by querying this log**, never stored
separately, so "what the server thinks it sent" cannot drift from "what it sent".

### approval

A prepared, single-use, expiring authorization for one irreversible action.

| field | notes |
|---|---|
| `id` | |
| `kind` | `invite` \| `message` |
| `payload` | the exact action to perform |
| `preview` | what the user is shown |
| `createdAt`, `expiresAt` | 15-minute lifetime |
| `usedAt?` | set on first use; a second use fails |

Short expiry is deliberate: a draft written against a job description read an hour
ago is fine; one approved last week is not.

### variant

Message skeletons authored by the user, for A/B testing.

| field | notes |
|---|---|
| `id`, `name` | |
| `stage` | `connection_note` \| `first_message` \| `follow_up` |
| `template` | user-authored text, with placeholders |

### settings

| field | default |
|---|---|
| `invitesPerDay` | 10 |
| `invitesPerWeek` | 40 |
| `messagesPerDay` | 25 |
| `minDelayMs` | 3000 |
| `maxDelayMs` | 9000 |

## MCP tool surface

Every tool returns `{ok: true, data}` or
`{ok: false, error: {code, message, remedy}}`. Error codes:
`SESSION_EXPIRED`, `RATE_LIMITED`, `APPROVAL_EXPIRED`, `APPROVAL_USED`,
`ALREADY_PENDING`, `ALREADY_CONNECTED`, `NOT_CONNECTED`, `DUPLICATE_MESSAGE`,
`SELECTOR_FAILED`, `AMBIGUOUS_WRITE`, `NOT_FOUND`, `INVALID_INPUT`.

`remedy` is written for the model to relay to the user (for example: "run
`npm run login` and retry").

### Session

| tool | purpose |
|---|---|
| `auth_status` | is the session valid, which account, when it was captured |

### Campaigns

| tool | purpose |
|---|---|
| `create_campaign({company, roleTitle, jobDescription, jobUrl?, appliedAt?})` | start pursuing a job |
| `list_campaigns` | |
| `get_campaign({campaignId})` | campaign plus target counts by status |
| `update_campaign({campaignId, status?, roleTitle?, jobDescription?})` | |

### Discovery and context

| tool | purpose |
|---|---|
| `search_people({company, roleTitle?, keywords?, includeConnections?, includeSecondDegree?, limit})` | ranked targets with score breakdowns; persists people and targets. Read-only on LinkedIn. |
| `list_targets({campaignId, status?, minScore?, limit})` | |
| `list_connections({company?, campaignId?})` | the user's 1st-degree connections at a company, with last-contact date |
| `check_accepted_connections({campaignId?, since?})` | refreshes pending targets, flips newly accepted ones to `connected`, logs `accept_detected`, returns each new connection with its campaign and role |
| `get_outreach_context({personId, campaignId?})` | the drafting packet: person fields, notes, the campaign role and full JD, every prior message exchanged with that person across all campaigns, available variants, character limits, and whether pacing currently permits an action |
| `set_person_note({personId, note})` | store a personalization hook |

### Irreversible actions (prepare → confirm)

| tool | purpose |
|---|---|
| `prepare_connection_request({personId, campaignId?, note?})` | validates (not already connected or pending, within caps, note within limit), returns `{approvalId, preview, charCount, expiresAt}` |
| `send_connection_request({approvalId})` | executes and logs `invite_sent`; target → `requested` |
| `prepare_message({personId, campaignId?, text})` | validates (connected, within caps, within length, not a duplicate of text already sent to this person), returns `{approvalId, preview, charCount, expiresAt}` |
| `send_message({approvalId})` | executes and logs `message_sent`; target → `messaged` |

### Testing and pacing

| tool | purpose |
|---|---|
| `save_variant({id?, name, stage, template})` | create or update a variant |
| `list_variants` | |
| `log_reply({personId, campaignId?, summary?, sentiment?})` | logs `reply_logged`; target → `replied` |
| `get_outreach_stats({campaignId?, groupBy: "variant" \| "company" \| "day"})` | accept and reply rates, per variant when grouped that way |
| `get_settings` / `update_settings({invitesPerDay?, invitesPerWeek?, messagesPerDay?, minDelayMs?, maxDelayMs?})` | |

### Design seam

`get_outreach_context` is the only source of copy inputs, and `prepare_*` is the only
path to a write. Reads are always safe to call freely. Nothing on LinkedIn changes
without an approval ID, which expires in fifteen minutes and can be spent once.

Character limits (connection note and message length) are configuration values whose
defaults are confirmed against the live UI during implementation, not hardcoded
assumptions about LinkedIn's current constants.

The prepare/send split cannot technically prevent a model from chaining both calls
without asking the user — no MCP protocol can. What it does achieve: an accidental
send requires two deliberate calls instead of one, the user has a preview in the
transcript, and the expiry bounds how stale an approval can be.

## Outreach workflow

1. **Setup, once.** `npm run login` opens a visible Chromium window, the user signs
   in normally, the command waits for a valid session cookie, saves the profile, and
   exits. The MCP server later launches that profile headless.
2. **Start a campaign.** The user supplies company, role title, and the job
   description; Claude calls `create_campaign`.
3. **Search.** `search_people` returns ranked targets with degree and score
   breakdowns, readable as recruiters, hiring managers, and peers.
4. **Choose.** Claude proposes a shortlist; the user selects. Nothing is sent.
5. **Connect.** `get_outreach_context` → Claude drafts a note → `prepare_connection_request`
   shows the preview and character count → the user approves → `send_connection_request`.
6. **Wait.** The server does nothing. No watcher, no scheduler.
7. **Check acceptance.** "Check if anybody accepted" → `check_accepted_connections`
   returns newly connected people with their company and role.
8. **Message.** `get_outreach_context` supplies the stored JD → Claude drafts against a
   variant → `prepare_message` → approval → `send_message`.
9. **Record replies.** The user pastes what came back; `log_reply` records it, which
   is what makes the per-variant statistics meaningful.

## Ranking

Deterministic score, 0–100, weights stored in settings, breakdown returned with every
result so Claude can explain and override.

| signal | points |
|---|---|
| function relevance to the campaign role (per-role keyword map) | 0–40 |
| hiring manager in the target function | +25 |
| recruiter / talent acquisition | +20 |
| peer in the target function (individual contributor) | +18 |
| 1st-degree connection | +15 |
| 2nd-degree connection | +8 |
| mutual connections | +2 each, capped at +10 |
| unrecognized title | −10 |

Clamped to 0–100. Unit-tested independently of the browser.

## Pacing

Enforced server-side, defaults deliberately conservative:

- 10 invites/day, 40/week, 25 messages/day.
- Randomized 3–9 second delays between actions.
- Over-cap calls are refused with `RATE_LIMITED` and the time the next slot opens.

An account restriction costs far more than a slow week. Caps ship low on purpose and
are raisable via `update_settings`.

## Failure handling

- **Selector failures.** Every page-touching step is wrapped. On failure it captures a
  screenshot and the page HTML into `screenshots/<timestamp>-<step>/` and returns
  `SELECTOR_FAILED` with the path, so the model can read the dump and propose a fix.
- **No blind retries of writes.** Network errors retry twice with backoff. If it is
  unclear whether an invitation was sent, the target is marked `unknown` and the tool
  returns `AMBIGUOUS_WRITE` instructing the user to verify on LinkedIn. A
  double-sent invitation is worse than a manual check.
- **Idempotency preconditions.** Re-confirm relationship state before an invite;
  re-confirm connection and absence of identical prior text before a message.
- **Session expiry.** Writes check session health first, cached briefly to avoid
  slowing every call. Expiry returns `SESSION_EXPIRED` with a remedy; a pending
  approval survives, since it does not depend on the session.

## Testing

- **Unit:** ranking math, pacing counters and window boundaries, approval lifecycle
  and expiry, message length validation, store atomicity, error mapping.
- **Fixture integration:** saved HTML from search, profile, and thread pages drives
  the parsers. No network.
- **Manual smoke:** `npm run smoke` runs a real, read-only search behind an env flag.
  It never sends.
- Playwright traces retained on failure.

## Risks

| risk | mitigation |
|---|---|
| LinkedIn prohibits automation; account restriction is possible | human-initiated only, low caps, no background activity, no scraping at scale, no resale of data |
| selector churn breaks flows | failure artifacts, parsers isolated behind fixtures so fixes are localized |
| false "accepted" detection leads to messaging a stranger | connection state re-verified immediately before preparing a message; hard precondition |
| `state.json` holds the user's professional graph | file mode `0600`, stored outside the repo, never committed |

## Open questions

None. Message wording is intentionally user-owned: variants are authored by the user
and A/B tested via `get_outreach_stats`, not fixed by this spec.

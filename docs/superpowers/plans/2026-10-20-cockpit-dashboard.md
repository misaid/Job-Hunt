# Cockpit Dashboard Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** A read-only localhost dashboard that turns `state.json` into a "what do I do today" cockpit — an action ladder plus graphs — with zero writes, zero new dependencies, and no Chromium.

**Architecture:** A second process reads `state.json` (never writes it) and serves static UI assets plus a small JSON API. All derivation happens server-side in a shared `src/domain/analytics.ts` that the MCP's `get_outreach_stats` tool also uses. The browser UI is vanilla TypeScript ES modules that fetch JSON and inject HTML strings; charts are SVG markup strings, so they are unit-testable in plain node with no DOM.

**Tech Stack:** TypeScript (strict, `NodeNext`, explicit `.js` suffix imports), Node >= 22, node:http, vitest (`environment: 'node'`). No framework, no bundler, no chart library.

**Spec:** `docs/superpowers/specs/2026-10-20-cockpit-dashboard-and-media-capture-design.md` (Parts 1-4, 6, 7)

**Depends on:** `docs/superpowers/plans/2026-10-20-media-capture.md` — Tasks 1 and 2 of that plan define `MediaRecord`, `Store.getMedia`, `personMediaKey`, and `companyMediaKey`, which this plan imports. Land that plan first, or the dashboard's media references will not compile.

## Global Constraints

- **No new runtime dependencies.** Runtime deps are exactly `@modelcontextprotocol/sdk`, `playwright`, `zod`. Node's built-in `http` only.
- **The dashboard never writes.** It must not call `StateFile.persist`, must not write any file, and must not launch Playwright. Its only writes in the whole system are none.
- **Bind `127.0.0.1` only.** Port from `LINKEDIN_MCP_DASHBOARD_PORT`, default `8787`. A busy port is a clear error and a non-zero exit, never a silent port shift.
- **Every data-bearing route requires the per-run token.** Static assets do not, so the first page load works.
- **The UI owns no business logic.** Statuses, thresholds, rates, rungs, and grouping are computed server-side; the UI renders what it is given.
- **Rates are never `NaN`.** Zero sends means `0%`, in the server and in the UI formatter.
- **Charts return `''` for empty input,** and the view renders an explicit empty state. No chart draws an axis with no data.
- **TypeScript style:** `import type` for type-only imports, explicit `.js` suffixes, `noUncheckedIndexedAccess` is on (indexed access yields `T | undefined`), `strict` is on.
- **Commits:** conventional-commit prefixes (`feat:`, `fix:`, `test:`, `docs:`). Run the task's tests before committing.

## Review Focus

Five input classes the spec implies that no task's own tests would otherwise exercise. Each gets its test in the task named here.

1. **A fresh install with no `state.json` at all** — the dashboard serves empty states and reports `0%`, not `NaN` or a crash. Tests in Task 5 (reader) and Task 8 (formatter) and Task 9 (charts).
2. **`state.json` rewritten between two requests** — the next request reflects the new data, and a torn/garbage write does not blank the dashboard. Test in Task 5.
3. **The dashboard port is already in use** — a clear error naming the port and the environment variable, and the process exits non-zero without listening on a different port. Test in Task 6.
4. **A media record whose file has been deleted from disk** — `/media/...` answers `404` rather than hanging or 500, and the UI falls back to a monogram. Tests in Task 7 and Task 12.
5. **A reply followed by a send, and a `connected` target that was already messaged** — neither appears in the rung it would otherwise belong to. Test in Task 4.

---

### Task 1: Extract the stats grouping into a shared analytics module

This is a behavior-preserving refactor. `tests/tools/stats.test.ts` already gates the behavior and must pass unchanged.

**Files:**
- Create: `src/domain/analytics.ts`
- Modify: `src/tools/stats.ts` (`getOutreachStats`, currently lines 28-73)

**Interfaces:**
- Consumes: `StateDoc` from `src/store/state.js`.
- Produces: `AnalyticsInput = Pick<StateDoc, 'campaigns' | 'jobs' | 'people' | 'targets' | 'interactions' | 'approvals' | 'variants' | 'settings'>`, `RateGroup { key: string; sent: number; accepted: number; replied: number; acceptRate: number; replyRate: number }`, `RateTotals { sent: number; accepted: number; replied: number; acceptRate: number; replyRate: number }`, `groupRates(state: AnalyticsInput, groupBy: 'variant' | 'company' | 'day'): { groupBy: 'variant' | 'company' | 'day'; groups: RateGroup[]; totals: RateTotals }`.

- [ ] **Step 1: Confirm the existing tests pass before touching anything**

Run: `npx vitest run tests/tools/stats.test.ts`
Expected: PASS. Record the count; it must be identical after the refactor.

- [ ] **Step 2: Create the module by moving the logic verbatim**

Create `src/domain/analytics.ts`:

```ts
import type { StateDoc } from '../store/state.js';
import type { Interaction } from '../types.js';

/** Everything analytics needs from the store, so it stays pure and testable. */
export type AnalyticsInput = Pick<
  StateDoc,
  'campaigns' | 'jobs' | 'people' | 'targets' | 'interactions' | 'approvals' | 'variants' | 'settings'
>;

export interface RateGroup {
  key: string;
  sent: number;
  accepted: number;
  replied: number;
  acceptRate: number;
  replyRate: number;
}

export type RateTotals = Omit<RateGroup, 'key'>;

export type GroupBy = 'variant' | 'company' | 'day';

/**
 * Accept and reply rates per variant, company, or day. Moved here unchanged from
 * the get_outreach_stats tool so the dashboard and the MCP tool cannot drift.
 *
 * A send counts as accepted (or replied) when any later interaction for the same
 * person is an accept_detected (or reply_logged) — the person's own later events,
 * not their later sends.
 */
export function groupRates(state: AnalyticsInput, groupBy: GroupBy): { groupBy: GroupBy; groups: RateGroup[]; totals: RateTotals } {
  const interactions = state.interactions;
  const campaigns = new Map(state.campaigns.map((campaign) => [campaign.id, campaign]));
  const sentEvents = interactions.filter((interaction) => interaction.type === 'invite_sent' || interaction.type === 'message_sent');
  const groups = new Map<string, RateGroup>();

  const keyFor = (interaction: Interaction): string => {
    if (groupBy === 'day') return interaction.at.slice(0, 10);
    if (groupBy === 'company') return (interaction.campaignId ? campaigns.get(interaction.campaignId)?.company : undefined) ?? 'unassigned';
    return interaction.variant ?? 'none';
  };

  for (const event of sentEvents) {
    const key = keyFor(event);
    const group = groups.get(key) ?? { key, sent: 0, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 };
    group.sent += 1;
    const later = interactions.filter((candidate) =>
      candidate.personId === event.personId && candidate.at >= event.at &&
      (candidate.type === 'accept_detected' || candidate.type === 'reply_logged'));
    if (later.some((candidate) => candidate.type === 'accept_detected')) group.accepted += 1;
    if (later.some((candidate) => candidate.type === 'reply_logged')) group.replied += 1;
    groups.set(key, group);
  }

  const withRates = [...groups.values()].map((group) => ({
    ...group,
    acceptRate: group.sent === 0 ? 0 : Math.round((group.accepted / group.sent) * 100),
    replyRate: group.sent === 0 ? 0 : Math.round((group.replied / group.sent) * 100),
  })).sort((a, b) => b.sent - a.sent);

  const totals = withRates.reduce(
    (acc, group) => ({ sent: acc.sent + group.sent, accepted: acc.accepted + group.accepted, replied: acc.replied + group.replied }),
    { sent: 0, accepted: 0, replied: 0 },
  );

  return {
    groupBy,
    groups: withRates,
    totals: {
      ...totals,
      acceptRate: totals.sent === 0 ? 0 : Math.round((totals.accepted / totals.sent) * 100),
      replyRate: totals.sent === 0 ? 0 : Math.round((totals.replied / totals.sent) * 100),
    },
  };
}
```

- [ ] **Step 3: Rewire the tool to call it**

In `src/tools/stats.ts`, delete the local `interface Group` and the whole body of `getOutreachStats`, replacing it with:

```ts
export async function getOutreachStats(deps: Deps, input: { campaignId?: string; groupBy: 'variant' | 'company' | 'day' }) {
  const state = deps.store.raw();
  if (input.campaignId === undefined) return groupRates(state, input.groupBy);
  // A campaign filter narrows interactions, not campaigns: the company grouping
  // still needs every campaign to resolve a company name.
  const filtered = { ...state, interactions: deps.store.listInteractions({ campaignId: input.campaignId }) };
  return groupRates(filtered, input.groupBy);
}
```

Add the import: `import { groupRates } from '../domain/analytics.js';` and remove the now-unused `Interaction`/`Campaign` imports if the file no longer needs them (check with `npm run typecheck`).

- [ ] **Step 4: Run the existing tests and the new module's tests**

Run: `npx vitest run tests/tools/stats.test.ts`
Expected: PASS, same count as Step 1. The refactor changed no behavior.

- [ ] **Step 5: Run the whole suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/domain/analytics.ts src/tools/stats.ts
git commit -m "refactor: share outreach stats grouping between the tool and the dashboard"
```

---

### Task 2: Funnel, rates over time, and pacing status

**Files:**
- Modify: `src/domain/analytics.ts` (append)
- Modify: `src/domain/pacing.ts` (export the `Counter` interface, line 13)
- Test: `tests/domain/analytics-rates.test.ts`

**Interfaces:**
- Consumes: `AnalyticsInput` (Task 1); `evaluatePacing`, and the now-exported `Counter`, from `src/domain/pacing.js`; `DAY_MS`, `WEEK_MS` from `src/config.js`.
- Produces: `FunnelStep`, `funnel(state): { steps: FunnelStep[] }`; `RatePoint`, `ratesOverTime(state, input: { bucket: 'day' | 'week' }): RatePoint[]`; `PacingRow`, `pacingStatus(state, now: Date): { rows: PacingRow[]; decisions: Record<'invite' | 'message', PacingDecision> }`.

- [ ] **Step 1: Write the failing test**

Create `tests/domain/analytics-rates.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { funnel, pacingStatus, ratesOverTime, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Interaction } from '../../src/types.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

const state = (interactions: Interaction[], overrides: Partial<AnalyticsInput> = {}): AnalyticsInput => ({
  campaigns: [], jobs: [],
  people: [1, 2, 3].map((n) => ({
    id: `per_${n}`, profileSlug: `p${n}`, name: `P${n}`, headline: '', company: 'Acme',
    profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 2 as const, relationship: 'none' as const,
    discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
  })),
  targets: [], approvals: [], variants: [],
  interactions,
  settings: { ...DEFAULT_SETTINGS },
  ...overrides,
});

const event = (type: Interaction['type'], personId: string, at: string, extra: Partial<Interaction> = {}): Interaction => ({
  id: `int_${type}_${personId}_${at}`, type, personId, at, outcome: 'ok', ...extra,
});

describe('funnel', () => {
  it('counts distinct people per stage and converts step to step', () => {
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T00:00:00.000Z'),
      event('invite_sent', 'per_2', '2026-10-01T00:00:00.000Z'),
      event('accept_detected', 'per_1', '2026-10-02T00:00:00.000Z'),
      event('message_sent', 'per_1', '2026-10-03T00:00:00.000Z'),
    ]);
    const { steps } = funnel(input);
    expect(steps.map((step) => [step.key, step.count])).toEqual([
      ['discovered', 3], ['invited', 2], ['accepted', 1], ['messaged', 1], ['replied', 0],
    ]);
    expect(steps[1]?.conversionFromPrevious).toBe(67);
    expect(steps[2]?.conversionFromPrevious).toBe(50);
    expect(steps[3]?.conversionFromPrevious).toBe(100);
    expect(steps[4]?.conversionFromPrevious).toBe(0);
    expect(steps[0]?.conversionFromPrevious).toBeNull();
  });

  it('reports zero-safe conversions on an empty store', () => {
    const { steps } = funnel(state([]));
    expect(steps.map((step) => step.count)).toEqual([3, 0, 0, 0, 0]);
    expect(steps.every((step) => step.conversionFromPrevious === null || step.conversionFromPrevious === 0)).toBe(true);
  });

  it('counts a repeated event for one person once', () => {
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T00:00:00.000Z'),
      event('invite_sent', 'per_1', '2026-10-02T00:00:00.000Z'),
    ]);
    expect(funnel(input).steps[1]?.count).toBe(1);
  });
});

describe('ratesOverTime', () => {
  it('buckets by day, ascending, and never divides by zero', () => {
    const input = state([
      event('invite_sent', 'per_1', '2026-10-01T10:00:00.000Z'),
      event('accept_detected', 'per_1', '2026-10-01T11:00:00.000Z'),
      event('invite_sent', 'per_2', '2026-10-03T10:00:00.000Z'),
    ]);
    const points = ratesOverTime(input, { bucket: 'day' });
    expect(points.map((point) => point.bucket)).toEqual(['2026-10-01', '2026-10-03']);
    expect(points[0]).toMatchObject({ sent: 1, accepted: 1, acceptRate: 100 });
    expect(points[1]).toMatchObject({ sent: 1, accepted: 0, acceptRate: 0 });
  });

  it('returns an empty series for a store with no sends', () => {
    expect(ratesOverTime(state([]), { bucket: 'day' })).toEqual([]);
  });

  it('buckets a week to its Monday', () => {
    const input = state([event('invite_sent', 'per_1', '2026-10-07T10:00:00.000Z')]);
    expect(ratesOverTime(input, { bucket: 'week' })[0]?.bucket).toBe('2026-10-05');
  });
});

describe('pacingStatus', () => {
  it('reports counts against the configured caps', () => {
    const input = state([
      event('invite_sent', 'per_1', '2026-10-20T01:00:00.000Z'),
      event('invite_sent', 'per_2', '2026-10-15T01:00:00.000Z'),
      event('message_sent', 'per_3', '2026-10-20T02:00:00.000Z'),
    ]);
    const { rows, decisions } = pacingStatus(input, NOW);
    expect(rows).toEqual([
      { kind: 'invite', label: 'connection requests', today: 1, week: 2, dailyCap: 10, weeklyCap: 40 },
      { kind: 'message', label: 'messages', today: 1, week: 1, dailyCap: 25, weeklyCap: null },
    ]);
    expect(decisions.invite.allowed).toBe(true);
    expect(decisions.message.allowed).toBe(true);
  });

  it('marks a cap as blocked at the boundary and supplies the next slot', () => {
    const settings = { ...DEFAULT_SETTINGS, invitesPerDay: 1 };
    const input = state([event('invite_sent', 'per_1', '2026-10-20T01:00:00.000Z')], { settings });
    const { decisions } = pacingStatus(input, NOW);
    expect(decisions.invite.allowed).toBe(false);
    expect(decisions.invite.nextSlotAt).toBe('2026-10-21T01:00:00.000Z');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/domain/analytics-rates.test.ts`
Expected: FAIL — `funnel is not a function`.

- [ ] **Step 3: Export the pacing counter interface**

In `src/domain/pacing.ts`, change `interface Counter {` (line 13) to `export interface Counter {`. No other change.

- [ ] **Step 4: Write the implementation**

Append to `src/domain/analytics.ts` (add the needed imports at the top: `DAY_MS`, `WEEK_MS` from `../config.js`, and `evaluatePacing, type Counter, type PacingDecision` from `./pacing.js`):

```ts
export type FunnelKey = 'discovered' | 'invited' | 'accepted' | 'messaged' | 'replied';

export interface FunnelStep {
  key: FunnelKey;
  label: string;
  count: number;
  /** Percent of the previous step; null on the first step and when the previous step is 0. */
  conversionFromPrevious: number | null;
}

const FUNNEL: Array<{ key: FunnelKey; label: string; types: Interaction['type'][] }> = [
  { key: 'discovered', label: 'Discovered', types: [] },
  { key: 'invited', label: 'Invited', types: ['invite_sent'] },
  { key: 'accepted', label: 'Accepted', types: ['accept_detected'] },
  { key: 'messaged', label: 'Messaged', types: ['message_sent'] },
  { key: 'replied', label: 'Replied', types: ['reply_logged'] },
];

function distinctPeopleWith(state: AnalyticsInput, types: Interaction['type'][]): number {
  if (types.length === 0) return state.people.length;
  const people = new Set<string>();
  for (const interaction of state.interactions) {
    if (interaction.personId && types.includes(interaction.type)) people.add(interaction.personId);
  }
  return people.size;
}

export function funnel(state: AnalyticsInput): { steps: FunnelStep[] } {
  const counts = FUNNEL.map((stage) => distinctPeopleWith(state, stage.types));
  const steps = FUNNEL.map((stage, index) => {
    const count = counts[index] ?? 0;
    const previous = index === 0 ? null : counts[index - 1] ?? 0;
    return {
      key: stage.key,
      label: stage.label,
      count,
      conversionFromPrevious: previous === null || previous === 0 ? (previous === null ? null : 0) : Math.round((count / previous) * 100),
    };
  });
  return { steps };
}

export interface RatePoint extends RateTotals {
  bucket: string;
}

/** Monday of the ISO week containing `at`, as YYYY-MM-DD. */
function weekStart(at: string): string {
  const date = new Date(at);
  const offset = (date.getUTCDay() + 6) % 7;
  date.setUTCDate(date.getUTCDate() - offset);
  return date.toISOString().slice(0, 10);
}

export function ratesOverTime(state: AnalyticsInput, input: { bucket: 'day' | 'week' }): RatePoint[] {
  const bucketOf = input.bucket === 'week' ? weekStart : (at: string) => at.slice(0, 10);
  const buckets = new Map<string, { sent: number; accepted: number; replied: number }>();
  const events = state.interactions.filter((interaction) => interaction.type === 'invite_sent' || interaction.type === 'message_sent');

  for (const event of events) {
    const key = bucketOf(event.at);
    const bucket = buckets.get(key) ?? { sent: 0, accepted: 0, replied: 0 };
    bucket.sent += 1;
    const later = state.interactions.filter((candidate) =>
      candidate.personId === event.personId && candidate.at >= event.at &&
      (candidate.type === 'accept_detected' || candidate.type === 'reply_logged'));
    if (later.some((candidate) => candidate.type === 'accept_detected')) bucket.accepted += 1;
    if (later.some((candidate) => candidate.type === 'reply_logged')) bucket.replied += 1;
    buckets.set(key, bucket);
  }

  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([bucket, counts]) => ({
      bucket,
      ...counts,
      acceptRate: counts.sent === 0 ? 0 : Math.round((counts.accepted / counts.sent) * 100),
      replyRate: counts.sent === 0 ? 0 : Math.round((counts.replied / counts.sent) * 100),
    }));
}

export interface PacingRow {
  kind: 'invite' | 'message';
  label: string;
  today: number;
  week: number;
  dailyCap: number;
  weeklyCap: number | null;
}

function counterFor(state: AnalyticsInput): Counter {
  return {
    countInteractions: (type, since) =>
      state.interactions.filter((i) => i.type === type && i.outcome === 'ok' && i.at >= since.toISOString()).length,
    oldestInteractionSince: (type, since) => {
      const sinceIso = since.toISOString();
      return state.interactions
        .filter((i) => i.type === type && i.outcome === 'ok' && i.at >= sinceIso)
        .sort((a, b) => (a.at < b.at ? -1 : 1))[0];
    },
  };
}

export function pacingStatus(state: AnalyticsInput, now: Date): { rows: PacingRow[]; decisions: Record<'invite' | 'message', PacingDecision> } {
  const counter = counterFor(state);
  const dayAgo = new Date(now.getTime() - DAY_MS);
  const weekAgo = new Date(now.getTime() - WEEK_MS);
  const rows: PacingRow[] = [
    {
      kind: 'invite', label: 'connection requests',
      today: counter.countInteractions('invite_sent', dayAgo),
      week: counter.countInteractions('invite_sent', weekAgo),
      dailyCap: state.settings.invitesPerDay,
      weeklyCap: state.settings.invitesPerWeek,
    },
    {
      kind: 'message', label: 'messages',
      today: counter.countInteractions('message_sent', dayAgo),
      week: counter.countInteractions('message_sent', weekAgo),
      dailyCap: state.settings.messagesPerDay,
      weeklyCap: null,
    },
  ];
  return {
    rows,
    decisions: {
      invite: evaluatePacing('invite', counter, state.settings, now),
      message: evaluatePacing('message', counter, state.settings, now),
    },
  };
}
```

- [ ] **Step 5: Run test to verify it passes**

Run: `npx vitest run tests/domain/analytics-rates.test.ts`
Expected: PASS (8 tests).

- [ ] **Step 6: Run the whole suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 7: Commit**

```bash
git add src/domain/analytics.ts src/domain/pacing.ts tests/domain/analytics-rates.test.ts
git commit -m "feat: add funnel, rate-over-time, and pacing analytics"
```

---

### Task 3: Score distribution and campaign rollup

**Files:**
- Modify: `src/domain/analytics.ts` (append)
- Test: `tests/domain/analytics-scores.test.ts`

**Interfaces:**
- Consumes: `AnalyticsInput` (Task 1); `companyMediaKey` from `src/media/paths.js` (media plan, Task 2).
- Produces: `ScoreParts`, `ScoreBucket`, `ScoreHistogram`, `scoreDistribution(state, input?: { bucketSize?: number }): ScoreHistogram`; `CampaignRollup`, `campaignRollup(state): CampaignRollup[]`.

- [ ] **Step 1: Write the failing test**

Create `tests/domain/analytics-scores.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { campaignRollup, scoreDistribution, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Campaign, Person, ScoreBreakdown, Target } from '../../src/types.js';

const breakdown = (total: number): ScoreBreakdown => ({
  functionRelevance: total - 5, persona: 3, personaKind: 'peer',
  degreeBonus: 2, mutualBonus: 0, unknownTitlePenalty: 0, total,
});

const person = (n: number): Person => ({
  id: `per_${n}`, profileSlug: `p${n}`, name: `P${n}`, headline: '', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 2, relationship: 'none',
  discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
});

const campaign = (id: string, company: string): Campaign => ({
  id, company, roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z',
});

const target = (campaignId: string, personId: string, score: number, status: Target['status'] = 'new'): Target => ({
  campaignId, personId, score, scoreBreakdown: breakdown(score), status, updatedAt: '2026-10-01T00:00:00.000Z',
});

const state = (overrides: Partial<AnalyticsInput>): AnalyticsInput => ({
  campaigns: [], jobs: [], people: [], targets: [], interactions: [], approvals: [], variants: [],
  settings: { ...DEFAULT_SETTINGS },
  ...overrides,
});

describe('scoreDistribution', () => {
  it('buckets target scores in tens and sums the parts per bucket', () => {
    const input = state({
      people: [person(1), person(2), person(3)],
      campaigns: [campaign('cmp_1', 'Acme')],
      targets: [target('cmp_1', 'per_1', 8), target('cmp_1', 'per_2', 15), target('cmp_1', 'per_3', 42)],
    });
    const { buckets, total, min, max } = scoreDistribution(input);
    expect(total).toBe(3);
    expect(min).toBe(8);
    expect(max).toBe(42);
    expect(buckets.map((bucket) => [bucket.min, bucket.count])).toEqual([[0, 1], [10, 1], [40, 1]]);
    expect(buckets[0]?.parts.functionRelevance).toBe(3);
  });

  it('sums a negative penalty part without going negative overall', () => {
    const input = state({
      campaigns: [campaign('cmp_1', 'Acme')],
      people: [person(1)],
      targets: [{ ...target('cmp_1', 'per_1', 4), scoreBreakdown: { ...breakdown(4), unknownTitlePenalty: -6 } }],
    });
    const bucket = scoreDistribution(input).buckets[0];
    expect(bucket?.parts.unknownTitlePenalty).toBe(-6);
  });

  it('reports an empty histogram for no targets', () => {
    expect(scoreDistribution(state({}))).toEqual({ buckets: [], total: 0, min: 0, max: 0 });
  });
});

describe('campaignRollup', () => {
  it('counts targets, contacted, accepted and replied per campaign', () => {
    const input = state({
      campaigns: [campaign('cmp_1', 'Acme, Inc.')],
      people: [person(1), person(2), person(3)],
      targets: [
        target('cmp_1', 'per_1', 40, 'new'),
        target('cmp_1', 'per_2', 55, 'requested'),
        target('cmp_1', 'per_3', 61, 'replied'),
      ],
    });
    const [rollup] = campaignRollup(input);
    expect(rollup).toMatchObject({
      campaignId: 'cmp_1', company: 'Acme, Inc.', companyMediaKey: 'acme-inc',
      targets: 3, contacted: 2, accepted: 1, replied: 1, topScore: 61,
    });
  });

  it('leaves topScore null for a campaign with no targets', () => {
    const [rollup] = campaignRollup(state({ campaigns: [campaign('cmp_1', 'Acme')] }));
    expect(rollup?.topScore).toBeNull();
    expect(rollup?.targets).toBe(0);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/domain/analytics-scores.test.ts`
Expected: FAIL — `scoreDistribution is not a function`.

- [ ] **Step 3: Write the implementation**

Append to `src/domain/analytics.ts` (add `import { companyMediaKey } from '../media/paths.js';` and `Campaign`, `CampaignStatus`, `ScoreBreakdown`, `Target` to the type import):

```ts
export type ScoreParts = Pick<
  ScoreBreakdown,
  'functionRelevance' | 'persona' | 'degreeBonus' | 'mutualBonus' | 'unknownTitlePenalty'
>;

export interface ScoreBucket {
  min: number;
  max: number;
  count: number;
  parts: ScoreParts;
}

export interface ScoreHistogram {
  buckets: ScoreBucket[];
  total: number;
  min: number;
  max: number;
}

const EMPTY_PARTS: ScoreParts = {
  functionRelevance: 0, persona: 0, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0,
};

const PART_KEYS: Array<keyof ScoreParts> = Object.keys(EMPTY_PARTS) as Array<keyof ScoreParts>;

export function scoreDistribution(state: AnalyticsInput, input: { bucketSize?: number } = {}): ScoreHistogram {
  const scores = state.targets.map((target) => target.score).filter((score) => Number.isFinite(score));
  if (scores.length === 0) return { buckets: [], total: 0, min: 0, max: 0 };
  const bucketSize = Math.max(1, input.bucketSize ?? 10);
  const min = Math.min(...scores);
  const max = Math.max(...scores);
  const start = Math.floor(min / bucketSize) * bucketSize;
  const buckets: ScoreBucket[] = [];
  for (let edge = start; edge <= max; edge += bucketSize) {
    buckets.push({ min: edge, max: edge + bucketSize - 1, count: 0, parts: { ...EMPTY_PARTS } });
  }
  for (const target of state.targets) {
    const index = Math.floor((target.score - start) / bucketSize);
    const bucket = buckets[index];
    if (!bucket) continue;
    bucket.count += 1;
    for (const key of PART_KEYS) bucket.parts[key] += target.scoreBreakdown?.[key] ?? 0;
  }
  return { buckets, total: scores.length, min, max };
}

export interface CampaignRollup {
  campaignId: string;
  company: string;
  roleTitle: string;
  status: CampaignStatus;
  companyMediaKey: string;
  targets: number;
  contacted: number;
  accepted: number;
  replied: number;
  topScore: number | null;
}

const CONTACTED: Target['status'][] = ['requested', 'connected', 'messaged', 'replied'];
const ACCEPTED: Target['status'][] = ['connected', 'messaged', 'replied'];

export function campaignRollup(state: AnalyticsInput): CampaignRollup[] {
  return state.campaigns.map((campaign) => {
    const targets = state.targets.filter((target) => target.campaignId === campaign.id);
    const scores = targets.map((target) => target.score);
    return {
      campaignId: campaign.id,
      company: campaign.company,
      roleTitle: campaign.roleTitle,
      status: campaign.status,
      companyMediaKey: companyMediaKey(campaign.company),
      targets: targets.length,
      contacted: targets.filter((target) => CONTACTED.includes(target.status)).length,
      accepted: targets.filter((target) => ACCEPTED.includes(target.status)).length,
      replied: targets.filter((target) => target.status === 'replied').length,
      topScore: scores.length === 0 ? null : Math.max(...scores),
    };
  });
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/domain/analytics-scores.test.ts`
Expected: PASS (5 tests).

- [ ] **Step 5: Commit**

```bash
git add src/domain/analytics.ts tests/domain/analytics-scores.test.ts
git commit -m "feat: add score distribution and campaign rollup analytics"
```

---

### Task 4: The action ladder

**Files:**
- Modify: `src/domain/analytics.ts` (append)
- Test: `tests/domain/analytics-rungs.test.ts`

**Interfaces:**
- Consumes: `AnalyticsInput` (Task 1); `personMediaKey`, `companyMediaKey` from `src/media/paths.js`.
- Produces: `RungKey`, `RungEntry`, `RungsPayload`, `todayRungs(state: AnalyticsInput, now: Date): RungsPayload`.

- [ ] **Step 1: Write the failing test**

Create `tests/domain/analytics-rungs.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { todayRungs, type AnalyticsInput } from '../../src/domain/analytics.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import type { Approval, Interaction, Job, Person, Target } from '../../src/types.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

const person = (n: number): Person => ({
  id: `per_${n}`, profileSlug: `p${n}`, name: `P${n}`, headline: 'Staff Engineer', company: 'Acme',
  profileUrl: `https://www.linkedin.com/in/p${n}`, degree: 2, relationship: 'none',
  discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
});

const target = (personId: string, score: number, status: Target['status']): Target => ({
  campaignId: 'cmp_1', personId, score,
  scoreBreakdown: { functionRelevance: score, persona: 0, personaKind: 'other', degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0, total: score },
  status, updatedAt: '2026-10-01T00:00:00.000Z',
});

const event = (type: Interaction['type'], personId: string, at: string, extra: Partial<Interaction> = {}): Interaction => ({
  id: `int_${type}_${personId}_${at}`, type, personId, campaignId: 'cmp_1', at, outcome: 'ok', ...extra,
});

const job = (n: number, postedAt: string | null = null): Job => ({
  id: `job_${n}`, postingId: `${n}`, title: `Engineer ${n}`, company: 'Acme', location: 'Edmonton',
  workplaceType: 'hybrid', url: `https://www.linkedin.com/jobs/view/${n}/`, postedText: '1 day ago',
  postedAt, status: 'new', firstSeenAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
});

const state = (overrides: Partial<AnalyticsInput>): AnalyticsInput => ({
  campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
  jobs: [], people: [], targets: [], interactions: [], approvals: [], variants: [],
  settings: { ...DEFAULT_SETTINGS },
  ...overrides,
});

describe('todayRungs', () => {
  it('lists a connected target that has never been messaged', () => {
    const input = state({
      people: [person(1)],
      targets: [target('per_1', 60, 'connected')],
      interactions: [event('accept_detected', 'per_1', '2026-10-18T09:00:00.000Z')],
    });
    const [group] = todayRungs(input, NOW).groups;
    expect(group?.rung).toBe('accepted_not_messaged');
    expect(group?.entries[0]).toMatchObject({ personId: 'per_1', mediaKey: 'p1', at: '2026-10-18T09:00:00.000Z' });
  });

  it('does not list a connected target that was messaged after accepting', () => {
    const input = state({
      people: [person(1)],
      targets: [target('per_1', 60, 'connected')],
      interactions: [
        event('accept_detected', 'per_1', '2026-10-18T09:00:00.000Z'),
        event('message_sent', 'per_1', '2026-10-18T10:00:00.000Z'),
      ],
    });
    expect(todayRungs(input, NOW).groups[0]?.entries).toEqual([]);
  });

  it('lists a recent reply and drops one that was already followed up', () => {
    const replied = state({
      people: [person(1)],
      interactions: [event('reply_logged', 'per_1', '2026-10-19T09:00:00.000Z')],
    });
    expect(todayRungs(replied, NOW).groups[1]?.entries[0]).toMatchObject({ personId: 'per_1' });

    const followedUp = state({
      people: [person(1)],
      interactions: [
        event('reply_logged', 'per_1', '2026-10-19T09:00:00.000Z'),
        event('message_sent', 'per_1', '2026-10-19T10:00:00.000Z'),
      ],
    });
    expect(todayRungs(followedUp, NOW).groups[1]?.entries).toEqual([]);
  });

  it('lists a prepared draft that never became a send, with its approval expiry', () => {
    const approval: Approval = {
      id: 'apr_1', kind: 'message',
      payload: { personId: 'per_1', profileSlug: 'p1', text: 'hi' },
      preview: 'hi', createdAt: '2026-10-20T11:00:00.000Z', expiresAt: '2026-10-20T11:15:00.000Z',
    };
    const input = state({
      people: [person(1)],
      approvals: [approval],
      interactions: [event('message_prepared', 'per_1', '2026-10-20T11:00:00.000Z', { approvalId: 'apr_1' })],
    });
    const [group] = todayRungs(input, NOW).groups.slice(2, 3);
    expect(group?.rung).toBe('drafted_unsent');
    expect(group?.entries[0]).toMatchObject({ personId: 'per_1', detail: 'approval expired 2026-10-20T11:15:00.000Z' });
  });

  it('does not list a draft whose send succeeded later', () => {
    const input = state({
      people: [person(1)],
      interactions: [
        event('message_prepared', 'per_1', '2026-10-20T11:00:00.000Z'),
        event('message_sent', 'per_1', '2026-10-20T11:05:00.000Z'),
      ],
    });
    expect(todayRungs(input, NOW).groups[2]?.entries).toEqual([]);
  });

  it('lists new jobs newest first with the company logo key', () => {
    const input = state({ jobs: [job(1, '2026-10-10T00:00:00.000Z'), job(2, '2026-10-18T00:00:00.000Z')] });
    const group = todayRungs(input, NOW).groups.find((candidate) => candidate.rung === 'new_jobs');
    expect(group?.entries.map((entry) => entry.jobId)).toEqual(['job_2', 'job_1']);
    expect(group?.entries[0]?.mediaKey).toBe('acme');
  });

  it('uses a flat threshold below five targets and a percentile at five or more', () => {
    const small = state({
      people: [person(1), person(2)],
      targets: [target('per_1', 25, 'new'), target('per_2', 15, 'new')],
    });
    expect(todayRungs(small, NOW).groups[4]?.entries.map((entry) => entry.score)).toEqual([25]);

    const large = state({
      people: [1, 2, 3, 4, 5].map(person),
      targets: [10, 20, 30, 40, 50].map((score, index) => target(`per_${index + 1}`, score, 'new')),
    });
    // 70th percentile of [10,20,30,40,50] is 40, so only 40 and 50 qualify.
    expect(todayRungs(large, NOW).groups[4]?.entries.map((entry) => entry.score)).toEqual([50, 40]);
  });

  it('counts unexpired unused approvals and ignores expired ones', () => {
    const approvals: Approval[] = [
      { id: 'apr_live', kind: 'invite', payload: { personId: 'per_1', profileSlug: 'p1' }, preview: '', createdAt: '2026-10-20T11:55:00.000Z', expiresAt: '2026-10-20T12:10:00.000Z' },
      { id: 'apr_dead', kind: 'invite', payload: { personId: 'per_2', profileSlug: 'p2' }, preview: '', createdAt: '2026-10-20T10:00:00.000Z', expiresAt: '2026-10-20T10:15:00.000Z' },
      { id: 'apr_used', kind: 'invite', payload: { personId: 'per_3', profileSlug: 'p3' }, preview: '', createdAt: '2026-10-20T11:55:00.000Z', expiresAt: '2026-10-20T12:10:00.000Z', usedAt: '2026-10-20T11:56:00.000Z' },
    ];
    expect(todayRungs(state({ approvals }), NOW).pendingApprovals).toBe(1);
  });

  it('exposes the five rungs in order even when they are empty', () => {
    const payload = todayRungs(state({}), NOW);
    expect(payload.groups.map((group) => group.rung)).toEqual([
      'accepted_not_messaged', 'replied_awaiting', 'drafted_unsent', 'new_jobs', 'high_score_uncontacted',
    ]);
    expect(payload.groups.every((group) => group.entries.length === 0)).toBe(true);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/domain/analytics-rungs.test.ts`
Expected: FAIL — `todayRungs is not a function`.

- [ ] **Step 3: Write the implementation**

Append to `src/domain/analytics.ts` (add `personMediaKey` to the `../media/paths.js` import, and `Approval`, `Interaction`, `Job`, `Person` to the type import):

```ts
export type RungKey = 'accepted_not_messaged' | 'replied_awaiting' | 'drafted_unsent' | 'new_jobs' | 'high_score_uncontacted';

export interface RungEntry {
  rung: RungKey;
  personId?: string;
  jobId?: string;
  campaignId?: string;
  title: string;
  subtitle: string;
  score?: number;
  status?: string;
  /** When the thing happened, so the UI can render an age. */
  at: string;
  mediaKey: string | null;
  detail?: string;
}

export interface RungGroup {
  rung: RungKey;
  label: string;
  entries: RungEntry[];
}

export interface RungsPayload {
  groups: RungGroup[];
  pendingApprovals: number;
}

const RUNG_LABELS: Array<{ rung: RungKey; label: string }> = [
  { rung: 'accepted_not_messaged', label: 'Accepted — message them' },
  { rung: 'replied_awaiting', label: 'Replied — your turn' },
  { rung: 'drafted_unsent', label: 'Drafted, never sent' },
  { rung: 'new_jobs', label: 'New jobs, not applied' },
  { rung: 'high_score_uncontacted', label: 'High score, never contacted' },
];

const SENT_TYPES: Interaction['type'][] = ['invite_sent', 'message_sent'];
const PREPARED_TYPES: Interaction['type'][] = ['invite_prepared', 'message_prepared'];
const HIGH_SCORE_MIN_TARGETS = 5;
const HIGH_SCORE_FALLBACK = 20;

function latest(interactions: Interaction[], types: Interaction['type'][]): Interaction | undefined {
  let found: Interaction | undefined;
  for (const interaction of interactions) {
    if (!types.includes(interaction.type)) continue;
    if (found === undefined || interaction.at >= found.at) found = interaction;
  }
  return found;
}

function personEntry(rung: RungKey, person: Person, campaignId: string | undefined, at: string, extra: Partial<RungEntry> = {}): RungEntry {
  return {
    rung,
    personId: person.id,
    ...(campaignId ? { campaignId } : {}),
    title: person.name,
    subtitle: [person.headline, person.company].filter(Boolean).join(' · '),
    at,
    mediaKey: personMediaKey(person.profileSlug) || null,
    ...extra,
  };
}

/** The 70th percentile when a campaign has enough targets, else a flat floor. */
function highScoreThreshold(scores: number[]): number {
  if (scores.length < HIGH_SCORE_MIN_TARGETS) return HIGH_SCORE_FALLBACK;
  const sorted = [...scores].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.7 * sorted.length) - 1));
  return sorted[index] ?? HIGH_SCORE_FALLBACK;
}

export function todayRungs(state: AnalyticsInput, now: Date): RungsPayload {
  const byPerson = new Map<string, Interaction[]>();
  for (const interaction of state.interactions) {
    if (!interaction.personId) continue;
    const list = byPerson.get(interaction.personId) ?? [];
    list.push(interaction);
    byPerson.set(interaction.personId, list);
  }
  const personById = new Map(state.people.map((person) => [person.id, person]));

  const accepted: RungEntry[] = [];
  const replied: RungEntry[] = [];
  const drafted: RungEntry[] = [];

  for (const target of state.targets) {
    const person = personById.get(target.personId);
    if (!person) continue;
    const history = byPerson.get(person.id) ?? [];
    const acceptedAt = latest(history, ['accept_detected']);
    if (target.status === 'connected' && acceptedAt) {
      const sentAfter = history.some((interaction) => interaction.type === 'message_sent' && interaction.at >= acceptedAt.at);
      if (!sentAfter) accepted.push(personEntry('accepted_not_messaged', person, target.campaignId, acceptedAt.at, { score: target.score, status: target.status }));
    }
  }

  for (const person of state.people) {
    const history = byPerson.get(person.id) ?? [];
    const reply = latest(history, ['reply_logged']);
    if (reply && !history.some((interaction) => interaction.type === 'message_sent' && interaction.at >= reply.at)) {
      const campaignId = history.find((interaction) => interaction.campaignId)?.campaignId;
      replied.push(personEntry('replied_awaiting', person, campaignId, reply.at));
    }
  }

  for (const person of state.people) {
    const history = byPerson.get(person.id) ?? [];
    const prepared = latest(history, PREPARED_TYPES);
    if (!prepared) continue;
    if (history.some((interaction) => SENT_TYPES.includes(interaction.type) && interaction.at >= prepared.at)) continue;
    const approval = state.approvals
      .filter((candidate) => candidate.payload.personId === person.id && candidate.createdAt >= prepared.at)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    const expired = approval !== undefined && approval.expiresAt <= now.toISOString();
    drafted.push(personEntry('drafted_unsent', person, prepared.campaignId, prepared.at, {
      mediaKey: personMediaKey(person.profileSlug) || null,
      detail: approval === undefined
        ? 'no approval on file — prepare it again'
        : expired ? `approval expired ${approval.expiresAt}` : `approval expires ${approval.expiresAt}`,
      ...(prepared.text ? { subtitle: prepared.text.slice(0, 120) } : {}),
    }));
  }

  const newJobs: RungEntry[] = state.jobs
    .filter((job) => job.status === 'new')
    .sort((a, b) => {
      const left = a.postedAt ?? a.firstSeenAt;
      const right = b.postedAt ?? b.firstSeenAt;
      if (left === right) return 0;
      return left < right ? 1 : -1;
    })
    .map((job) => ({
      rung: 'new_jobs' as RungKey,
      jobId: job.id,
      title: job.title,
      subtitle: [job.company, job.location, job.workplaceType.replace('_', '-')].filter(Boolean).join(' · '),
      at: job.postedAt ?? job.firstSeenAt,
      mediaKey: companyMediaKey(job.company) || null,
    }));

  const highScore: RungEntry[] = [];
  for (const campaign of state.campaigns) {
    const campaignTargets = state.targets.filter((target) => target.campaignId === campaign.id && target.status === 'new');
    const threshold = highScoreThreshold(campaignTargets.map((target) => target.score));
    for (const target of campaignTargets) {
      const person = personById.get(target.personId);
      if (!person || target.score < threshold) continue;
      highScore.push(personEntry('high_score_uncontacted', person, campaign.id, target.updatedAt, {
        score: target.score, status: target.status,
      }));
    }
  }
  highScore.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  const groups: RungGroup[] = RUNG_LABELS.map(({ rung, label }) => ({
    rung,
    label,
    entries: rung === 'accepted_not_messaged' ? accepted
      : rung === 'replied_awaiting' ? replied
      : rung === 'drafted_unsent' ? drafted
      : rung === 'new_jobs' ? newJobs
      : highScore,
  }));

  const nowIso = now.toISOString();
  return {
    groups,
    pendingApprovals: state.approvals.filter((approval) => approval.usedAt === undefined && approval.expiresAt > nowIso).length,
  };
}
```

Note for the implementer: if `personMediaKey(slug) || null` ever yields `'unknown'` for a real slug, that is a bug in `safeMediaKey`, not something to paper over here.

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/domain/analytics-rungs.test.ts`
Expected: PASS (9 tests). Covers Review Focus item 5.

- [ ] **Step 5: Run the whole suite and typecheck**

Run: `npm test && npm run typecheck`
Expected: PASS.

- [ ] **Step 6: Commit**

```bash
git add src/domain/analytics.ts tests/domain/analytics-rungs.test.ts
git commit -m "feat: derive the cockpit action ladder"
```

---

### Task 5: The read-only state reader

**Files:**
- Create: `src/dashboard/state-reader.ts`
- Test: `tests/dashboard/state-reader.test.ts`

**Interfaces:**
- Consumes: `StateFile`, `defaultState`, `StateDoc` from `src/store/state.js`.
- Produces: `StateReader { read(): StateDoc }`, `createStateReader(statePath: string): StateReader`.

- [ ] **Step 1: Write the failing test**

Create `tests/dashboard/state-reader.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { createStateReader } from '../../src/dashboard/state-reader.js';

let dir: string;
let statePath: string;

const write = (body: unknown) => fs.writeFileSync(statePath, JSON.stringify(body), { mode: 0o600 });

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  statePath = path.join(dir, 'state.json');
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('createStateReader', () => {
  it('returns an empty document when no state file exists yet', () => {
    const doc = createStateReader(statePath).read();
    expect(doc.version).toBe(1);
    expect(doc.campaigns).toEqual([]);
    expect(doc.media).toEqual([]);
  });

  it('picks up a rewrite between two reads', () => {
    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }] });
    const reader = createStateReader(statePath);
    expect(reader.read().campaigns).toHaveLength(1);

    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }, { id: 'cmp_2', company: 'Globex' }] });
    expect(reader.read().campaigns).toHaveLength(2);
  });

  it('serves the last good parse when the file is mid-write garbage', () => {
    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }] });
    const reader = createStateReader(statePath);
    expect(reader.read().campaigns).toHaveLength(1);

    fs.writeFileSync(statePath, '{"version":1,"campaigns":[', { mode: 0o600 });
    expect(reader.read().campaigns).toHaveLength(1);
  });

  it('falls back to an empty document when the file appears after a missing read', () => {
    const reader = createStateReader(statePath);
    expect(reader.read().campaigns).toEqual([]);
    write({ version: 1, campaigns: [{ id: 'cmp_1', company: 'Acme' }] });
    expect(reader.read().campaigns).toHaveLength(1);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/dashboard/state-reader.test.ts`
Expected: FAIL — cannot resolve `../../src/dashboard/state-reader.js`.

- [ ] **Step 3: Write the implementation**

Create `src/dashboard/state-reader.ts`:

```ts
import fs from 'node:fs';
import { StateFile, defaultState, type StateDoc } from '../store/state.js';

export interface StateReader {
  read(): StateDoc;
}

/**
 * Reads state.json and never writes it. The MCP process persists atomically
 * (`state.json.tmp` + rename), so a read always sees a complete file; the
 * mtime/size stamp avoids re-parsing on every request and picks up a change on
 * the next one. A torn or unparseable file keeps the last good document instead
 * of blanking the dashboard.
 */
export function createStateReader(statePath: string): StateReader {
  let cached: StateDoc = defaultState();
  let stamp: string | null = null;

  return {
    read(): StateDoc {
      let next: string | null;
      try {
        const stat = fs.statSync(statePath);
        next = `${stat.mtimeMs}:${stat.size}`;
      } catch {
        // No state file yet is a valid store: an empty dashboard beats an error.
        next = null;
      }

      if (next === null) {
        cached = defaultState();
        stamp = null;
        return cached;
      }
      if (next === stamp) return cached;

      try {
        // A fresh StateFile per change: StateFile caches internally, so reusing
        // one instance would keep serving the document it parsed first.
        cached = new StateFile(statePath).doc();
        stamp = next;
      } catch {
        // Keep the last good parse rather than going blank mid-write.
      }
      return cached;
    },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/dashboard/state-reader.test.ts`
Expected: PASS (4 tests). Covers Review Focus items 1 and 2.

- [ ] **Step 5: Commit**

```bash
git add src/dashboard/state-reader.ts tests/dashboard/state-reader.test.ts
git commit -m "feat: read the store without ever writing it"
```

---

### Task 6: The dashboard HTTP server

**Files:**
- Create: `src/dashboard/server.ts`
- Create: `src/dashboard/main.ts`
- Create: `tsconfig.ui.json`
- Modify: `tsconfig.json` (add an `exclude` for `src/ui`)
- Modify: `package.json` (scripts: `dashboard`, `build`, `typecheck`)
- Test: `tests/dashboard/server.test.ts`

**Interfaces:**
- Consumes: `createStateReader` (Task 5), `Config` from `src/config.js`, `AppError` from `src/errors.js`.
- Produces: `DEFAULT_DASHBOARD_PORT = 8787`, `DASHBOARD_TOKEN_COOKIE = 'lmcp_dashboard'`, `resolveDashboardPort(env?): number`, `startDashboardServer(opts: { config: Config; token: string; port?: number; now?: () => Date }): Promise<DashboardServer>` where `DashboardServer { server: http.Server; port: number; url: string; close(): Promise<void> }`.

- [ ] **Step 1: Write the failing test**

Create `tests/dashboard/server.test.ts`:

```ts
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { resolveDashboardPort, startDashboardServer, type DashboardServer } from '../../src/dashboard/server.js';
import { loadConfig } from '../../src/config.js';

let dir: string;
let running: DashboardServer | undefined;
const TOKEN = 'test-token';

beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-')); });
afterEach(async () => {
  await running?.close();
  running = undefined;
  fs.rmSync(dir, { recursive: true, force: true });
});

const start = async (): Promise<DashboardServer> => {
  running = await startDashboardServer({ config: { ...loadConfig({}), dataDir: dir, statePath: path.join(dir, 'state.json') }, token: TOKEN, port: 0 });
  return running;
};

describe('resolveDashboardPort', () => {
  it('defaults to 8787', () => {
    expect(resolveDashboardPort({})).toBe(8787);
  });

  it('accepts an override and rejects nonsense', () => {
    expect(resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: '9001' })).toBe(9001);
    expect(() => resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: 'seven' })).toThrow(/port number/);
    expect(() => resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: '70000' })).toThrow(/between 1 and 65535/);
  });
});

describe('startDashboardServer', () => {
  it('refuses a data route without the token', async () => {
    const server = await start();
    const response = await fetch(`${server.url}/api/summary`);
    expect(response.status).toBe(401);
  });

  it('serves the summary with the token and reports an empty store', async () => {
    const server = await start();
    const response = await fetch(`${server.url}/api/summary?t=${TOKEN}`);
    expect(response.status).toBe(200);
    const body = await response.json() as { counts: { people: number; acceptRate: number }; rungs: { groups: unknown[] } };
    expect(body.counts.people).toBe(0);
    expect(body.counts.acceptRate).toBe(0);
    expect(body.rungs.groups).toHaveLength(5);
  });

  it('binds to localhost and fails loudly when the port is taken', async () => {
    const first = await start();
    expect(first.url).toContain('127.0.0.1');
    await expect(startDashboardServer({
      config: { ...loadConfig({}), dataDir: dir, statePath: path.join(dir, 'state.json') },
      token: TOKEN,
      port: first.port,
    })).rejects.toThrow(/already in use/);
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/dashboard/server.test.ts`
Expected: FAIL — cannot resolve `../../src/dashboard/server.js`.

- [ ] **Step 3: Write the server**

Create `src/dashboard/server.ts`:

```ts
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { AppError } from '../errors.js';
import type { Config } from '../config.js';
import { mediaAbsPath } from '../media/paths.js';
import { createStateReader } from './state-reader.js';

export const DEFAULT_DASHBOARD_PORT = 8787;
export const DASHBOARD_TOKEN_COOKIE = 'lmcp_dashboard';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO_ROOT = path.resolve(HERE, '..', '..');
const WEB_DIR = path.join(REPO_ROOT, 'web');
const UI_DIR = path.join(REPO_ROOT, 'dist', 'ui');

export function resolveDashboardPort(env: NodeJS.ProcessEnv = process.env, fallback = DEFAULT_DASHBOARD_PORT): number {
  const raw = env.LINKEDIN_MCP_DASHBOARD_PORT?.trim();
  if (!raw) return fallback;
  const port = Number(raw);
  if (!Number.isInteger(port)) {
    throw new AppError('INVALID_INPUT', `LINKEDIN_MCP_DASHBOARD_PORT must be a port number, got "${raw}"`, 'Use an integer between 1 and 65535, or unset it to use 8787.');
  }
  if (port < 1 || port > 65535) {
    throw new AppError('INVALID_INPUT', `LINKEDIN_MCP_DASHBOARD_PORT must be between 1 and 65535, got ${port}`, 'Use an integer between 1 and 65535, or unset it to use 8787.');
  }
  return port;
}

export interface DashboardServer {
  server: http.Server;
  port: number;
  url: string;
  close: () => Promise<void>;
}

function contentTypeFor(file: string): string {
  if (file.endsWith('.html')) return 'text/html; charset=utf-8';
  if (file.endsWith('.css')) return 'text/css; charset=utf-8';
  if (file.endsWith('.js')) return 'text/javascript; charset=utf-8';
  if (file.endsWith('.png')) return 'image/png';
  if (file.endsWith('.svg')) return 'image/svg+xml';
  return 'application/octet-stream';
}

function cookieToken(header: string | undefined): string | null {
  if (!header) return null;
  for (const part of header.split(';')) {
    const [name, ...rest] = part.trim().split('=');
    if (name === DASHBOARD_TOKEN_COOKIE) return rest.join('=') || null;
  }
  return null;
}

function sameToken(provided: string | null, expected: string): boolean {
  if (provided === null) return false;
  const a = Buffer.from(provided);
  const b = Buffer.from(expected);
  return a.length === b.length && crypto.timingSafeEqual(a, b);
}

export async function startDashboardServer(opts: {
  config: Config;
  token: string;
  port?: number;
  now?: () => Date;
}): Promise<DashboardServer> {
  const host = '127.0.0.1';
  const port = opts.port ?? resolveDashboardPort();
  const now = opts.now ?? ((): Date => new Date());
  const reader = createStateReader(opts.config.statePath);

  const json = (res: http.ServerResponse, status: number, body: unknown): void => {
    res.writeHead(status, { 'content-type': 'application/json; charset=utf-8', 'cache-control': 'no-store' });
    res.end(JSON.stringify(body));
  };

  const sendFile = (res: http.ServerResponse, file: string, extra: http.OutgoingHttpHeaders = {}): void => {
    let body: Buffer;
    try {
      body = fs.readFileSync(file);
    } catch {
      res.writeHead(404, { 'content-type': 'text/plain; charset=utf-8' });
      res.end('not found');
      return;
    }
    res.writeHead(200, { ...extra, 'content-type': contentTypeFor(file) });
    res.end(body);
  };

  const handle = async (req: http.IncomingMessage, res: http.ServerResponse): Promise<void> => {
    try {
      const url = new URL(req.url ?? '/', `http://${host}`);
      const provided = url.searchParams.get('t') ?? cookieToken(req.headers.cookie);

      if (url.pathname === '/' || url.pathname === '/index.html') {
        // The shell is public so the first load can happen; it hands back the
        // token as a cookie so later reloads work without the query string.
        const extra = sameToken(provided, opts.token)
          ? { 'set-cookie': `${DASHBOARD_TOKEN_COOKIE}=${opts.token}; Path=/; HttpOnly; SameSite=Strict` }
          : {};
        sendFile(res, path.join(WEB_DIR, 'index.html'), extra);
        return;
      }
      if (url.pathname === '/styles.css') {
        sendFile(res, path.join(WEB_DIR, 'styles.css'));
        return;
      }
      if (url.pathname.startsWith('/ui/')) {
        const name = url.pathname.slice('/ui/'.length).replace(/[^A-Za-z0-9._-]/g, '');
        sendFile(res, path.join(UI_DIR, name));
        return;
      }

      // Everything below reads the store and must be token-gated.
      if (!sameToken(provided, opts.token)) {
        json(res, 401, { error: 'missing or invalid dashboard token' });
        return;
      }

      const state = reader.read();
      if (url.pathname === '/api/summary') { json(res, 200, summaryPayload(state, now())); return; }
      if (url.pathname === '/api/jobs') { json(res, 200, jobsPayload(state)); return; }
      if (url.pathname === '/api/people') { json(res, 200, peoplePayload(state)); return; }
      if (url.pathname === '/api/campaigns') { json(res, 200, campaignsPayload(state)); return; }
      if (url.pathname === '/api/perf') {
        const groupBy = url.searchParams.get('groupBy');
        json(res, 200, perfPayload(state, groupBy === 'company' || groupBy === 'day' ? groupBy : 'variant', now()));
        return;
      }

      const detail = /^\/api\/campaign\/([A-Za-z0-9_-]+)$/.exec(url.pathname);
      if (detail) {
        const payload = campaignPayload(state, detail[1] as string);
        if (payload === null) { json(res, 404, { error: 'no such campaign' }); return; }
        json(res, 200, payload);
        return;
      }

      const media = /^\/media\/(person|company)\/([A-Za-z0-9._-]+)$/.exec(url.pathname);
      if (media) {
        const kind = media[1] as 'person' | 'company';
        const key = media[2] as string;
        const record = state.media.find((candidate) => candidate.kind === kind && candidate.key === key);
        if (!record) { json(res, 404, { error: 'no media captured for that key' }); return; }
        sendFile(res, mediaAbsPath(opts.config.dataDir, record.file), { 'cache-control': 'private, no-cache' });
        return;
      }

      json(res, 404, { error: 'unknown route' });
    } catch (err) {
      json(res, 500, { error: err instanceof Error ? err.message : 'dashboard error' });
    }
  };

  const server = http.createServer((req, res) => { void handle(req, res); });

  await new Promise<void>((resolve, reject) => {
    server.once('error', (err: NodeJS.ErrnoException) => {
      if (err.code === 'EADDRINUSE') {
        reject(new AppError(
          'INVALID_INPUT',
          `Dashboard port ${port} is already in use`,
          `Set LINKEDIN_MCP_DASHBOARD_PORT to a free port, or stop whatever is listening on ${port}.`,
        ));
        return;
      }
      reject(err);
    });
    server.listen(port, host, () => resolve());
  });

  const address = server.address();
  const actualPort = typeof address === 'object' && address !== null ? address.port : port;
  return {
    server,
    port: actualPort,
    url: `http://${host}:${actualPort}/?t=${opts.token}`,
    close: () => new Promise<void>((resolve) => { server.close(() => resolve()); }),
  };
}
```

Add the payload imports at the top (they arrive in Task 7; to keep this task green, create `src/dashboard/api.ts` in Task 7 and import it here then). For this task, write the imports and create `src/dashboard/api.ts` as part of Task 7 **before** running this task's tests — or, if executing strictly in order, temporarily create a stub `src/dashboard/api.ts` exporting the five functions as `unknown` returns and let Task 7 fill them in. Prefer the second: the stub keeps Task 6's boundary honest.

Stub `src/dashboard/api.ts` for this task:

```ts
import type { StateDoc } from '../store/state.js';
import type { GroupBy } from '../domain/analytics.js';

export function summaryPayload(_state: StateDoc, _now: Date): unknown { return {}; }
export function jobsPayload(_state: StateDoc): unknown { return {}; }
export function peoplePayload(_state: StateDoc): unknown { return {}; }
export function campaignsPayload(_state: StateDoc): unknown { return {}; }
export function campaignPayload(_state: StateDoc, _campaignId: string): unknown { return null; }
export function perfPayload(_state: StateDoc, _groupBy: GroupBy, _now: Date): unknown { return {}; }
```

- [ ] **Step 4: Add the entry point**

Create `src/dashboard/main.ts`:

```ts
import crypto from 'node:crypto';
import { loadConfig } from '../config.js';
import { startDashboardServer } from './server.js';

async function main(): Promise<void> {
  const token = crypto.randomBytes(24).toString('hex');
  const server = await startDashboardServer({ config: loadConfig(), token });
  // This process never touches Chromium, so it is safe to run beside the MCP.
  console.log(`LinkedIn outreach dashboard: ${server.url}`);
  console.log('Read-only. Nothing here writes to state.json or LinkedIn.');
  const shutdown = async (): Promise<void> => {
    await server.close();
    process.exit(0);
  };
  process.on('SIGINT', () => { void shutdown(); });
  process.on('SIGTERM', () => { void shutdown(); });
}

main().catch((err) => {
  console.error(err instanceof Error ? err.message : String(err));
  process.exit(1);
});
```

- [ ] **Step 5: Add the build configuration and scripts**

Create `tsconfig.ui.json`:

```json
{
  "extends": "./tsconfig.json",
  "compilerOptions": {
    "module": "ES2022",
    "moduleResolution": "Bundler",
    "lib": ["ES2022", "DOM"],
    "types": [],
    "rootDir": "src/ui",
    "outDir": "dist/ui",
    "declaration": false
  },
  "include": ["src/ui/**/*.ts"]
}
```

In `tsconfig.json`, add after `include`:

```json
  "exclude": ["src/ui"]
```

In `package.json` `scripts`, replace `build` and `typecheck` and add `dashboard`:

```json
    "build": "tsc -p tsconfig.json && tsc -p tsconfig.ui.json",
    "typecheck": "tsc --noEmit && tsc -p tsconfig.ui.json --noEmit",
    "dashboard": "tsx src/dashboard/main.ts",
```

- [ ] **Step 6: Run test to verify it passes**

Run: `npx vitest run tests/dashboard/server.test.ts`
Expected: PASS (5 tests). Covers Review Focus item 3.

- [ ] **Step 7: Verify the port-in-use path by hand**

Run: `npm run dashboard` in one terminal, then `npm run dashboard` in another.
Expected: the second prints `Dashboard port 8787 is already in use` and exits non-zero. Stop the first with Ctrl-C.

- [ ] **Step 8: Typecheck and commit**

Run: `npm run typecheck`

```bash
git add src/dashboard/server.ts src/dashboard/main.ts src/dashboard/api.ts tsconfig.ui.json tsconfig.json package.json tests/dashboard/server.test.ts
git commit -m "feat: add the read-only dashboard server"
```

---

### Task 7: The API payloads

**Files:**
- Modify: `src/dashboard/api.ts` (replace the Task 6 stub entirely)
- Test: `tests/dashboard/api.test.ts`

**Interfaces:**
- Consumes: everything from `src/domain/analytics.js` (Tasks 1-4); `personMediaKey`, `companyMediaKey` from `src/media/paths.js`.
- Produces: `SummaryPayload`, `JobsPayload`, `PeoplePayload`, `CampaignsPayload`, `CampaignDetailPayload`, `PerfPayload`, and the six functions named in the Task 6 stub, each returning the concrete type now instead of `unknown`.

- [ ] **Step 1: Write the failing test**

Create `tests/dashboard/api.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { campaignPayload, jobsPayload, peoplePayload, summaryPayload } from '../../src/dashboard/api.js';
import { defaultState, type StateDoc } from '../../src/store/state.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

function state(patch: Partial<StateDoc>): StateDoc {
  return { ...defaultState(), settings: { ...DEFAULT_SETTINGS }, ...patch };
}

const person = {
  id: 'per_1', profileSlug: 'dana-reed', name: 'Dana Reed', headline: 'Staff Engineer @ Acme',
  company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2 as const,
  relationship: 'none' as const, discoveredAt: '2026-10-01T00:00:00.000Z', lastSeenAt: '2026-10-01T00:00:00.000Z',
};

describe('summaryPayload', () => {
  it('summarises an empty store without NaN', () => {
    const payload = summaryPayload(defaultState(), NOW);
    expect(payload.counts).toMatchObject({ people: 0, jobsNew: 0, sent: 0, accepted: 0, acceptRate: 0, pendingApprovals: 0 });
    expect(payload.rungs.groups).toHaveLength(5);
    expect(payload.funnel.steps[0]).toMatchObject({ key: 'discovered', count: 0 });
    expect(JSON.stringify(payload)).not.toContain('NaN');
  });

  it('counts sent events and exposed media keys', () => {
    const payload = summaryPayload(state({
      people: [person],
      interactions: [
        { id: 'int_1', type: 'message_sent', personId: 'per_1', at: '2026-10-19T00:00:00.000Z', outcome: 'ok' },
        { id: 'int_2', type: 'reply_logged', personId: 'per_1', at: '2026-10-19T01:00:00.000Z', outcome: 'ok' },
      ],
      media: [{ id: 'med_1', kind: 'person', key: 'dana-reed', file: 'media/people/dana-reed.png', capturedAt: NOW.toISOString(), source: 'search' }],
    }), NOW);
    expect(payload.counts).toMatchObject({ people: 1, sent: 1, replied: 1, replyRate: 100 });
  });
});

describe('peoplePayload', () => {
  it('attaches the score, status, and a media key only when the picture exists', () => {
    const payload = peoplePayload(state({
      people: [person],
      campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: '', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
      targets: [{
        campaignId: 'cmp_1', personId: 'per_1', score: 61, status: 'new', updatedAt: NOW.toISOString(),
        scoreBreakdown: { functionRelevance: 40, persona: 15, personaKind: 'peer', degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 },
      }],
    }));
    expect(payload.people[0]).toMatchObject({ id: 'per_1', score: 61, status: 'new', campaignId: 'cmp_1', mediaKey: null });
  });
});

describe('jobsPayload', () => {
  it('carries the workplace type and the company logo key', () => {
    const payload = jobsPayload(state({
      jobs: [{
        id: 'job_1', postingId: '1', title: 'Data Engineer', company: 'Acme, Inc.', location: 'Edmonton',
        workplaceType: 'hybrid', url: 'https://www.linkedin.com/jobs/view/1/', postedText: '1 day ago',
        postedAt: '2026-10-19T00:00:00.000Z', status: 'new',
        firstSeenAt: '2026-10-19T00:00:00.000Z', lastSeenAt: '2026-10-19T00:00:00.000Z',
      }],
    }));
    expect(payload.jobs[0]).toMatchObject({ id: 'job_1', company: 'Acme, Inc.', mediaKey: 'acme-inc' });
  });
});

describe('campaignPayload', () => {
  it('returns null for a campaign that does not exist instead of throwing', () => {
    expect(campaignPayload(defaultState(), 'cmp_missing')).toBeNull();
  });

  it('lists the campaign targets ranked by score', () => {
    const base = state({
      people: [person],
      campaigns: [{ id: 'cmp_1', company: 'Acme', roleTitle: 'SWE', jobDescription: 'jd', status: 'active', createdAt: '2026-10-01T00:00:00.000Z' }],
      targets: [{
        campaignId: 'cmp_1', personId: 'per_1', score: 61, status: 'requested', updatedAt: NOW.toISOString(),
        scoreBreakdown: { functionRelevance: 40, persona: 15, personaKind: 'peer', degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 },
      }],
    });
    const payload = campaignPayload(base, 'cmp_1');
    expect(payload?.campaign).toMatchObject({ id: 'cmp_1', company: 'Acme', companyMediaKey: 'acme' });
    expect(payload?.targets[0]).toMatchObject({ personId: 'per_1', score: 61, status: 'requested', name: 'Dana Reed' });
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/dashboard/api.test.ts`
Expected: FAIL — the stub returns `{}`, so `payload.counts` is undefined.

- [ ] **Step 3: Write the implementation**

Replace `src/dashboard/api.ts` entirely:

```ts
import {
  campaignRollup, funnel, groupRates, pacingStatus, ratesOverTime, scoreDistribution, todayRungs,
  type AnalyticsInput, type CampaignRollup, type FunnelStep, type GroupBy, type PacingRow,
  type RatePoint, type RungsPayload, type ScoreHistogram,
} from '../domain/analytics.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import type { StateDoc } from '../store/state.js';
import type { MediaRecord } from '../types.js';

type Input = AnalyticsInput;

function mediaKeyFor(media: MediaRecord[], kind: MediaRecord['kind'], key: string): string | null {
  return media.some((record) => record.kind === kind && record.key === key) ? key : null;
}

export interface SummaryPayload {
  generatedAt: string;
  counts: {
    people: number; campaigns: number; jobsNew: number; targets: number;
    sent: number; accepted: number; replied: number; acceptRate: number; replyRate: number;
    pendingApprovals: number;
  };
  funnel: FunnelStep[];
  rungs: RungsPayload;
  pacing: { rows: PacingRow[] };
  scores: ScoreHistogram;
}

export interface JobPayload {
  id: string; title: string; company: string; location: string; workplaceType: string;
  url: string; postedText: string; postedAt: string | null; status: string; mediaKey: string | null;
}

export interface JobsPayload { jobs: JobPayload[] }

export interface PersonPayload {
  id: string; name: string; headline: string; company: string; profileSlug: string; profileUrl: string;
  degree: number | null; relationship: string; location: string | null;
  score: number | null; status: string | null; campaignId: string | null; mediaKey: string | null;
}

export interface PeoplePayload { people: PersonPayload[] }

export interface CampaignsPayload { campaigns: CampaignRollup[] }

export interface CampaignTargetPayload extends PersonPayload { targetUpdatedAt: string }

export interface CampaignDetailPayload {
  campaign: CampaignRollup & { jobDescription: string; jobUrl: string | null; companyUrl: string | null };
  targets: CampaignTargetPayload[];
}

export interface PerfPayload {
  funnel: FunnelStep[];
  overTime: RatePoint[];
  groups: ReturnType<typeof groupRates>;
  scores: ScoreHistogram;
  pacing: { rows: PacingRow[] };
}

export function summaryPayload(state: StateDoc, now: Date): SummaryPayload {
  const input: Input = state;
  const stats = groupRates(input, 'variant');
  const rungs = todayRungs(input, now);
  const jobsNew = state.jobs.filter((job) => job.status === 'new').length;
  const paced = pacingStatus(input, now);
  return {
    generatedAt: now.toISOString(),
    counts: {
      people: state.people.length,
      campaigns: state.campaigns.length,
      jobsNew,
      targets: state.targets.length,
      sent: stats.totals.sent,
      accepted: stats.totals.accepted,
      replied: stats.totals.replied,
      acceptRate: stats.totals.acceptRate,
      replyRate: stats.totals.replyRate,
      pendingApprovals: rungs.pendingApprovals,
    },
    funnel: funnel(input).steps,
    rungs,
    pacing: { rows: paced.rows },
    scores: scoreDistribution(input),
  };
}

export function jobsPayload(state: StateDoc): JobsPayload {
  return {
    jobs: state.jobs.map((job) => ({
      id: job.id, title: job.title, company: job.company, location: job.location,
      workplaceType: job.workplaceType, url: job.url, postedText: job.postedText,
      postedAt: job.postedAt, status: job.status,
      mediaKey: mediaKeyFor(state.media, 'company', companyMediaKey(job.company)),
    })),
  };
}

export function peoplePayload(state: StateDoc): PeoplePayload {
  return {
    people: state.people.map((person) => {
      // A person can be a target in several campaigns; the best-scoring one wins
      // so the roster shows the strongest reason this person matters.
      const targets = state.targets.filter((target) => target.personId === person.id);
      const best = targets.slice().sort((a, b) => b.score - a.score)[0];
      return {
        id: person.id,
        name: person.name,
        headline: person.headline,
        company: person.company,
        profileSlug: person.profileSlug,
        profileUrl: person.profileUrl,
        degree: person.degree,
        relationship: person.relationship,
        location: person.location ?? null,
        score: best?.score ?? null,
        status: best?.status ?? null,
        campaignId: best?.campaignId ?? null,
        mediaKey: mediaKeyFor(state.media, 'person', personMediaKey(person.profileSlug)),
      };
    }),
  };
}

export function campaignsPayload(state: StateDoc): CampaignsPayload {
  return { campaigns: campaignRollup(state) };
}

export function campaignPayload(state: StateDoc, campaignId: string): CampaignDetailPayload | null {
  const rollup = campaignRollup(state).find((candidate) => candidate.campaignId === campaignId);
  if (!rollup) return null;
  const campaign = state.campaigns.find((candidate) => candidate.id === campaignId);
  if (!campaign) return null;
  const people = peoplePayload(state).people;
  const targets = state.targets
    .filter((target) => target.campaignId === campaignId)
    .sort((a, b) => b.score - a.score)
    .flatMap((target) => {
      const person = people.find((candidate) => candidate.id === target.personId);
      if (!person) return [];
      return [{ ...person, score: target.score, status: target.status, targetUpdatedAt: target.updatedAt }];
    });
  return {
    campaign: {
      ...rollup,
      jobDescription: campaign.jobDescription,
      jobUrl: campaign.jobUrl ?? null,
      companyUrl: campaign.companyUrl ?? null,
    },
    targets,
  };
}

export function perfPayload(state: StateDoc, groupBy: GroupBy, now: Date): PerfPayload {
  const input: Input = state;
  return {
    funnel: funnel(input).steps,
    overTime: ratesOverTime(input, { bucket: 'day' }),
    groups: groupRates(input, groupBy),
    scores: scoreDistribution(input),
    pacing: { rows: pacingStatus(input, now).rows },
  };
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/dashboard/api.test.ts`
Expected: PASS (6 tests).

- [ ] **Step 5: Run the dashboard server tests again and the whole suite**

Run: `npm test && npm run typecheck`
Expected: PASS. The `summaryPayload` type now flows into `server.ts`, which no longer accepts the stub.

- [ ] **Step 6: Commit**

```bash
git add src/dashboard/api.ts tests/dashboard/api.test.ts
git commit -m "feat: build dashboard API payloads"
```

---

### Task 8: Number and age formatting for the UI

**Files:**
- Create: `src/ui/format.ts`
- Test: `tests/ui/format.test.ts`

**Interfaces:**
- Consumes: nothing.
- Produces: `formatCount(value: number): string`, `formatPercent(value: number): string`, `formatAge(at: string, now: Date): string`.

- [ ] **Step 1: Write the failing test**

Create `tests/ui/format.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { formatAge, formatCount, formatPercent } from '../../src/ui/format.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

describe('formatCount', () => {
  it('formats integers and refuses to print NaN', () => {
    expect(formatCount(0)).toBe('0');
    expect(formatCount(1234)).toBe('1,234');
    expect(formatCount(Number.NaN)).toBe('0');
    expect(formatCount(Number.POSITIVE_INFINITY)).toBe('0');
  });
});

describe('formatPercent', () => {
  it('formats a rate and refuses to print NaN', () => {
    expect(formatPercent(0)).toBe('0%');
    expect(formatPercent(67)).toBe('67%');
    expect(formatPercent(Number.NaN)).toBe('0%');
  });
});

describe('formatAge', () => {
  it('describes recent and older timestamps in words', () => {
    expect(formatAge('2026-10-20T11:59:30.000Z', NOW)).toBe('just now');
    expect(formatAge('2026-10-20T11:45:00.000Z', NOW)).toBe('15 minutes ago');
    expect(formatAge('2026-10-20T09:00:00.000Z', NOW)).toBe('3 hours ago');
    expect(formatAge('2026-10-18T12:00:00.000Z', NOW)).toBe('2 days ago');
  });

  it('singularises one unit and describes a future time', () => {
    expect(formatAge('2026-10-19T12:00:00.000Z', NOW)).toBe('1 day ago');
    expect(formatAge('2026-10-20T12:10:00.000Z', NOW)).toBe('in 10 minutes');
  });

  it('returns an empty string for an unparseable timestamp', () => {
    expect(formatAge('not a date', NOW)).toBe('');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/format.test.ts`
Expected: FAIL — cannot resolve `../../src/ui/format.js`.

- [ ] **Step 3: Write the implementation**

Create `src/ui/format.ts`:

```ts
/** Never renders NaN or Infinity: a chart label is not worth a broken number. */
export function formatCount(value: number): string {
  if (!Number.isFinite(value)) return '0';
  return Math.round(value).toLocaleString('en-US');
}

export function formatPercent(value: number): string {
  if (!Number.isFinite(value)) return '0%';
  return `${Math.round(value)}%`;
}

const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;

function unit(count: number, name: string): string {
  return `${count} ${name}${count === 1 ? '' : 's'}`;
}

/** A human age for a card, or an empty string when the timestamp is unusable. */
export function formatAge(at: string, now: Date): string {
  const then = new Date(at);
  if (Number.isNaN(then.getTime())) return '';
  const delta = now.getTime() - then.getTime();
  const future = delta < 0;
  const magnitude = Math.abs(delta);
  const phrase = magnitude < MINUTE ? 'just now'
    : magnitude < HOUR ? unit(Math.round(magnitude / MINUTE), 'minute')
    : magnitude < DAY ? unit(Math.round(magnitude / HOUR), 'hour')
    : unit(Math.round(magnitude / DAY), 'day');
  if (phrase === 'just now') return phrase;
  return future ? `in ${phrase}` : `${phrase} ago`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/format.test.ts`
Expected: PASS (6 tests). Covers Review Focus item 1 for the UI.

- [ ] **Step 5: Commit**

```bash
git add src/ui/format.ts tests/ui/format.test.ts
git commit -m "feat: add UI number and age formatting"
```

---

### Task 9: SVG chart builders

**Files:**
- Create: `src/ui/charts.ts`
- Test: `tests/ui/charts.test.ts`

**Interfaces:**
- Consumes: `ScoreBucket`, `FunnelStep` from `src/domain/analytics.js`.
- Produces: `Bar`, `renderBarChart(bars: Bar[], opts?: { width?; height?; cap?; capLabel? }): string`, `LineSeries`, `renderLineChart(series: LineSeries[], opts?: { width?; height? }): string`, `renderFunnel(steps: FunnelStep[], opts?: { width?; height? }): string`, `renderHistogram(buckets: ScoreBucket[], opts?: { width?; height? }): string`. Every function returns `''` when there is nothing to draw.

- [ ] **Step 1: Write the failing test**

Create `tests/ui/charts.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { renderBarChart, renderFunnel, renderHistogram, renderLineChart } from '../../src/ui/charts.js';

const step = (key: 'discovered' | 'invited', count: number, conversion: number | null) => ({ key, label: key, count, conversionFromPrevious: conversion });

describe('renderBarChart', () => {
  it('draws one bar per datum and escapes labels', () => {
    const svg = renderBarChart([{ label: 'Acme <Ltd>', value: 3 }, { label: 'Globex', value: 1 }]);
    expect(svg.startsWith('<svg')).toBe(true);
    expect(svg.match(/<rect/g)).toHaveLength(2);
    expect(svg).toContain('Acme &lt;Ltd&gt;');
  });

  it('returns nothing for no data', () => {
    expect(renderBarChart([])).toBe('');
  });

  it('never emits NaN for a non-finite value', () => {
    const svg = renderBarChart([{ label: 'x', value: Number.NaN }, { label: 'y', value: Number.POSITIVE_INFINITY }]);
    expect(svg).not.toContain('NaN');
    expect(svg).not.toContain('Infinity');
  });

  it('draws a cap line when a cap is given', () => {
    const svg = renderBarChart([{ label: 'invites', value: 4 }], { cap: 10, capLabel: 'cap 10' });
    expect(svg).toContain('stroke-dasharray');
    expect(svg).toContain('cap 10');
  });
});

describe('renderLineChart', () => {
  it('draws a path and a point per datum across two series', () => {
    const svg = renderLineChart([
      { name: 'accept', points: [{ x: '2026-10-01', y: 50 }, { x: '2026-10-02', y: 75 }] },
      { name: 'reply', points: [{ x: '2026-10-01', y: 0 }] },
    ]);
    expect(svg.match(/<path/g)).toHaveLength(2);
    expect(svg.match(/<circle/g)).toHaveLength(3);
  });

  it('returns nothing when every series is empty', () => {
    expect(renderLineChart([{ name: 'accept', points: [] }])).toBe('');
  });
});

describe('renderFunnel', () => {
  it('scales each step to the first step and labels the conversion', () => {
    const svg = renderFunnel([step('discovered', 48, null), step('invited', 12, 25)]);
    expect(svg.match(/<rect/g)).toHaveLength(2);
    expect(svg).toContain('25%');
    expect(svg).toContain('48');
  });

  it('returns nothing for no steps', () => {
    expect(renderFunnel([])).toBe('');
  });

  it('survives a zero-width funnel without NaN', () => {
    const svg = renderFunnel([step('discovered', 0, null), step('invited', 0, 0)]);
    expect(svg).not.toContain('NaN');
  });
});

describe('renderHistogram', () => {
  it('draws one stacked segment per non-zero part and labels the bucket', () => {
    const svg = renderHistogram([
      { min: 0, max: 9, count: 2, parts: { functionRelevance: 10, persona: 4, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0 } },
      { min: 10, max: 19, count: 1, parts: { functionRelevance: 12, persona: 3, degreeBonus: 2, mutualBonus: 0, unknownTitlePenalty: -5 } },
    ]);
    expect(svg.match(/<rect/g)).toHaveLength(4);
    expect(svg).toContain('0-9');
    expect(svg).not.toContain('NaN');
  });

  it('returns nothing for no buckets', () => {
    expect(renderHistogram([])).toBe('');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/charts.test.ts`
Expected: FAIL — cannot resolve `../../src/ui/charts.js`.

- [ ] **Step 3: Write the implementation**

Create `src/ui/charts.ts`:

```ts
import type { FunnelStep, ScoreBucket, ScoreParts } from '../domain/analytics.js';

const COLORS = ['#5b8def', '#7d5bef', '#2fb3a3', '#e0a34a', '#d2604f', '#8a8f98'];
const PAD = { top: 14, right: 14, bottom: 30, left: 40 };

function esc(text: string): string {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function finite(value: number, fallback = 0): number {
  return Number.isFinite(value) ? value : fallback;
}

function frame(width: number, height: number, body: string): string {
  return `<svg viewBox="0 0 ${width} ${height}" width="100%" height="${height}" preserveAspectRatio="none" role="img">${body}</svg>`;
}

function plot(width: number, height: number): { w: number; h: number; x0: number; y0: number } {
  return { w: width - PAD.left - PAD.right, h: height - PAD.top - PAD.bottom, x0: PAD.left, y0: PAD.top + height - PAD.top - PAD.bottom };
}

function bar(x: number, y: number, w: number, h: number, color: string, title: string): string {
  return `<rect x="${x.toFixed(1)}" y="${y.toFixed(1)}" width="${Math.max(0, w).toFixed(1)}" height="${Math.max(0, h).toFixed(1)}" rx="2" fill="${color}"><title>${esc(title)}</title></rect>`;
}

function label(x: number, y: number, text: string, anchor = 'middle'): string {
  return `<text x="${x.toFixed(1)}" y="${y.toFixed(1)}" text-anchor="${anchor}" font-size="10" fill="currentColor" opacity="0.75">${esc(text)}</text>`;
}

export interface Bar { label: string; value: number; color?: string }

export function renderBarChart(bars: Bar[], opts: { width?: number; height?: number; cap?: number; capLabel?: string } = {}): string {
  if (bars.length === 0) return '';
  const width = opts.width ?? 340;
  const height = opts.height ?? 190;
  const { w, h, x0, y0 } = plot(width, height);
  const max = Math.max(opts.cap ?? 0, ...bars.map((entry) => finite(entry.value)), 1);
  const slot = w / bars.length;
  const body: string[] = [`<line x1="${x0}" y1="${(y0 + h).toFixed(1)}" x2="${(x0 + w).toFixed(1)}" y2="${(y0 + h).toFixed(1)}" stroke="currentColor" opacity="0.25"/>`];

  bars.forEach((entry, index) => {
    const value = finite(entry.value);
    const barHeight = (value / max) * h;
    const x = x0 + index * slot + slot * 0.15;
    const barWidth = slot * 0.7;
    body.push(bar(x, y0 + h - barHeight, barWidth, barHeight, entry.color ?? COLORS[index % COLORS.length] ?? '#5b8def', `${entry.label}: ${value}`));
    body.push(label(x + barWidth / 2, height - 9, entry.label));
  });

  if (opts.cap !== undefined && opts.cap > 0) {
    const capY = y0 + h - Math.min(1, opts.cap / max) * h;
    body.push(`<line x1="${x0}" y1="${capY.toFixed(1)}" x2="${(x0 + w).toFixed(1)}" y2="${capY.toFixed(1)}" stroke="currentColor" stroke-dasharray="4 3" opacity="0.7"/>`);
    body.push(label(x0 + w, capY - 5, opts.capLabel ?? `cap ${opts.cap}`, 'end'));
  }

  return frame(width, height, body.join(''));
}

export interface LineSeries { name: string; color?: string; points: Array<{ x: string; y: number }> }

export function renderLineChart(series: LineSeries[], opts: { width?: number; height?: number } = {}): string {
  const usable = series.filter((entry) => entry.points.length > 0);
  if (usable.length === 0) return '';
  const width = opts.width ?? 520;
  const height = opts.height ?? 210;
  const { w, h, x0, y0 } = plot(width, height);
  const maxY = Math.max(...usable.flatMap((entry) => entry.points.map((point) => finite(point.y))), 1);
  const count = Math.max(...usable.map((entry) => entry.points.length));
  const stepX = count <= 1 ? 0 : w / (count - 1);
  const body: string[] = [`<line x1="${x0}" y1="${(y0 + h).toFixed(1)}" x2="${(x0 + w).toFixed(1)}" y2="${(y0 + h).toFixed(1)}" stroke="currentColor" opacity="0.25"/>`];

  usable.forEach((entry, seriesIndex) => {
    const color = entry.color ?? COLORS[seriesIndex % COLORS.length] ?? '#5b8def';
    const place = (index: number): { x: number; y: number } => ({
      x: x0 + (count <= 1 ? w / 2 : index * stepX),
      y: y0 + h - (finite(entry.points[index]?.y) / maxY) * h,
    });
    const path = entry.points.map((_point, index) => {
      const at = place(index);
      return `${index === 0 ? 'M' : 'L'}${at.x.toFixed(1)} ${at.y.toFixed(1)}`;
    }).join(' ');
    body.push(`<path d="${path}" fill="none" stroke="${color}" stroke-width="2"><title>${esc(entry.name)}</title></path>`);
    entry.points.forEach((point, index) => {
      const at = place(index);
      body.push(`<circle cx="${at.x.toFixed(1)}" cy="${at.y.toFixed(1)}" r="2.5" fill="${color}"><title>${esc(`${point.x} ${entry.name}: ${finite(point.y)}%`)}</title></circle>`);
    });
  });

  const first = usable[0]?.points[0]?.x ?? '';
  const last = usable[0]?.points.at(-1)?.x ?? '';
  body.push(label(x0, height - 9, first, 'start'));
  body.push(label(x0 + w, height - 9, last, 'end'));

  return frame(width, height, body.join(''));
}

export function renderFunnel(steps: FunnelStep[], opts: { width?: number; height?: number } = {}): string {
  if (steps.length === 0) return '';
  const width = opts.width ?? 520;
  const height = opts.height ?? 220;
  const { w, h, x0, y0 } = plot(width, height);
  const first = Math.max(1, finite(steps[0]?.count, 0));
  const slot = w / steps.length;
  const body: string[] = [];

  steps.forEach((stage, index) => {
    const count = finite(stage.count);
    const barHeight = (count / first) * h;
    const x = x0 + index * slot + slot * 0.12;
    const barWidth = slot * 0.76;
    body.push(bar(x, y0 + h - barHeight, barWidth, barHeight, COLORS[index % COLORS.length] ?? '#5b8def', `${stage.label}: ${count}`));
    body.push(label(x + barWidth / 2, y0 + h - barHeight - 6, String(count)));
    const conversion = stage.conversionFromPrevious === null ? '' : `${finite(stage.conversionFromPrevious)}%`;
    body.push(label(x + barWidth / 2, height - 9, conversion ? `${stage.label} ${conversion}` : stage.label));
  });

  return frame(width, height, body.join(''));
}

const PART_ORDER: Array<{ key: keyof ScoreParts; name: string; color: string }> = [
  { key: 'functionRelevance', name: 'function relevance', color: COLORS[0] as string },
  { key: 'persona', name: 'persona', color: COLORS[1] as string },
  { key: 'degreeBonus', name: 'degree bonus', color: COLORS[2] as string },
  { key: 'mutualBonus', name: 'mutual connections', color: COLORS[3] as string },
  { key: 'unknownTitlePenalty', name: 'unknown title penalty', color: COLORS[4] as string },
];

export function renderHistogram(buckets: ScoreBucket[], opts: { width?: number; height?: number } = {}): string {
  if (buckets.length === 0) return '';
  const width = opts.width ?? 520;
  const height = opts.height ?? 210;
  const { w, h, x0, y0 } = plot(width, height);
  const totals = buckets.map((bucket) => PART_ORDER.reduce((sum, part) => sum + Math.max(0, finite(bucket.parts[part.key])), 0));
  const max = Math.max(...totals, 1);
  const slot = w / buckets.length;
  const body: string[] = [`<line x1="${x0}" y1="${(y0 + h).toFixed(1)}" x2="${(x0 + w).toFixed(1)}" y2="${(y0 + h).toFixed(1)}" stroke="currentColor" opacity="0.25"/>`];

  buckets.forEach((bucket, index) => {
    const x = x0 + index * slot + slot * 0.15;
    const barWidth = slot * 0.7;
    let cursor = y0 + h;
    for (const part of PART_ORDER) {
      const value = Math.max(0, finite(bucket.parts[part.key]));
      if (value === 0) continue;
      const segmentHeight = (value / max) * h;
      cursor -= segmentHeight;
      body.push(bar(x, cursor, barWidth, segmentHeight, part.color, `${part.name}: ${value}`));
    }
    body.push(label(x + barWidth / 2, height - 9, `${bucket.min}-${bucket.max} (${bucket.count})`));
  });

  return frame(width, height, body.join(''));
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/charts.test.ts`
Expected: PASS (11 tests). Covers Review Focus item 1 for charts.

- [ ] **Step 5: Commit**

```bash
git add src/ui/charts.ts tests/ui/charts.test.ts
git commit -m "feat: add dependency-free SVG chart builders"
```

---

### Task 10: The Today view

**Files:**
- Create: `src/ui/today.ts`
- Test: `tests/ui/today.test.ts`

**Interfaces:**
- Consumes: `SummaryPayload` from `src/dashboard/api.js`; `formatAge`, `formatCount`, `formatPercent` (Task 8); `renderFunnel` (Task 9).
- Produces: `renderToday(payload: SummaryPayload, now: Date): string` (an HTML string).

- [ ] **Step 1: Write the failing test**

Create `tests/ui/today.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { renderToday } from '../../src/ui/today.js';
import type { SummaryPayload } from '../../src/dashboard/api.js';

const NOW = new Date('2026-10-20T12:00:00.000Z');

function payload(patch: Partial<SummaryPayload> = {}): SummaryPayload {
  return {
    generatedAt: NOW.toISOString(),
    counts: { people: 3, campaigns: 1, jobsNew: 2, targets: 3, sent: 1, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0, pendingApprovals: 0 },
    funnel: [
      { key: 'discovered', label: 'Discovered', count: 3, conversionFromPrevious: null },
      { key: 'invited', label: 'Invited', count: 1, conversionFromPrevious: 33 },
    ],
    rungs: {
      groups: [
        { rung: 'accepted_not_messaged', label: 'Accepted — message them', entries: [{
          rung: 'accepted_not_messaged', personId: 'per_1', campaignId: 'cmp_1', title: 'Dana Reed',
          subtitle: 'Staff Engineer · Acme', at: '2026-10-18T12:00:00.000Z', mediaKey: 'dana-reed', score: 61, status: 'connected',
        }] },
        { rung: 'replied_awaiting', label: 'Replied — your turn', entries: [] },
        { rung: 'drafted_unsent', label: 'Drafted, never sent', entries: [] },
        { rung: 'new_jobs', label: 'New jobs, not applied', entries: [{
          rung: 'new_jobs', jobId: 'job_1', title: 'Data Engineer', subtitle: 'Acme · Edmonton · hybrid',
          at: '2026-10-19T12:00:00.000Z', mediaKey: 'acme',
        }] },
        { rung: 'high_score_uncontacted', label: 'High score, never contacted', entries: [] },
      ],
      pendingApprovals: 2,
    },
    pacing: { rows: [{ kind: 'invite', label: 'connection requests', today: 1, week: 1, dailyCap: 10, weeklyCap: 40 }] },
    scores: { buckets: [], total: 0, min: 0, max: 0 },
    ...patch,
  };
}

describe('renderToday', () => {
  it('renders every rung, including the empty ones', () => {
    const html = renderToday(payload(), NOW);
    for (const label of ['Accepted — message them', 'Replied — your turn', 'Drafted, never sent', 'New jobs, not applied', 'High score, never contacted']) {
      expect(html).toContain(label);
    }
    expect(html.match(/No one here yet|Nothing here yet|empty/g)?.length).toBeGreaterThanOrEqual(3);
  });

  it('points a person card at its media route and shows an age', () => {
    const html = renderToday(payload(), NOW);
    expect(html).toContain('src="/media/person/dana-reed"');
    expect(html).toContain('2 days ago');
    expect(html).toContain('Dana Reed');
  });

  it('renders a monogram instead of an image when there is no media key', () => {
    const base = payload();
    const groups = base.rungs.groups.map((group) => ({ ...group, entries: group.entries.map((entry) => ({ ...entry, mediaKey: null })) }));
    const html = renderToday({ ...base, rungs: { ...base.rungs, groups } }, NOW);
    expect(html).not.toContain('<img');
    expect(html).toContain('class="monogram"');
  });

  it('shows the top-strip counts and the funnel', () => {
    const html = renderToday(payload(), NOW);
    expect(html).toContain('2 pending approvals');
    expect(html).toContain('<svg');
  });

  it('escapes a hostile name so it cannot inject markup', () => {
    const base = payload();
    const groups = base.rungs.groups.map((group) => ({
      ...group,
      entries: group.entries.map((entry) => ({ ...entry, title: '<img src=x onerror=alert(1)>' })),
    }));
    const html = renderToday({ ...base, rungs: { ...base.rungs, groups } }, NOW);
    expect(html).not.toContain('onerror=alert(1)');
    expect(html).toContain('&lt;img');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/today.test.ts`
Expected: FAIL — cannot resolve `../../src/ui/today.js`.

- [ ] **Step 3: Write the implementation**

Create `src/ui/today.ts`:

```ts
import type { SummaryPayload } from '../dashboard/api.js';
import { renderFunnel } from './charts.js';
import { formatAge, formatCount, formatPercent } from './format.js';
import { escapeHtml, mediaImg, rungCards } from './render-kit.js';

const EMPTY_BY_RUNG: Record<string, string> = {
  accepted_not_messaged: 'No one yet. Check accepted connections after your next batch of invites.',
  replied_awaiting: 'No replies waiting on you.',
  drafted_unsent: 'Nothing drafted and left unsent.',
  new_jobs: 'Nothing here yet. Run a job search from your AI client.',
  high_score_uncontacted: 'No uncontacted high scorers. Search for people in a campaign to fill this.',
};

export function renderToday(payload: SummaryPayload, now: Date): string {
  const { counts, rungs, funnel, pacing } = payload;

  const strip = [
    { label: 'sent', value: formatCount(counts.sent) },
    { label: 'accepted', value: formatCount(counts.accepted) },
    { label: 'replied', value: formatCount(counts.replied) },
    { label: 'accept rate', value: formatPercent(counts.acceptRate) },
    { label: 'people', value: formatCount(counts.people) },
    { label: 'jobs new', value: formatCount(counts.jobsNew) },
    { label: 'pending approvals', value: formatCount(counts.pendingApprovals) },
  ].map((cell) => `<div class="stat"><span class="stat-value">${cell.value}</span><span class="stat-label">${escapeHtml(cell.label)}</span></div>`).join('');

  const sections = rungs.groups.map((group) => `
    <section class="rung" data-rung="${group.rung}">
      <h2>${escapeHtml(group.label)} <span class="count">${formatCount(group.entries.length)}</span></h2>
      ${group.entries.length === 0
        ? `<p class="empty">${escapeHtml(EMPTY_BY_RUNG[group.rung] ?? 'Nothing here yet.')}</p>`
        : `<div class="cards">${group.entries.map((entry) => rungCards(entry, now)).join('')}</div>`}
    </section>`).join('');

  const pacingSvg = pacing.rows.length === 0 ? '' : renderPacingRows(pacing.rows);

  return `
    <div class="top-strip">${strip}</div>
    <div class="panel">
      <h2>Funnel</h2>
      ${renderFunnel(funnel)}
    </div>
    <div class="panel">
      <h2>Pacing today</h2>
      ${pacingSvg}
    </div>
    <div class="ladder">${sections}</div>`;
}

function renderPacingRows(rows: SummaryPayload['pacing']['rows']): string {
  return rows.map((row) => {
    const daily = row.dailyCap === 0 ? 0 : Math.min(100, Math.round((row.today / row.dailyCap) * 100));
    const weekly = row.weeklyCap ? ` · ${formatCount(row.week)}/${formatCount(row.weeklyCap)} this week` : '';
    return `<div class="pacing">
      <span class="pacing-label">${escapeHtml(row.label)}</span>
      <span class="pacing-count">${formatCount(row.today)}/${formatCount(row.dailyCap)} today${weekly}</span>
      <span class="pacing-bar" aria-hidden="true"><i style="width:${daily}%"></i></span>
    </div>`;
  }).join('');
}

export { mediaImg };
```

Create `src/ui/render-kit.ts` — the pieces every view shares:

```ts
import type { RungEntry } from '../domain/analytics.js';
import { formatAge, formatCount } from './format.js';

export function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;').replace(/'/g, '&#39;');
}

/**
 * A picture when one was captured, a monogram otherwise. `loading="lazy"` keeps a
 * long ladder cheap, and the `<img>` is styled to a fixed box so a missing file
 * collapses to the monogram rather than reflowing the card.
 */
export function mediaImg(kind: 'person' | 'company', mediaKey: string | null, label: string): string {
  if (mediaKey === null) return `<span class="monogram" aria-hidden="true">${escapeHtml(initialsOf(label))}</span>`;
  return `<img class="avatar" src="/media/${kind}/${encodeURIComponent(mediaKey)}" alt="" loading="lazy">`;
}

export function initialsOf(label: string): string {
  const parts = label.trim().split(/\s+/).filter(Boolean);
  return parts.slice(0, 2).map((part) => part[0]?.toUpperCase() ?? '').join('') || '?';
}

export function chip(text: string, kind = ''): string {
  return `<span class="chip ${kind}">${escapeHtml(text)}</span>`;
}

/** One card for a ladder entry: picture, title, subtitle, chips, and the age. */
export function rungCards(entry: RungEntry, now: Date): string {
  const kind = entry.personId ? 'person' : 'company';
  const chips = [
    entry.score === undefined ? '' : chip(`score ${formatCount(entry.score)}`),
    entry.status === undefined ? '' : chip(entry.status, `status-${entry.status}`),
    entry.detail === undefined ? '' : chip(entry.detail),
  ].filter(Boolean).join('');
  const age = formatAge(entry.at, now);
  return `<article class="card" data-key="${escapeHtml(entry.personId ?? entry.jobId ?? '')}">
    <div class="media">${mediaImg(kind, entry.mediaKey, entry.title)}</div>
    <div class="card-body">
      <h3>${escapeHtml(entry.title)}</h3>
      <p class="subtitle">${escapeHtml(entry.subtitle)}</p>
      <div class="chips">${chips}${age === '' ? '' : chip(age)}</div>
    </div>
  </article>`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/today.test.ts`
Expected: PASS (5 tests). Covers Review Focus item 4 for the monogram fallback.

- [ ] **Step 5: Commit**

```bash
git add src/ui/today.ts src/ui/render-kit.ts tests/ui/today.test.ts
git commit -m "feat: render the cockpit action ladder"
```

---

### Task 11: The Performance view

**Files:**
- Create: `src/ui/performance.ts`
- Test: `tests/ui/performance.test.ts`

**Interfaces:**
- Consumes: `PerfPayload` from `src/dashboard/api.js`; `renderBarChart`, `renderFunnel`, `renderHistogram`, `renderLineChart` (Task 9); `escapeHtml`/`formatCount` (`render-kit.ts`, Task 10).
- Produces: `renderPerformance(payload: PerfPayload, groupBy: 'variant' | 'company' | 'day'): string`.

- [ ] **Step 1: Write the failing test**

Create `tests/ui/performance.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { renderPerformance } from '../../src/ui/performance.js';
import type { PerfPayload } from '../../src/dashboard/api.js';

const base: PerfPayload = {
  funnel: [
    { key: 'discovered', label: 'Discovered', count: 48, conversionFromPrevious: null },
    { key: 'invited', label: 'Invited', count: 0, conversionFromPrevious: 0 },
  ],
  overTime: [],
  groups: { groupBy: 'variant', groups: [], totals: { sent: 0, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 } },
  scores: { buckets: [], total: 0, min: 0, max: 0 },
  pacing: { rows: [{ kind: 'invite', label: 'connection requests', today: 0, week: 0, dailyCap: 10, weeklyCap: 40 }] },
};

describe('renderPerformance', () => {
  it('shows an explicit empty state for a variant grouping with no variants', () => {
    const html = renderPerformance(base, 'variant');
    expect(html).toContain('No variants yet');
    expect(html).toContain('Discovered');
  });

  it('says there is no activity yet instead of drawing an empty line chart', () => {
    const html = renderPerformance(base, 'company');
    expect(html).toContain('No sends yet');
    expect(html.match(/<svg/g)?.length).toBe(1); // only the funnel
  });

  it('draws bars, a line, and a histogram once there is data', () => {
    const rich: PerfPayload = {
      ...base,
      overTime: [
        { bucket: '2026-10-19', sent: 1, accepted: 1, replied: 0, acceptRate: 100, replyRate: 0 },
        { bucket: '2026-10-20', sent: 2, accepted: 0, replied: 1, acceptRate: 0, replyRate: 50 },
      ],
      groups: {
        groupBy: 'variant',
        groups: [
          { key: 'direct', sent: 2, accepted: 1, replied: 1, acceptRate: 50, replyRate: 50 },
          { key: 'none', sent: 1, accepted: 0, replied: 0, acceptRate: 0, replyRate: 0 },
        ],
        totals: { sent: 3, accepted: 1, replied: 1, acceptRate: 33, replyRate: 33 },
      },
      scores: { buckets: [{ min: 0, max: 9, count: 1, parts: { functionRelevance: 8, persona: 0, degreeBonus: 0, mutualBonus: 0, unknownTitlePenalty: 0 } }], total: 1, min: 8, max: 8 },
      pacing: { rows: [{ kind: 'invite', label: 'connection requests', today: 3, week: 3, dailyCap: 10, weeklyCap: 40 }] },
    };
    const html = renderPerformance(rich, 'variant');
    expect(html.match(/<svg/g)?.length).toBe(4);
    expect(html).toContain('direct');
    expect(html).toContain('cap 10');
  });

  it('says there are no scores when no targets exist', () => {
    expect(renderPerformance(base, 'variant')).toContain('No scored targets yet');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/performance.test.ts`
Expected: FAIL — cannot resolve `../../src/ui/performance.js`.

- [ ] **Step 3: Write the implementation**

Create `src/ui/performance.ts`:

```ts
import type { PerfPayload } from '../dashboard/api.js';
import { renderBarChart, renderFunnel, renderHistogram, renderLineChart } from './charts.js';
import { formatCount, formatPercent } from './format.js';
import { escapeHtml } from './render-kit.js';

function panel(title: string, body: string, note = ''): string {
  return `<div class="panel"><h2>${escapeHtml(title)}</h2>${body}${note === '' ? '' : `<p class="note">${escapeHtml(note)}</p>`}</div>`;
}

export function renderPerformance(payload: PerfPayload, groupBy: 'variant' | 'company' | 'day'): string {
  const { funnel, overTime, groups, scores, pacing } = payload;

  const groupBars = groups.groups.length === 0
    ? `<p class="empty">No variants yet. Save one from your AI client with save_variant.</p>`
    : `${renderBarChart(groups.groups.map((group) => ({ label: group.key, value: group.acceptRate })))}<table class="mini"><thead><tr><th>${escapeHtml(groupBy)}</th><th>sent</th><th>accepted</th><th>replied</th><th>accept</th><th>reply</th></tr></thead><tbody>${groups.groups
      .map((group) => `<tr><td>${escapeHtml(group.key)}</td><td>${formatCount(group.sent)}</td><td>${formatCount(group.accepted)}</td><td>${formatCount(group.replied)}</td><td>${formatPercent(group.acceptRate)}</td><td>${formatPercent(group.replyRate)}</td></tr>`)
      .join('')}</tbody></table>`;

  const overTimeBlock = overTime.length === 0
    ? `<p class="empty">No sends yet. Rates appear after the first connection request or message.</p>`
    : renderLineChart([
      { name: 'accept rate', points: overTime.map((point) => ({ x: point.bucket, y: point.acceptRate })) },
      { name: 'reply rate', points: overTime.map((point) => ({ x: point.bucket, y: point.replyRate })) },
    ]);

  const scoreBlock = scores.buckets.length === 0
    ? `<p class="empty">No scored targets yet. Search for people in a campaign first.</p>`
    : renderHistogram(scores.buckets);

  const pacingBlock = pacing.rows.map((row) => {
    const bars = [
      { label: 'today', value: row.today },
      ...(row.weeklyCap === null ? [] : [{ label: 'week', value: row.week }]),
    ];
    return `<h3>${escapeHtml(row.label)}</h3>${renderBarChart(bars, { cap: row.weeklyCap ?? row.dailyCap, capLabel: `cap ${formatCount(row.weeklyCap ?? row.dailyCap)}` })}`;
  }).join('');

  return [
    panel('Funnel', renderFunnel(funnel)),
    panel('Rates over time', overTimeBlock),
    panel(`By ${groupBy}`, groupBars),
    panel('Target score composition', scoreBlock, 'Each bar is a score bucket; colours split the score into its parts.'),
    panel('Pacing against caps', pacingBlock),
  ].join('');
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/performance.test.ts`
Expected: PASS (4 tests).

- [ ] **Step 5: Commit**

```bash
git add src/ui/performance.ts tests/ui/performance.test.ts
git commit -m "feat: render the performance view"
```

---

### Task 12: Campaigns, jobs, and campaign detail tables

**Files:**
- Create: `src/ui/tables.ts`
- Test: `tests/ui/tables.test.ts`

**Interfaces:**
- Consumes: `CampaignsPayload`, `CampaignDetailPayload`, `JobsPayload`, `PeoplePayload` from `src/dashboard/api.js`; `mediaImg`, `escapeHtml`, `chip` (`render-kit.ts`).
- Produces: `renderCampaigns(payload: CampaignsPayload): string`, `renderJobs(payload: JobsPayload): string`, `renderPeople(payload: PeoplePayload): string`, `renderCampaignDetail(payload: CampaignDetailPayload): string`.

- [ ] **Step 1: Write the failing test**

Create `tests/ui/tables.test.ts`:

```ts
import { describe, expect, it } from 'vitest';
import { renderCampaignDetail, renderCampaigns, renderJobs } from '../../src/ui/tables.js';
import type { CampaignDetailPayload, CampaignsPayload, JobsPayload } from '../../src/dashboard/api.js';

const campaigns: CampaignsPayload = {
  campaigns: [{
    campaignId: 'cmp_1', company: 'Acme, Inc.', roleTitle: 'Data Engineer', status: 'active',
    companyMediaKey: 'acme-inc', targets: 12, contacted: 3, accepted: 2, replied: 1, topScore: 61,
  }],
};

const jobs: JobsPayload = {
  jobs: [
    { id: 'job_1', title: 'Data Engineer', company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: 'https://example.com/1', postedText: '1 day ago', postedAt: '2026-10-19T00:00:00.000Z', status: 'new', mediaKey: 'acme' },
    { id: 'job_2', title: 'Platform Engineer', company: 'Globex', location: 'Remote (CA)', workplaceType: 'on_site', url: 'https://example.com/2', postedText: '3 days ago', postedAt: '2026-10-17T00:00:00.000Z', status: 'applied', mediaKey: null },
  ],
};

describe('renderCampaigns', () => {
  it('links each campaign and shows its rollup', () => {
    const html = renderCampaigns(campaigns);
    expect(html).toContain('data-campaign="cmp_1"');
    expect(html).toContain('Acme, Inc.');
    expect(html).toContain('61');
  });

  it('shows a company logo when captured and a monogram when not', () => {
    const html = renderCampaigns(campaigns);
    expect(html).toContain('src="/media/company/acme-inc"');
    const without: CampaignsPayload = { campaigns: [{ ...campaigns.campaigns[0]!, companyMediaKey: 'globex' }] };
    expect(renderCampaigns(without)).toContain('class="monogram"');
  });

  it('renders an empty state for no campaigns', () => {
    expect(renderCampaigns({ campaigns: [] })).toContain('No campaigns yet');
  });
});

describe('renderJobs', () => {
  it('shows workplace type, status, and a link to the posting', () => {
    const html = renderJobs(jobs);
    expect(html).toContain('hybrid');
    expect(html).toContain('on site');
    expect(html).toContain('https://example.com/1');
    expect(html).toContain('applied');
  });

  it('renders an empty state for no jobs', () => {
    expect(renderJobs({ jobs: [] })).toContain('No jobs yet');
  });
});

describe('renderCampaignDetail', () => {
  it('lists ranked targets with score breakdown parts', () => {
    const detail: CampaignDetailPayload = {
      campaign: { ...campaigns.campaigns[0]!, jobDescription: 'jd', jobUrl: null, companyUrl: 'https://www.linkedin.com/company/acme/' },
      targets: [{
        id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed',
        profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'none', location: null,
        score: 61, status: 'requested', campaignId: 'cmp_1', mediaKey: 'dana-reed', targetUpdatedAt: '2026-10-19T00:00:00.000Z',
      }],
    };
    const html = renderCampaignDetail(detail);
    expect(html).toContain('Dana Reed');
    expect(html).toContain('src="/media/person/dana-reed"');
    expect(html).toContain('requested');
  });
});
```

- [ ] **Step 2: Run test to verify it fails**

Run: `npx vitest run tests/ui/tables.test.ts`
Expected: FAIL — cannot resolve `../../src/ui/tables.js`.

- [ ] **Step 3: Write the implementation**

Create `src/ui/tables.ts`:

```ts
import type { CampaignDetailPayload, CampaignsPayload, JobsPayload, PeoplePayload } from '../dashboard/api.js';
import { formatCount } from './format.js';
import { chip, escapeHtml, mediaImg } from './render-kit.js';

function table(headers: string[], rows: string[]): string {
  return `<table class="grid"><thead><tr>${headers.map((header) => `<th>${escapeHtml(header)}</th>`).join('')}</tr></thead><tbody>${rows.join('')}</tbody></table>`;
}

function workplaceLabel(value: string): string {
  return value.replace(/_/g, ' ');
}

export function renderCampaigns(payload: CampaignsPayload): string {
  if (payload.campaigns.length === 0) return '<p class="empty">No campaigns yet. Create one from your AI client.</p>';
  const rows = payload.campaigns.map((campaign) => `<tr data-campaign="${escapeHtml(campaign.campaignId)}">
    <td class="with-media">${mediaImg('company', campaign.companyMediaKey, campaign.company)}<span>${escapeHtml(campaign.company)}</span></td>
    <td>${escapeHtml(campaign.roleTitle)}</td>
    <td>${chip(campaign.status)}</td>
    <td class="num">${formatCount(campaign.targets)}</td>
    <td class="num">${formatCount(campaign.contacted)}</td>
    <td class="num">${formatCount(campaign.accepted)}</td>
    <td class="num">${formatCount(campaign.replied)}</td>
    <td class="num">${campaign.topScore === null ? '—' : formatCount(campaign.topScore)}</td>
    <td><button class="link" data-open-campaign="${escapeHtml(campaign.campaignId)}">detail</button></td>
  </tr>`);
  return table(['company', 'role', 'status', 'targets', 'contacted', 'accepted', 'replied', 'top score', ''], rows);
}

export function renderJobs(payload: JobsPayload): string {
  if (payload.jobs.length === 0) return '<p class="empty">No jobs yet. Run search_jobs from your AI client.</p>';
  const rows = payload.jobs.map((job) => `<tr>
    <td class="with-media">${mediaImg('company', job.mediaKey, job.company)}<span>${escapeHtml(job.company)}</span></td>
    <td><a href="${escapeHtml(job.url)}" rel="noreferrer noopener" target="_blank">${escapeHtml(job.title)}</a></td>
    <td>${escapeHtml(job.location)}</td>
    <td>${escapeHtml(workplaceLabel(job.workplaceType))}</td>
    <td>${escapeHtml(job.postedText)}</td>
    <td>${chip(job.status, `status-${job.status}`)}</td>
  </tr>`);
  return table(['company', 'title', 'location', 'workplace', 'posted', 'status'], rows);
}

export function renderPeople(payload: PeoplePayload): string {
  if (payload.people.length === 0) return '<p class="empty">No people yet. Search for people in a campaign.</p>';
  const rows = payload.people
    .slice()
    .sort((a, b) => (b.score ?? -1) - (a.score ?? -1))
    .map((person) => `<tr>
      <td class="with-media">${mediaImg('person', person.mediaKey, person.name)}<span>${escapeHtml(person.name)}</span></td>
      <td>${escapeHtml(person.headline)}</td>
      <td>${escapeHtml(person.company)}</td>
      <td>${person.degree === null ? '—' : escapeHtml(String(person.degree))}</td>
      <td>${escapeHtml(person.relationship)}</td>
      <td>${person.status === null ? '—' : chip(person.status, `status-${person.status}`)}</td>
      <td class="num">${person.score === null ? '—' : formatCount(person.score)}</td>
      <td><a href="${escapeHtml(person.profileUrl)}" rel="noreferrer noopener" target="_blank">profile</a></td>
    </tr>`);
  return table(['name', 'headline', 'company', 'degree', 'relationship', 'status', 'score', ''], rows);
}

export function renderCampaignDetail(payload: CampaignDetailPayload): string {
  const { campaign, targets } = payload;
  const header = `<div class="detail-head">
    <button class="link" data-back>← all campaigns</button>
    <h2>${escapeHtml(campaign.company)} — ${escapeHtml(campaign.roleTitle)}</h2>
    <div class="chips">${chip(campaign.status)}${chip(`${formatCount(campaign.targets)} targets`)}${chip(`${formatCount(campaign.accepted)} accepted`)}</div>
    ${campaign.jobUrl === null ? '' : `<p class="note"><a href="${escapeHtml(campaign.jobUrl)}" rel="noreferrer noopener" target="_blank">job posting</a></p>`}
  </div>`;
  const body = targets.length === 0
    ? '<p class="empty">No targets in this campaign yet.</p>'
    : table(['name', 'headline', 'company', 'degree', 'relationship', 'status', 'score', ''], targets.map((target) => `<tr>
      <td class="with-media">${mediaImg('person', target.mediaKey, target.name)}<span>${escapeHtml(target.name)}</span></td>
      <td>${escapeHtml(target.headline)}</td>
      <td>${escapeHtml(target.company)}</td>
      <td>${target.degree === null ? '—' : escapeHtml(String(target.degree))}</td>
      <td>${escapeHtml(target.relationship)}</td>
      <td>${chip(target.status, `status-${target.status}`)}</td>
      <td class="num">${formatCount(target.score ?? 0)}</td>
      <td><a href="${escapeHtml(target.profileUrl)}" rel="noreferrer noopener" target="_blank">profile</a></td>
    </tr>`));
  return `${header}${body}`;
}
```

- [ ] **Step 4: Run test to verify it passes**

Run: `npx vitest run tests/ui/tables.test.ts`
Expected: PASS (6 tests). Covers Review Focus item 4 for the tables' monogram fallback.

- [ ] **Step 5: Commit**

```bash
git add src/ui/tables.ts tests/ui/tables.test.ts
git commit -m "feat: render campaign, job, and people tables"
```

---

### Task 13: The shell, styles, and browser wiring

**Files:**
- Create: `web/index.html`
- Create: `web/styles.css`
- Create: `src/ui/main.ts`
- Modify: `src/dashboard/server.ts` (serve `/ui/main.js` — already covered by the `/ui/` prefix route; no change needed)

**Interfaces:**
- Consumes: `renderToday` (Task 10), `renderPerformance` (Task 11), `renderCampaigns`/`renderJobs`/`renderPeople`/`renderCampaignDetail` (Task 12), `PerfPayload`/`SummaryPayload`/etc. from `src/dashboard/api.js`.
- Produces: the served page. This file is deliberately thin: fetch JSON, inject strings, switch tabs. It is the one UI file with no unit tests, and it must stay too small to need them.

- [ ] **Step 1: Write the shell**

Create `web/index.html`:

```html
<!doctype html>
<html lang="en">
<head>
  <meta charset="utf-8">
  <meta name="viewport" content="width=device-width, initial-scale=1">
  <title>LinkedIn outreach cockpit</title>
  <link rel="stylesheet" href="/styles.css">
</head>
<body>
  <header class="bar">
    <h1>Outreach cockpit</h1>
    <nav>
      <button data-tab="today" class="active">Today</button>
      <button data-tab="performance">Performance</button>
      <button data-tab="campaigns">Campaigns</button>
      <button data-tab="jobs">Jobs</button>
      <button data-tab="people">People</button>
    </nav>
    <span class="meta">
      <span id="generated"></span>
      <button id="refresh" class="link">refresh</button>
    </span>
  </header>
  <main id="view"><p class="empty">Loading…</p></main>
  <script type="module" src="/ui/main.js"></script>
</body>
</html>
```

Create `web/styles.css`:

```css
:root {
  --bg: #f7f8fa;
  --panel: #ffffff;
  --ink: #1c2024;
  --muted: #6b7280;
  --line: #e4e7eb;
  --accent: #5b8def;
  --chip: #eef1f5;
  color-scheme: light dark;
}
@media (prefers-color-scheme: dark) {
  :root { --bg: #14171a; --panel: #1c2024; --ink: #e8eaed; --muted: #9aa1ab; --line: #2a2f36; --chip: #262b31; }
}
* { box-sizing: border-box; }
body { margin: 0; background: var(--bg); color: var(--ink); font: 15px/1.5 system-ui, -apple-system, "Segoe UI", sans-serif; }
.bar { position: sticky; top: 0; z-index: 10; display: flex; align-items: center; gap: 16px; padding: 10px 18px; background: var(--panel); border-bottom: 1px solid var(--line); flex-wrap: wrap; }
.bar h1 { font-size: 15px; margin: 0; letter-spacing: 0.02em; text-transform: uppercase; color: var(--muted); }
.bar nav { display: flex; gap: 4px; }
.bar nav button, .link { background: none; border: 0; color: var(--ink); padding: 6px 10px; border-radius: 6px; cursor: pointer; font: inherit; }
.bar nav button.active { background: var(--chip); color: var(--accent); font-weight: 600; }
.link { color: var(--accent); padding: 0; text-decoration: underline; }
.meta { margin-left: auto; display: flex; gap: 12px; align-items: center; color: var(--muted); font-size: 12px; }
main { padding: 18px; max-width: 1200px; margin: 0 auto; display: grid; gap: 16px; }
.top-strip { display: grid; grid-template-columns: repeat(auto-fit, minmax(120px, 1fr)); gap: 10px; }
.stat { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px 12px; display: grid; }
.stat-value { font-size: 22px; font-weight: 600; }
.stat-label { font-size: 12px; color: var(--muted); }
.panel { background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 14px 16px; }
.panel h2 { font-size: 13px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); margin: 0 0 10px; }
.panel h3 { font-size: 12px; color: var(--muted); margin: 14px 0 6px; }
.note { font-size: 12px; color: var(--muted); margin: 8px 0 0; }
.ladder { display: grid; gap: 16px; }
.rung h2 { font-size: 14px; margin: 0 0 8px; }
.rung .count { color: var(--muted); font-weight: 400; margin-left: 6px; }
.cards { display: grid; grid-template-columns: repeat(auto-fill, minmax(280px, 1fr)); gap: 10px; }
.card { display: flex; gap: 10px; background: var(--panel); border: 1px solid var(--line); border-radius: 10px; padding: 10px; }
.card-body { min-width: 0; }
.card h3 { font-size: 14px; margin: 0 0 2px; overflow-wrap: anywhere; }
.subtitle { margin: 0 0 6px; color: var(--muted); font-size: 12px; overflow-wrap: anywhere; }
.chips { display: flex; flex-wrap: wrap; gap: 4px; }
.chip { background: var(--chip); color: var(--muted); border-radius: 999px; padding: 1px 8px; font-size: 11px; white-space: nowrap; }
.chip.status-connected, .chip.status-messaged, .chip.status-replied { color: var(--accent); }
.chip.status-applied { color: #2fb3a3; }
.avatar, .monogram { width: 40px; height: 40px; border-radius: 50%; flex: 0 0 auto; object-fit: cover; background: var(--chip); }
.monogram { display: grid; place-items: center; font-size: 13px; font-weight: 600; color: var(--muted); }
.empty { color: var(--muted); font-size: 13px; margin: 0; }
table.grid, table.mini { width: 100%; border-collapse: collapse; font-size: 13px; }
table.grid th, table.mini th { text-align: left; font-size: 11px; text-transform: uppercase; letter-spacing: 0.04em; color: var(--muted); padding: 6px 8px; border-bottom: 1px solid var(--line); }
table.grid td, table.mini td { padding: 6px 8px; border-bottom: 1px solid var(--line); vertical-align: middle; }
td.num { text-align: right; }
td.with-media { display: flex; align-items: center; gap: 8px; }
td.with-media .avatar, td.with-media .monogram { width: 26px; height: 26px; font-size: 10px; }
td a { color: var(--accent); }
.pacing { display: grid; grid-template-columns: 1fr auto; gap: 4px 12px; align-items: center; margin-bottom: 10px; }
.pacing-bar { grid-column: 1 / -1; height: 6px; background: var(--chip); border-radius: 3px; overflow: hidden; }
.pacing-bar i { display: block; height: 100%; background: var(--accent); }
.detail-head h2 { margin: 6px 0; }
svg text { font-family: inherit; }
```

- [ ] **Step 2: Write the browser entry point**

Create `src/ui/main.ts`:

```ts
import type { CampaignDetailPayload, CampaignsPayload, JobsPayload, PeoplePayload, PerfPayload, SummaryPayload } from '../dashboard/api.js';
import { formatAge } from './format.js';
import { renderPerformance } from './performance.js';
import { renderCampaignDetail, renderCampaigns, renderJobs, renderPeople } from './tables.js';
import { renderToday } from './today.js';

type Tab = 'today' | 'performance' | 'campaigns' | 'jobs' | 'people';
type GroupBy = 'variant' | 'company' | 'day';

const view = document.getElementById('view') as HTMLElement;
const generated = document.getElementById('generated') as HTMLElement;
let tab: Tab = 'today';
let groupBy: GroupBy = 'variant';
let campaignId: string | null = null;

async function get<T>(path: string): Promise<T> {
  const response = await fetch(path, { headers: { accept: 'application/json' } });
  if (!response.ok) throw new Error(`${path}: ${response.status}`);
  return await response.json() as T;
}

function fail(message: string): void {
  view.innerHTML = `<p class="empty">${message}</p>`;
}

async function render(): Promise<void> {
  for (const button of document.querySelectorAll<HTMLButtonElement>('.bar nav button')) {
    button.classList.toggle('active', button.dataset.tab === tab);
  }
  try {
    if (campaignId !== null && tab === 'campaigns') {
      const detail = await get<CampaignDetailPayload>(`/api/campaign/${campaignId}`);
      view.innerHTML = renderCampaignDetail(detail);
      return;
    }
    if (tab === 'today') {
      const payload = await get<SummaryPayload>('/api/summary');
      view.innerHTML = renderToday(payload, new Date());
      generated.textContent = `as of ${formatAge(payload.generatedAt, new Date())}`;
      return;
    }
    if (tab === 'performance') {
      const payload = await get<PerfPayload>(`/api/perf?groupBy=${groupBy}`);
      view.innerHTML = `<div class="panel"><div class="chips">${['variant', 'company', 'day'].map((option) => `<button class="link" data-group="${option}">by ${option}</button>`).join('')}</div></div>${renderPerformance(payload, groupBy)}`;
      return;
    }
    if (tab === 'campaigns') {
      const payload = await get<CampaignsPayload>('/api/campaigns');
      view.innerHTML = `<div class="panel">${renderCampaigns(payload)}</div>`;
      return;
    }
    if (tab === 'jobs') {
      const payload = await get<JobsPayload>('/api/jobs');
      view.innerHTML = `<div class="panel">${renderJobs(payload)}</div>`;
      return;
    }
    const payload = await get<PeoplePayload>('/api/people');
    view.innerHTML = `<div class="panel">${renderPeople(payload)}</div>`;
  } catch (err) {
    fail(err instanceof Error ? err.message : 'could not load the dashboard');
  }
}

// One delegated listener: the render functions stay string builders, so no view
// has to wire its own events.
document.addEventListener('click', (event) => {
  const target = event.target as HTMLElement;
  const tabButton = target.closest<HTMLElement>('[data-tab]');
  if (tabButton?.dataset.tab) { tab = tabButton.dataset.tab as Tab; campaignId = null; void render(); return; }
  const groupButton = target.closest<HTMLElement>('[data-group]');
  if (groupButton?.dataset.group) { groupBy = groupButton.dataset.group as GroupBy; void render(); return; }
  const openButton = target.closest<HTMLElement>('[data-open-campaign]');
  if (openButton?.dataset.openCampaign) { campaignId = openButton.dataset.openCampaign; tab = 'campaigns'; void render(); return; }
  if (target.closest('[data-back]')) { campaignId = null; void render(); return; }
  if (target.id === 'refresh') void render();
});

void render();
```

- [ ] **Step 3: Build and smoke-test in a browser**

Run: `npm run build && npm run dashboard`
Expected: the console prints the URL; opening it shows the header, the Today tab, an empty-state ladder, and a funnel with your real numbers (48 people, 19 new jobs). Switch every tab; nothing should be blank or show `NaN`.

- [ ] **Step 4: Check the placeholder path with no media**

Note in the same session: since media has not been backfilled, cards should show monograms, not broken images. If your MCP has captured media already, verify at least one `src="/media/..."` image loads.

- [ ] **Step 5: Commit**

```bash
git add web/index.html web/styles.css src/ui/main.ts
git commit -m "feat: serve the cockpit UI shell"
```

---

### Task 14: Document the dashboard

**Files:**
- Modify: `README.md` (add a "Dashboard" section and a `dashboard` script to the Commands table)

**Interfaces:**
- Consumes: nothing.
- Produces: nothing (docs only).

- [ ] **Step 1: Add the README section**

Insert after "## Commands":

```markdown
## Dashboard

```bash
npm run dashboard      # http://127.0.0.1:8787 — prints a tokenised URL
```

A read-only cockpit over the same `state.json`. It never writes to the store and
never opens a browser, so it is safe to run while the MCP server is running.
`LINKEDIN_MCP_DASHBOARD_PORT` moves it off 8787.

Tabs: **Today** (who accepted, who replied, what was drafted and never sent, new
jobs, high-scoring people you have not contacted), **Performance** (funnel,
accept/reply rates over time, by variant/company, score composition, pacing
against your caps), **Campaigns**, **Jobs**, **People**.

Everything is computed server-side from the store; the page only renders. Access
requires the per-run token in the URL it prints, which is set as a cookie on
first load — a convenient guard against another web page reading your outreach
data out of your browser.
```

- [ ] **Step 2: Add the script to the Commands table**

Append this row to the existing table:

```markdown
| `npm run dashboard` | read-only cockpit UI over the local state file |
```

- [ ] **Step 3: Verify and commit**

Run: `grep -n "npm run dashboard" README.md`
Expected: two matches (the section and the table).

```bash
git add README.md
git commit -m "docs: describe the dashboard"
```

---

## Plan Self-Review

- **Spec coverage:** separate read-only process (Task 6), token guardrail (Task 6), shared analytics replacing the duplicated grouping (Tasks 1-4), Today ladder with the five rungs and exact derivation rules (Task 4, rendered in Task 10), performance charts including the variants empty state (Task 11), campaigns/jobs tables and campaign detail (Task 12), media route with 404 fallback (Task 6 route + Task 10/12 monogram fallback), no new dependencies throughout, tsconfig split (Task 6), testing strategy (every task), risks and documentation (Task 14).
- **Placeholder scan:** no TBDs. Task 6 Step 3 explicitly instructs creating the `api.ts` stub before the real payloads land, so no step references a function that does not exist anywhere in the plan.
- **Type consistency:** `AnalyticsInput` is defined once (Task 1) and used by every analytics function. `SummaryPayload`, `PerfPayload`, `JobsPayload`, `PeoplePayload`, `CampaignsPayload`, `CampaignDetailPayload` are defined in Task 7 and imported verbatim by Tasks 10-13. `escapeHtml`/`mediaImg`/`chip` live only in `render-kit.ts`. The media key functions come from the media plan, unmodified.
- **Review Focus:** all five lines have owning tests — item 1 in Tasks 5, 8, and 9; item 2 in Task 5; item 3 in Task 6; item 4 in Tasks 6, 10, and 12; item 5 in Task 4.
- **Deliberate omission, recorded:** no bundler, no framework, and no mounted test environment for `src/ui/main.ts`. The view logic lives in string-returning functions that are unit-tested in node; `main.ts` is only fetch-inject-switch, and Tasks 13's manual smoke test covers it. If it grows beyond that, split the logic out rather than adding jsdom.
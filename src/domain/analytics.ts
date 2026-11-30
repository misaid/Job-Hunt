export type {
  FunnelKey, FunnelStep, ScoreParts, ScoreBucket, ScoreHistogram,
  RateGroup, RateTotals, RatePoint, PacingRow, GroupBy,
  RungKey, RungEntry, RungGroup, RungsPayload, SnoozedEntry, ConversationDirectoryEntry, CampaignRollup,
  DurationBucket, DurationHistogram, SendHeatmap, ApplicationHeatmap, PipelineRow, AttentionRow,
} from '../shared/analytics-contract.js';
import type {
  FunnelKey, FunnelStep, ScoreParts, ScoreBucket, ScoreHistogram,
  RateGroup, RateTotals, RatePoint, PacingRow, GroupBy,
  RungKey, RungEntry, RungGroup, RungsPayload, SnoozedEntry, ConversationDirectoryEntry, CampaignRollup,
  DurationHistogram, SendHeatmap, ApplicationHeatmap, PipelineRow, AttentionRow,
} from '../shared/analytics-contract.js';

import type { StateDoc } from '../store/state.js';
import { unescapeHtml } from '../shared/html.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import { DAY_MS, WEEK_MS } from '../config.js';
import { countsTowardPacing, evaluatePacing } from './pacing.js';
import type { Counter, PacingDecision } from './pacing.js';
import { isDatedContact } from './contact.js';
import { previewShowsText } from './inbox.js';
import { followUpStatus } from './followup.js';
import type { Approval, Campaign, CampaignStatus, Interaction, Job, Person, ScoreBreakdown, Target } from '../types.js';

/** Everything analytics needs from the store, so it stays pure and testable. */
export type AnalyticsInput = Pick<
  StateDoc,
  'campaigns' | 'jobs' | 'people' | 'targets' | 'interactions' | 'approvals' | 'variants' | 'settings' | 'media'
>;

/** One bucket's distinct people, built up while scanning sent events in order. */
interface RateAccumulator {
  invited: Set<string>;
  reached: Set<string>;
  messaged: Set<string>;
  accepted: Set<string>;
  replied: Set<string>;
  positive: number;
  neutral: number;
  negative: number;
}

function emptyAccumulator(): RateAccumulator {
  return {
    invited: new Set(), reached: new Set(), messaged: new Set(), accepted: new Set(), replied: new Set(),
    positive: 0, neutral: 0, negative: 0,
  };
}

/**
 * Folds a bucket's accumulator into a reportable rate row. "sent" is the count of
 * distinct people reached in the bucket (not the count of send events), so a
 * person who got both an invite and a message in the same bucket is one person,
 * not two — counting per event was the bug that let "replied" read higher than
 * the number of people who had actually replied.
 *
 * Accept rate divides by people *invited*, not by everyone reached: acceptance is
 * a connection-request outcome, and a bucket with only message sends has no
 * invites to accept. Folding messages into the denominator understated the rate.
 */
function finishRateRow(key: string, acc: RateAccumulator): RateGroup {
  const sent = acc.reached.size;
  const accepted = acc.accepted.size;
  const replied = acc.replied.size;
  const sentiments = acc.positive + acc.neutral + acc.negative;
  return {
    key, sent, accepted, replied,
    acceptRate: acc.invited.size === 0 ? 0 : Math.round((accepted / acc.invited.size) * 100),
    // Replies can only follow a message. Dividing by everyone reached (invites
    // included) understated this whenever a campaign sent both an invite and a
    // later message to the same person.
    replyRate: acc.messaged.size === 0 ? 0 : Math.round((replied / acc.messaged.size) * 100),
    confidence: sent < 5 ? 'low' : sent < 20 ? 'medium' : 'good',
    positive: acc.positive,
    neutral: acc.neutral,
    negative: acc.negative,
    positiveRate: sentiments === 0 ? 0 : Math.round((acc.positive / sentiments) * 100),
  };
}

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
  // A failed send never reached anyone; counting it inflated every rate row.
  const sentEvents = interactions.filter((interaction) =>
    interaction.outcome === 'ok' && (interaction.type === 'invite_sent' || interaction.type === 'message_sent'));
  const buckets = new Map<string, RateAccumulator>();

  const keyFor = (interaction: Interaction): string => {
    if (groupBy === 'day') return interaction.at.slice(0, 10);
    if (groupBy === 'company') return (interaction.campaignId ? campaigns.get(interaction.campaignId)?.company : undefined) ?? 'unassigned';
    return interaction.variant ?? 'none';
  };

  for (const event of sentEvents) {
    if (!event.personId) continue;
    const key = keyFor(event);
    const bucket = buckets.get(key) ?? emptyAccumulator();
    bucket.reached.add(event.personId);
    if (event.type === 'invite_sent') bucket.invited.add(event.personId);
    if (event.type === 'message_sent') bucket.messaged.add(event.personId);
    const later = interactions.filter((candidate) =>
      candidate.personId === event.personId && candidate.at >= event.at && candidate.outcome === 'ok' &&
      (candidate.type === 'accept_detected' || candidate.type === 'reply_logged'));
    // An accept is the outcome of an invite and a reply is the outcome of a message, and each
    // rate divides by exactly those people. Crediting either outcome to the other kind of send
    // put people in the numerator who were not in the denominator, so a day could read above 100%.
    if (event.type === 'invite_sent' && later.some((candidate) => candidate.type === 'accept_detected')) bucket.accepted.add(event.personId);
    if (event.type === 'message_sent' && later.some((candidate) => candidate.type === 'reply_logged')) bucket.replied.add(event.personId);
    buckets.set(key, bucket);
  }

  // Sentiment is about the answer, not the send, so it is counted from reply
  // events and only into buckets that already exist (a reply without a send in
  // that grouping should not invent an empty volume row).
  for (const event of interactions) {
    if (event.type !== 'reply_logged' || event.outcome === 'error' || !event.personId) continue;
    const bucket = buckets.get(keyFor(event));
    if (!bucket || event.sentiment === undefined) continue;
    bucket[event.sentiment] += 1;
  }

  // A variant is sent under its id; the code and name are what a reader recognises.
  const variantLabels = new Map(state.variants.map((variant) => [variant.id, `${variant.code} · ${variant.name}`]));
  const groups = [...buckets.entries()]
    .map(([key, bucket]) => {
      const label = groupBy === 'variant' ? variantLabels.get(key) : undefined;
      return { ...finishRateRow(key, bucket), ...(label ? { label } : {}) };
    })
    // Days read as a timeline, so they sort oldest-first; categories keep the
    // volume ordering that puts the most-used variant or company on top.
    .sort((a, b) => (groupBy === 'day' ? (a.key < b.key ? -1 : a.key > b.key ? 1 : 0) : b.sent - a.sent));

  const totalInvited = new Set<string>();
  const totalReached = new Set<string>();
  const totalMessaged = new Set<string>();
  const totalAccepted = new Set<string>();
  const totalReplied = new Set<string>();
  for (const bucket of buckets.values()) {
    for (const id of bucket.invited) totalInvited.add(id);
    for (const id of bucket.reached) totalReached.add(id);
    for (const id of bucket.messaged) totalMessaged.add(id);
    for (const id of bucket.accepted) totalAccepted.add(id);
    for (const id of bucket.replied) totalReplied.add(id);
  }
  const totalsRow = finishRateRow('__totals__', {
    invited: totalInvited, reached: totalReached, messaged: totalMessaged, accepted: totalAccepted, replied: totalReplied,
    positive: 0, neutral: 0, negative: 0,
  });

  return {
    groupBy,
    groups,
    totals: { sent: totalsRow.sent, accepted: totalsRow.accepted, replied: totalsRow.replied, acceptRate: totalsRow.acceptRate, replyRate: totalsRow.replyRate },
  };
}

const FUNNEL: Array<{ key: FunnelKey; label: string; types: Interaction['type'][] }> = [
  { key: 'discovered', label: 'Discovered', types: [] },
  { key: 'invited', label: 'Invited', types: ['invite_sent'] },
  { key: 'accepted', label: 'Accepted', types: ['accept_detected'] },
  { key: 'messaged', label: 'Messaged', types: ['message_sent'] },
  { key: 'replied', label: 'Replied', types: ['reply_logged'] },
];

/** Distinct people with at least one interaction of any of `types`. An empty list means everyone discovered. */
export function distinctPeopleWith(state: AnalyticsInput, types: Interaction['type'][]): number {
  if (types.length === 0) return state.people.length;
  const people = new Set<string>();
  for (const interaction of state.interactions) {
    if (interaction.outcome === 'error') continue;
    if (interaction.personId && types.includes(interaction.type)) people.add(interaction.personId);
  }
  return people.size;
}

/**
 * Each stage's share of everyone discovered — not of the previous stage. A
 * later stage is not necessarily a subset of the one before it (someone can be
 * messaged without a logged accept, e.g. an InMail), so "percent converted from
 * the previous stage" could read over 100%. Share of discovered is always a
 * valid percentage, because every stage is itself a subset of the full people
 * list.
 */
export function funnel(state: AnalyticsInput): { steps: FunnelStep[] } {
  const counts = FUNNEL.map((stage) => distinctPeopleWith(state, stage.types));
  const discovered = counts[0] ?? 0;
  const steps = FUNNEL.map((stage, index) => {
    const count = counts[index] ?? 0;
    return {
      key: stage.key,
      label: stage.label,
      count,
      percentOfDiscovered: index === 0 || discovered === 0 ? null : Math.round((count / discovered) * 100),
    };
  });
  return { steps };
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
  const buckets = new Map<string, RateAccumulator>();
  const events = state.interactions.filter((interaction) =>
    interaction.outcome === 'ok' && (interaction.type === 'invite_sent' || interaction.type === 'message_sent'));

  for (const event of events) {
    if (!event.personId) continue;
    const key = bucketOf(event.at);
    const bucket = buckets.get(key) ?? emptyAccumulator();
    bucket.reached.add(event.personId);
    if (event.type === 'invite_sent') bucket.invited.add(event.personId);
    if (event.type === 'message_sent') bucket.messaged.add(event.personId);
    const later = state.interactions.filter((candidate) =>
      candidate.personId === event.personId && candidate.at >= event.at && candidate.outcome === 'ok' &&
      (candidate.type === 'accept_detected' || candidate.type === 'reply_logged'));
    // An accept is the outcome of an invite and a reply is the outcome of a message, and each
    // rate divides by exactly those people. Crediting either outcome to the other kind of send
    // put people in the numerator who were not in the denominator, so a day could read above 100%.
    if (event.type === 'invite_sent' && later.some((candidate) => candidate.type === 'accept_detected')) bucket.accepted.add(event.personId);
    if (event.type === 'message_sent' && later.some((candidate) => candidate.type === 'reply_logged')) bucket.replied.add(event.personId);
    buckets.set(key, bucket);
  }

  return [...buckets.entries()]
    .sort((a, b) => (a[0] < b[0] ? -1 : a[0] > b[0] ? 1 : 0))
    .map(([bucket, acc]) => {
      const row = finishRateRow(bucket, acc);
      return { bucket, sent: row.sent, invited: acc.invited.size, messaged: acc.messaged.size, accepted: row.accepted, replied: row.replied, acceptRate: row.acceptRate, replyRate: row.replyRate };
    });
}

function counterFor(state: AnalyticsInput): Counter {
  return {
    countInteractions: (type, since) =>
      state.interactions.filter((i) => i.type === type && countsTowardPacing(i) && i.at >= since.toISOString()).length,
    oldestInteractionSince: (type, since) => {
      const sinceIso = since.toISOString();
      return state.interactions
        .filter((i) => i.type === type && countsTowardPacing(i) && i.at >= sinceIso)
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

/**
 * Days from each `fromType` interaction to the earliest later `toType`
 * interaction for the same person — the invite-to-accept or message-to-reply
 * gap. A failed send (outcome 'error') never started a real clock, and an
 * event with no later match (not yet accepted/replied) contributes nothing
 * rather than an unbounded or made-up duration.
 */
function durationsBetween(interactions: Interaction[], fromType: Interaction['type'], toType: Interaction['type']): number[] {
  const byPerson = new Map<string, Interaction[]>();
  for (const interaction of interactions) {
    if (!interaction.personId) continue;
    const list = byPerson.get(interaction.personId) ?? [];
    list.push(interaction);
    byPerson.set(interaction.personId, list);
  }
  const durations: number[] = [];
  for (const start of interactions) {
    if (start.type !== fromType || start.outcome !== 'ok' || !start.personId) continue;
    const match = (byPerson.get(start.personId) ?? [])
      .filter((candidate) => candidate.type === toType && candidate.outcome === 'ok' && candidate.at >= start.at)
      .sort((a, b) => (a.at < b.at ? -1 : 1))[0];
    if (!match) continue;
    durations.push((new Date(match.at).getTime() - new Date(start.at).getTime()) / DAY_MS);
  }
  return durations;
}

/** Same bucketing shape as scoreDistribution, one day per bucket by default. */
function durationHistogram(durations: number[], bucketSizeDays = 1): DurationHistogram {
  if (durations.length === 0) return { buckets: [], total: 0, min: 0, max: 0, unit: 'days' };
  const min = Math.min(...durations);
  const max = Math.max(...durations);
  const start = Math.floor(min / bucketSizeDays) * bucketSizeDays;
  const buckets: { min: number; max: number; count: number }[] = [];
  for (let edge = start; edge <= max; edge += bucketSizeDays) {
    buckets.push({ min: edge, max: edge + bucketSizeDays, count: 0 });
  }
  for (const duration of durations) {
    const index = Math.floor((duration - start) / bucketSizeDays);
    const bucket = buckets[index];
    if (bucket) bucket.count += 1;
  }
  return { buckets, total: durations.length, min, max, unit: 'days' };
}

/** How long a sent connection request takes to be accepted, in day buckets. */
export function timeToAccept(state: AnalyticsInput, opts: { bucketSizeDays?: number } = {}): DurationHistogram {
  return durationHistogram(durationsBetween(state.interactions, 'invite_sent', 'accept_detected'), opts.bucketSizeDays ?? 1);
}

/** How long a sent message takes to get a logged reply, in day buckets. */
export function timeToReply(state: AnalyticsInput, opts: { bucketSizeDays?: number } = {}): DurationHistogram {
  return durationHistogram(durationsBetween(state.interactions, 'message_sent', 'reply_logged'), opts.bucketSizeDays ?? 1);
}

const CONTACTED: Target['status'][] = ['requested', 'connected', 'messaged', 'replied'];
const ACCEPTED: Target['status'][] = ['connected', 'messaged', 'replied'];

export interface JobOutreach {
  contacted: number;
  accepted: number;
  replied: number;
}

/**
 * How much outreach has happened at a job's company, summed across every
 * campaign there. Jobs and campaigns have no foreign key between them — both
 * sides only carry a company name — so this joins the same way the company
 * logo already does: by the normalized company key, not by id.
 */
export function jobOutreach(state: AnalyticsInput, company: string): JobOutreach {
  return jobOutreachLookup(state)(company);
}

/**
 * The same join as jobOutreach, with the campaign rollup built once. A page that shows every job (the Board)
 * asks for each company in turn, and rebuilding the rollup per job made that request scale with jobs x campaigns.
 */
export function jobOutreachLookup(state: AnalyticsInput): (company: string) => JobOutreach {
  const byKey = new Map<string, JobOutreach>();
  for (const rollup of campaignRollup(state)) {
    const prev = byKey.get(rollup.companyMediaKey) ?? { contacted: 0, accepted: 0, replied: 0 };
    byKey.set(rollup.companyMediaKey, {
      contacted: prev.contacted + rollup.contacted,
      accepted: prev.accepted + rollup.accepted,
      replied: prev.replied + rollup.replied,
    });
  }
  return (company) => {
    const found = byKey.get(companyMediaKey(company));
    return found === undefined ? { contacted: 0, accepted: 0, replied: 0 } : { ...found };
  };
}

export function campaignRollup(state: AnalyticsInput): CampaignRollup[] {
  const repliedPeople = new Set(
    state.interactions
      .filter((interaction) => interaction.type === 'reply_logged' && interaction.outcome === 'ok' && interaction.campaignId)
      .map((interaction) => `${interaction.campaignId}:${interaction.personId ?? ''}`),
  );
  return state.campaigns.map((campaign) => {
    const targets = state.targets.filter((target) => target.campaignId === campaign.id);
    const scores = targets.map((target) => target.score);
    // A reply is a historical fact. A follow-up message rewrites the target
    // status back to `messaged`, so status alone under-reported every campaign
    // that kept the conversation going after the reply.
    const replied = targets.filter((target) =>
      target.status === 'replied' || repliedPeople.has(`${campaign.id}:${target.personId}`)).length;
    return {
      campaignId: campaign.id,
      company: campaign.company,
      roleTitle: campaign.roleTitle,
      status: campaign.status,
      archivedAt: campaign.archivedAt ?? null,
      companyMediaKey: companyMediaKey(campaign.company),
      targets: targets.length,
      contacted: targets.filter((target) => CONTACTED.includes(target.status)).length,
      accepted: targets.filter((target) => ACCEPTED.includes(target.status)).length,
      replied,
      topScore: scores.length === 0 ? null : Math.max(...scores),
      createdAt: campaign.createdAt,
    };
  });
}

const RUNG_LABELS: Array<{ rung: RungKey; label: string }> = [
  { rung: 'accepted_not_messaged', label: 'Accepted, message them' },
  { rung: 'replied_awaiting', label: 'Replied, your turn' },
  { rung: 'drafted_unsent', label: 'Drafted, never sent' },
  { rung: 'new_jobs', label: 'New jobs, not applied' },
  { rung: 'high_score_uncontacted', label: 'High score, never contacted' },
  { rung: 'followups_due', label: 'Follow-ups due' },
];

const SENT_TYPES: Interaction['type'][] = ['invite_sent', 'message_sent'];
const PREPARED_TYPES: Interaction['type'][] = ['invite_prepared', 'message_prepared'];
const MESSAGE_PREPARED_TYPES: Interaction['type'][] = ['message_prepared'];
const MESSAGE_SENT_TYPES: Interaction['type'][] = ['message_sent'];
const HIGH_SCORE_MIN_TARGETS = 5;
const HIGH_SCORE_FALLBACK = 20;
/** A percentile alone lets a weak campaign call score 8 "high"; this is the floor. */
const HIGH_SCORE_FLOOR = 25;

function latest(interactions: Interaction[], types: Interaction['type'][]): Interaction | undefined {
  let found: Interaction | undefined;
  for (const interaction of interactions) {
    if (!types.includes(interaction.type)) continue;
    if (found === undefined || interaction.at >= found.at) found = interaction;
  }
  return found;
}

/**
 * The person's current draft: the newest prepared invite or message that no successful send and no
 * `draft_cleared` has followed. A failed send is not a send, so the draft is still waiting. This is
 * the one rule for "an unsent, uncleared prepared draft"; it does not look at approval expiry, which
 * only decides whether the cockpit still lists it as live work. `history` is one person's interactions.
 * `kind: 'message'` looks only at prepared messages and message sends: an unsent invite note is not a
 * drafted first message, so it must not stop one being drafted.
 */
export function unsentPreparedDraft(history: Interaction[], kind: 'any' | 'message' = 'any'): Interaction | undefined {
  const preparedTypes = kind === 'message' ? MESSAGE_PREPARED_TYPES : PREPARED_TYPES;
  const sentTypes = kind === 'message' ? MESSAGE_SENT_TYPES : SENT_TYPES;
  const prepared = latest(history, preparedTypes);
  if (!prepared) return undefined;
  if (history.some((interaction) =>
    sentTypes.includes(interaction.type) && interaction.outcome === 'ok' && interaction.at >= prepared.at)) return undefined;
  const cleared = latest(history, ['draft_cleared']);
  if (cleared && cleared.at >= prepared.at) return undefined;
  return prepared;
}

/**
 * A media key on an entry means "this picture exists". Emitting a derived key
 * for an uncaptured person makes the view request a file that is not there and
 * fall back to a broken image, so presence is checked against the store once.
 */
function mediaPresent(state: AnalyticsInput, kind: 'person' | 'company', key: string): string | null {
  if (key.length === 0) return null;
  return state.media.some((record) => record.kind === kind && record.key === key) ? key : null;
}

function personEntry(state: AnalyticsInput, rung: RungKey, person: Person, campaignId: string | undefined, at: string, extra: Partial<RungEntry> = {}): RungEntry {
  return {
    rung,
    personId: person.id,
    ...(campaignId ? { campaignId } : {}),
    title: person.name,
    subtitle: [person.headline, person.company].filter(Boolean).join(' · '),
    at,
    mediaKey: mediaPresent(state, 'person', personMediaKey(person.profileSlug)),
    ...extra,
  };
}

/** Interactions that are part of a conversation, as opposed to setup or bookkeeping events. */
const CONVERSATION_INTERACTIONS: ReadonlySet<Interaction['type']> = new Set([
  'invite_sent', 'message_prepared', 'message_sent', 'reply_logged', 'reply_detected', 'message_external',
]);

/** The latest timestamp in a list, ignoring unparseable ones. Keeps the first value when none can be parsed. */
function latestTimestamp(values: readonly string[]): string {
  let latest = values[0] ?? '';
  let best = Number.NEGATIVE_INFINITY;
  for (const value of values) {
    const parsed = Date.parse(value);
    if (!Number.isNaN(parsed) && parsed >= best) { best = parsed; latest = value; }
  }
  return latest;
}

/** The 70th percentile when a campaign has enough targets, else a flat floor. */
function highScoreThreshold(scores: number[]): number {
  if (scores.length < HIGH_SCORE_MIN_TARGETS) return HIGH_SCORE_FALLBACK;
  const sorted = [...scores].sort((a, b) => a - b);
  const index = Math.min(sorted.length - 1, Math.max(0, Math.ceil(0.7 * sorted.length) - 1));
  return sorted[index] ?? HIGH_SCORE_FALLBACK;
}

const SNOOZE_TAG_DAYS = 14;

export function todayRungs(state: AnalyticsInput, now: Date): RungsPayload {
  const byPerson = new Map<string, Interaction[]>();
  for (const interaction of state.interactions) {
    if (!interaction.personId) continue;
    const list = byPerson.get(interaction.personId) ?? [];
    list.push(interaction);
    byPerson.set(interaction.personId, list);
  }
  const personById = new Map(state.people.map((person) => [person.id, person]));

  // Archiving a campaign takes its people off Today. Someone who is a target in
  // several campaigns stays while at least one of them is live; someone who
  // is a target only in archived campaigns is hidden from every rung.
  const archivedCampaigns = new Set(state.campaigns.filter((campaign) => campaign.archivedAt !== undefined).map((campaign) => campaign.id));
  const liveTargetsByPerson = new Map<string, Target[]>();
  const hiddenPeople = new Set<string>();
  if (archivedCampaigns.size > 0) {
    const all = new Map<string, number>();
    for (const target of state.targets) {
      all.set(target.personId, (all.get(target.personId) ?? 0) + 1);
      if (archivedCampaigns.has(target.campaignId)) continue;
      const list = liveTargetsByPerson.get(target.personId) ?? [];
      list.push(target);
      liveTargetsByPerson.set(target.personId, list);
    }
    for (const personId of all.keys()) if (!liveTargetsByPerson.has(personId)) hiddenPeople.add(personId);
  }
  const targetsOf = (personId: string): Target[] =>
    archivedCampaigns.size === 0 ? state.targets.filter((target) => target.personId === personId) : (liveTargetsByPerson.get(personId) ?? []);
  /** A link to an archived campaign dead-ends, so fall back to one of the person's live campaigns. */
  const liveCampaignId = (personId: string, campaignId: string | undefined): string | undefined =>
    campaignId !== undefined && archivedCampaigns.has(campaignId) ? liveTargetsByPerson.get(personId)?.[0]?.campaignId : campaignId;

  const accepted: RungEntry[] = [];
  const replied: RungEntry[] = [];
  const drafted: RungEntry[] = [];

  // "Accepted, not messaged" is a relationship fact, not a target-status fact:
  // the store has connected people whose target is still `new` or `requested`,
  // and a status-only rule hid all of them. Target statuses that mean "already
  // handled" (messaged, replied, skipped, cleared) still suppress the rung so
  // the dashboard's own clear action stays effective.
  for (const person of state.people) {
    if (hiddenPeople.has(person.id)) continue;
    const history = byPerson.get(person.id) ?? [];
    const acceptedAt = latest(history, ['accept_detected']);
    if (person.relationship !== 'connected' && acceptedAt === undefined) continue;
    const targets = targetsOf(person.id);
    const open = targets.filter((target) => !['not_reached_out', 'messaged', 'replied', 'skipped', 'unknown'].includes(target.status));
    if (targets.length > 0 && open.length === 0) continue;
    const since = acceptedAt?.at ?? person.lastSeenAt;
    const messagedAfter = history.some((interaction) =>
      isDatedContact(interaction) && interaction.at >= since);
    if (messagedAfter) continue;
    const target = open[0];
    accepted.push(personEntry(state, 'accepted_not_messaged', person, target?.campaignId, since, {
      ...(target === undefined ? {} : { score: target.score, status: target.status }),
      ...(acceptedAt === undefined ? {} : { acceptedAt: acceptedAt.at }),
    }));
  }

  for (const person of state.people) {
    if (hiddenPeople.has(person.id)) continue;
    const history = byPerson.get(person.id) ?? [];
    const reply = latest(history, ['reply_logged', 'reply_detected']);
    if (!reply) continue;
    // A reply stops waiting once you answer it, or once the dashboard's clear
    // action records `reply_cleared`. Target status is deliberately not the
    // gate: a follow-up send rewrites it to `messaged`, and the reply would
    // vanish from every view even though nobody had answered it.
    const cleared = latest(history, ['reply_cleared']);
    if (cleared && cleared.at >= reply.at) continue;
    if (history.some((interaction) =>
      isDatedContact(interaction) && interaction.at >= reply.at)) continue;
    const campaignId = liveCampaignId(person.id, history.find((interaction) => interaction.campaignId)?.campaignId);
    // A reply seen only in the inbox list is "not opened" until the thread has been read after it arrived.
    const threadRead = person.thread !== undefined && person.thread.readAt >= reply.at;
    // LinkedIn is the source of truth: a thread read after the reply that holds the reply itself and ends with one of the owner's own messages
    // was answered, even when that message was sent outside the app and its date could not be read (so no dated contact proves it).
    // The reply must be found in the thread by its text; a reply that is not in the mirror proves nothing about where the owner's message sits.
    if (threadRead && reply.text !== undefined && person.thread !== undefined) {
      const messages = person.thread.messages;
      const replyAt = messages.map((m, index) => (m.direction === 'in' && previewShowsText(reply.text as string, m.text) ? index : -1)).filter((index) => index >= 0).pop();
      if (replyAt !== undefined && messages.at(-1)?.direction === 'out') continue;
    }
    replied.push(personEntry(state, 'replied_awaiting', person, campaignId, reply.at, reply.type === 'reply_detected'
      ? { detail: threadRead ? 'Thread read, your turn' : 'New reply, not opened', ...(reply.text ? { subtitle: reply.text.slice(0, 160) } : {}) }
      : {}));
  }

  for (const person of state.people) {
    if (hiddenPeople.has(person.id)) continue;
    const history = byPerson.get(person.id) ?? [];
    // A failed send is not a send, and a draft you dismissed is not still waiting on you. The clear
    // marker is an interaction rather than an approval field, because a pruned approval may not
    // exist any more while the prepared event still does. A pending connection invite is not a drafted
    // message, so only message drafts count here.
    const prepared = unsentPreparedDraft(history, 'message');
    if (!prepared) continue;
    const approval = state.approvals
      .filter((candidate) => candidate.payload.personId === person.id && candidate.createdAt >= prepared.at)
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))[0];
    drafted.push(personEntry(state, 'drafted_unsent', person, liveCampaignId(person.id, prepared.campaignId), prepared.at, {
      mediaKey: mediaPresent(state, 'person', personMediaKey(person.profileSlug)),
      ...(approval === undefined ? { detail: 'Draft saved, review it again before sending' } : {}),
      ...(prepared.text ? { subtitle: prepared.text.slice(0, 120) } : {}),
    }));
  }

  // Follow-ups are derived from the interaction log: connected, messaged at
  // least N days ago, no reply since. Nothing is scheduled and nothing is sent
  // here; this only tells the cockpit whose turn it is.
  const followups: RungEntry[] = [];
  const repliedIds = new Set(replied.map((entry) => entry.personId));
  for (const person of state.people) {
    if (person.relationship !== 'connected' || repliedIds.has(person.id) || hiddenPeople.has(person.id)) continue;
    const history = byPerson.get(person.id) ?? [];
    for (const target of targetsOf(person.id)) {
      if (target.status === 'skipped' || target.status === 'unknown') continue;
      const status = followUpStatus({
        person, campaignId: target.campaignId, interactions: history, settings: state.settings, now,
      });
      if (!status.due) continue;
      // A clear only suppresses the cycle it was clicked on: a new `dueAt` after
      // the clear (another message, another wait) must surface again.
      const cleared = latest(history.filter((interaction) => interaction.campaignId === target.campaignId), ['followup_cleared']);
      if (cleared && status.dueAt !== null && cleared.at >= status.dueAt) continue;
      followups.push(personEntry(state, 'followups_due', person, target.campaignId, status.dueAt ?? person.lastSeenAt, {
        subtitle: `${status.daysSinceLastMessage ?? 0} days since your last message`,
        score: target.score,
      }));
    }
  }
  followups.sort((a, b) => (a.at < b.at ? -1 : a.at > b.at ? 1 : 0));

  // A job's company usually has a campaign; carrying that id lets a Today card
  // open the campaign instead of dead-ending on a static title.
  const campaignByCompany = new Map<string, string>();
  for (const campaign of state.campaigns) {
    if (campaign.archivedAt !== undefined) continue;
    const key = companyMediaKey(campaign.company);
    if (!campaignByCompany.has(key) || campaign.status === 'active') campaignByCompany.set(key, campaign.id);
  }
  const newJobs: RungEntry[] = state.jobs
    .filter((job) => job.status === 'new')
    .sort((a, b) => {
      const left = a.postedAt ?? a.firstSeenAt;
      const right = b.postedAt ?? b.firstSeenAt;
      if (left === right) return 0;
      return left < right ? 1 : -1;
    })
    .map((job) => {
      const campaignId = campaignByCompany.get(companyMediaKey(job.company));
      return {
        rung: 'new_jobs' as RungKey,
        jobId: job.id,
        ...(campaignId === undefined ? {} : { campaignId }),
        title: unescapeHtml(job.title),
        subtitle: [unescapeHtml(job.company), unescapeHtml(job.location), job.workplaceType.replace('_', '-')].filter(Boolean).join(' · '),
        at: job.postedAt ?? job.firstSeenAt,
        mediaKey: mediaPresent(state, 'company', companyMediaKey(job.company)),
      };
    });

  const highScore: RungEntry[] = [];
  for (const campaign of state.campaigns) {
    if (campaign.archivedAt !== undefined) continue;
    const campaignTargets = state.targets.filter((target) => target.campaignId === campaign.id && target.status === 'new');
    const threshold = Math.max(HIGH_SCORE_FLOOR, highScoreThreshold(campaignTargets.map((target) => target.score)));
    for (const target of campaignTargets) {
      const person = personById.get(target.personId);
      if (!person || target.score < threshold) continue;
      // Connected people belong to the "accepted, not messaged" rung. Leaving
      // them here too made one person appear twice with different next steps.
      const history = byPerson.get(person.id) ?? [];
      if (person.relationship === 'connected' || history.some((item) => item.type === 'accept_detected')) continue;
      highScore.push(personEntry(state, 'high_score_uncontacted', person, campaign.id, target.updatedAt, {
        score: target.score, status: target.status,
      }));
    }
  }
  highScore.sort((a, b) => (b.score ?? 0) - (a.score ?? 0));

  // A snooze keeps someone out of the queue until it runs out. New activity wakes it early: a reply, a
  // fresh draft or a new follow-up cycle that arrived after the snooze is something you have not seen.
  // Accepted people have no such event (their timestamp can move on a re-search), so only the clock counts.
  const snoozedNow = new Map<string, SnoozedEntry>();
  const applySnooze = (entries: RungEntry[], wakeOnNew: boolean): RungEntry[] => {
    const nowIso = now.toISOString();
    const kept: RungEntry[] = [];
    for (const entry of entries) {
      const mark = entry.personId === undefined ? undefined : latest(byPerson.get(entry.personId) ?? [], ['snoozed', 'snooze_cleared']);
      if (mark?.type !== 'snoozed' || mark.until === undefined) { kept.push(entry); continue; }
      if (mark.until > nowIso && !(wakeOnNew && entry.at > mark.at)) {
        if (entry.personId !== undefined && !snoozedNow.has(entry.personId)) {
          snoozedNow.set(entry.personId, { personId: entry.personId, title: entry.title, subtitle: entry.subtitle, rung: entry.rung, until: mark.until, at: mark.at });
        }
        continue;
      }
      // Back from a snooze: say so, for two weeks after it ended.
      const recent = now.getTime() - Date.parse(mark.until) < SNOOZE_TAG_DAYS * 86_400_000;
      kept.push(mark.until <= nowIso && recent ? { ...entry, snoozedAt: mark.at } : entry);
    }
    return kept;
  };

  const groups: RungGroup[] = RUNG_LABELS.map(({ rung, label }) => ({
    rung,
    label,
    entries: rung === 'accepted_not_messaged' ? applySnooze(accepted, false)
      : rung === 'replied_awaiting' ? applySnooze(replied, true)
      : rung === 'drafted_unsent' ? applySnooze(drafted, true)
      : rung === 'new_jobs' ? newJobs
      : rung === 'followups_due' ? applySnooze(followups, true)
      : highScore,
  }));

  // The All view needs every conversation, not just the ones in a to-do rung. A quiet person who was messaged once
  // belongs here even when nothing is waiting, and the company must stay searchable when a rung's subtitle is a reply snippet.
  const activityAt = (personId: string, fallback: string): string => latestTimestamp([
    ...(byPerson.get(personId) ?? []).filter((item) => CONVERSATION_INTERACTIONS.has(item.type)).map((item) => item.at),
    fallback,
  ]);
  const directoryEntry = (personId: string, title: string, subtitle: string, at: string): ConversationDirectoryEntry | undefined => {
    if (hiddenPeople.has(personId)) return undefined;
    const person = personById.get(personId);
    const entryAt = activityAt(personId, at);
    if (person === undefined) return { personId, title, subtitle, company: null, at: entryAt, mediaKey: null };
    return {
      personId,
      title: person.name,
      subtitle: [person.headline, person.company].filter(Boolean).join(' · '),
      company: person.company || null,
      at: entryAt,
      mediaKey: mediaPresent(state, 'person', personMediaKey(person.profileSlug)),
    };
  };
  const directoryById = new Map<string, ConversationDirectoryEntry>();
  const addDirectory = (entry: ConversationDirectoryEntry | undefined): void => {
    if (entry === undefined) return;
    const seen = directoryById.get(entry.personId);
    if (seen === undefined || Date.parse(entry.at) > Date.parse(seen.at)) directoryById.set(entry.personId, entry);
  };
  for (const [personId, interactions] of byPerson) {
    if (!interactions.some((item) => CONVERSATION_INTERACTIONS.has(item.type))) continue;
    addDirectory(directoryEntry(personId, '', '', ''));
  }
  for (const group of groups) {
    for (const entry of group.entries) {
      if (entry.personId !== undefined) addDirectory(directoryEntry(entry.personId, entry.title, entry.subtitle, entry.at));
    }
  }
  for (const entry of snoozedNow.values()) addDirectory(directoryEntry(entry.personId, entry.title, entry.subtitle, entry.at));

  return {
    groups,
    snoozed: [...snoozedNow.values()].sort((a, b) => (a.until < b.until ? -1 : a.until > b.until ? 1 : 0)),
    directory: [...directoryById.values()].sort((a, b) => Date.parse(b.at) - Date.parse(a.at)),
    pendingApprovals: state.approvals.filter((approval) =>
      approval.usedAt === undefined && approval.canceledAt === undefined).length,
  };
}

const HEATMAP_DAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'] as const;
const HEATMAP_DAYPARTS = ['Morning', 'Midday', 'Afternoon', 'Evening'] as const;

function daypartOf(hour: number): number {
  if (hour >= 6 && hour < 11) return 0;
  if (hour >= 11 && hour < 14) return 1;
  if (hour >= 14 && hour < 18) return 2;
  return 3;
}

/** Delivered invites and messages by weekday and time of day, read in the person's configured timezone. */
export function sendHeatmap(state: AnalyticsInput): SendHeatmap {
  const make = (timeZone: string): Intl.DateTimeFormat => new Intl.DateTimeFormat('en-US', { timeZone, weekday: 'short', hour: 'numeric', hourCycle: 'h23' });
  let format: Intl.DateTimeFormat;
  try {
    format = make(state.settings.timezone || 'UTC');
  } catch {
    format = make('UTC');
  }
  const rows = HEATMAP_DAYS.map((day) => ({ day: day as string, counts: [0, 0, 0, 0] }));
  for (const interaction of state.interactions) {
    if (interaction.outcome !== 'ok' || (interaction.type !== 'invite_sent' && interaction.type !== 'message_sent')) continue;
    const parts = format.formatToParts(new Date(interaction.at));
    const weekday = parts.find((part) => part.type === 'weekday')?.value;
    const hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0') % 24;
    const row = rows.find((candidate) => candidate.day === weekday);
    if (row !== undefined) row.counts[daypartOf(hour)] = (row.counts[daypartOf(hour)] ?? 0) + 1;
  }
  return { dayparts: HEATMAP_DAYPARTS, rows, max: Math.max(0, ...rows.flatMap((row) => row.counts)) };
}

const APPLICATION_HEATMAP_WEEKS = ['This week', 'Last week', '2 weeks ago', '3 weeks ago'] as const;

function dayKeyInZone(at: Date | string, timeZone: string): string {
  const make = (zone: string): Intl.DateTimeFormat => new Intl.DateTimeFormat('en-CA', {
    timeZone: zone, year: 'numeric', month: '2-digit', day: '2-digit',
  });
  try {
    return make(timeZone).format(new Date(at));
  } catch {
    return make('UTC').format(new Date(at));
  }
}

/** Interpret a local YYYY-MM-DD key as a UTC midnight, so week maths never crosses a DST boundary. */
function dayNumber(key: string): number {
  const [year = 0, month = 1, day = 1] = key.split('-').map(Number);
  return Date.UTC(year, month - 1, day);
}

function mondayIndex(day: number): number {
  return (new Date(day).getUTCDay() + 6) % 7;
}

/** Jobs entering Applied by weekday and week, read in the person's configured timezone. */
export function applicationHeatmap(state: AnalyticsInput, now: Date): ApplicationHeatmap {
  const zone = state.settings.timezone || 'UTC';
  const today = dayNumber(dayKeyInZone(now, zone));
  const thisMonday = today - mondayIndex(today) * DAY_MS;
  const oldestMonday = thisMonday - 3 * WEEK_MS;
  const rows = HEATMAP_DAYS.map((day) => ({ day: day as string, counts: [0, 0, 0, 0] }));
  for (const job of state.jobs) {
    // A later return to Applied is the same application, not a new one.
    const first = (job.history ?? []).find((entry) => entry.status === 'applied');
    if (first === undefined) continue;
    const day = dayNumber(dayKeyInZone(first.at, zone));
    if (day < oldestMonday || day > today) continue;
    const week = (thisMonday - (day - mondayIndex(day) * DAY_MS)) / WEEK_MS;
    const row = rows[mondayIndex(day)]!;
    row.counts[week] = (row.counts[week] ?? 0) + 1;
  }
  return { weeks: APPLICATION_HEATMAP_WEEKS, rows, max: Math.max(0, ...rows.flatMap((row) => row.counts)) };
}

const PIPELINE_STAGES: { stage: PipelineRow['stage']; label: string }[] = [
  { stage: 'applied', label: 'Applied' },
  { stage: 'phone_screen', label: 'Phone screen' },
  { stage: 'onsite', label: 'Onsite' },
  { stage: 'offer', label: 'Offer' },
];

export function jobPipeline(state: AnalyticsInput): PipelineRow[] {
  return PIPELINE_STAGES.map(({ stage, label }) => ({ stage, label, count: state.jobs.filter((job) => job.status === stage).length }));
}

/** Contacted campaigns, best reply rate first, then most contacted. Campaigns nobody has been reached in are left out. */
export function campaignLeaderboard(state: AnalyticsInput, limit: number): CampaignRollup[] {
  return campaignRollup(state)
    .filter((rollup) => rollup.contacted > 0)
    .sort((a, b) => b.replied / b.contacted - a.replied / a.contacted || b.contacted - a.contacted)
    .slice(0, limit);
}

const ATTENTION_RUNGS: RungKey[] = ['replied_awaiting', 'accepted_not_messaged', 'drafted_unsent', 'followups_due'];

/** How many people wait in each to-do queue, for the "needs attention" panel. */
export function attentionCounts(state: AnalyticsInput, now: Date): AttentionRow[] {
  const groups = todayRungs(state, now).groups;
  return ATTENTION_RUNGS.map((rung) => {
    const group = groups.find((candidate) => candidate.rung === rung);
    return { rung, label: group?.label ?? rung, count: group?.entries.length ?? 0 };
  });
}

/**
 * How many different people are waiting on you across the same queues. A person can be in more than one (accepted and
 * also holding a draft), so this is smaller than the sum of the rows, and it is the number to show as "people".
 */
export function peopleNeedingAttention(state: AnalyticsInput, now: Date): number {
  const people = new Set<string>();
  for (const group of todayRungs(state, now).groups) {
    if (!ATTENTION_RUNGS.includes(group.rung)) continue;
    for (const entry of group.entries) if (entry.personId !== undefined) people.add(entry.personId);
  }
  return people.size;
}

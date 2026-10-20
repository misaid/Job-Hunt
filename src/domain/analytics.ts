import type { StateDoc } from '../store/state.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import { DAY_MS, WEEK_MS } from '../config.js';
import { evaluatePacing } from './pacing.js';
import type { Counter, PacingDecision } from './pacing.js';
import type { Approval, Campaign, CampaignStatus, Interaction, Job, Person, ScoreBreakdown, Target } from '../types.js';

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

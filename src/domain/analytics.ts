import type { StateDoc } from '../store/state.js';
import { DAY_MS, WEEK_MS } from '../config.js';
import { evaluatePacing } from './pacing.js';
import type { Counter, PacingDecision } from './pacing.js';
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

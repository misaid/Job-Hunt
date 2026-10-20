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

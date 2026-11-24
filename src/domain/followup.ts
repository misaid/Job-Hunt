import { DAY_MS } from '../config.js';
import type { Interaction, Person, Settings } from '../types.js';

export type FollowUpReason = 'not_connected' | 'disabled' | 'no_message' | 'replied' | 'recent' | 'due';

export interface FollowUpStatus {
  due: boolean;
  dueAt: string | null;
  daysSinceLastMessage: number | null;
  reason: FollowUpReason;
}

export interface FollowUpInput {
  person: Person;
  campaignId?: string;
  interactions: Interaction[];
  settings: Settings;
  now: Date;
}

/**
 * Follow-ups are derived, never scheduled. The clock starts at the last
 * outbound message (one sent from the app or one the owner sent on LinkedIn) and resets when a reply
 * arrives or another message is sent.
 * A reply is a hard stop: following up on someone who answered is the wrong
 * action, not a late one.
 */
export function followUpStatus(input: FollowUpInput): FollowUpStatus {
  const { person, campaignId, settings, now } = input;
  const none = (reason: FollowUpReason): FollowUpStatus => ({ due: false, dueAt: null, daysSinceLastMessage: null, reason });

  if (person.relationship !== 'connected') return none('not_connected');
  if (!Number.isFinite(settings.followUpAfterDays) || settings.followUpAfterDays <= 0) return none('disabled');

  const sent = input.interactions
    .filter((item) => item.personId === person.id && (item.type === 'message_sent' || item.type === 'message_external') && item.outcome === 'ok')
    // A message sent outside the app carries no campaign, so it is contact in every campaign the person is in.
    .filter((item) => campaignId === undefined || item.type === 'message_external' || item.campaignId === campaignId)
    .filter((item) => !item.stage || item.stage === 'follow_up')
    .sort((a, b) => (a.at < b.at ? 1 : a.at > b.at ? -1 : 0));
  const last = sent[0];
  if (!last) return none('no_message');

  const replied = input.interactions.some((item) =>
    item.personId === person.id
    && (item.type === 'reply_logged' || item.type === 'reply_detected')
    && item.outcome === 'ok'
    // A reply logged for a conversation held outside any campaign carries no campaign, so (like an outside message) it counts in every campaign.
    && (campaignId === undefined || item.campaignId === undefined || item.campaignId === campaignId)
    && item.at > last.at);
  if (replied) return { due: false, dueAt: null, daysSinceLastMessage: null, reason: 'replied' };

  const lastAt = new Date(last.at);
  const dueAt = new Date(lastAt.getTime() + settings.followUpAfterDays * DAY_MS);
  const days = Math.floor((now.getTime() - lastAt.getTime()) / DAY_MS);
  return now.getTime() >= dueAt.getTime()
    ? { due: true, dueAt: dueAt.toISOString(), daysSinceLastMessage: days, reason: 'due' }
    : { due: false, dueAt: dueAt.toISOString(), daysSinceLastMessage: days, reason: 'recent' };
}

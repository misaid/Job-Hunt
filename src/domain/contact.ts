import type { Interaction } from '../types.js';

/**
 * Whether an interaction is outbound contact the owner can be said to have made at `interaction.at`: a delivered app send, or a message sent
 * on LinkedIn outside the app whose time is actually known. An outside message recorded from a first or unanchored read carries only the
 * sync time, so it may be years old; an unknown time is never treated as recent contact. A missing `dateKnown` (an older export) is unknown.
 * Every "has this person been messaged" rule (Today queue, follow-ups, the target move) goes through here; stats and pacing do not use it,
 * because an outside message is never an app send.
 */
export function isDatedContact(interaction: Pick<Interaction, 'type' | 'outcome' | 'dateKnown'>): boolean {
  if (interaction.outcome !== 'ok') return false;
  if (interaction.type === 'message_sent') return true;
  return interaction.type === 'message_external' && interaction.dateKnown === true;
}

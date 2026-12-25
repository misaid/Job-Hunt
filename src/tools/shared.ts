import type { Deps } from '../deps.js';

/** The humanizer gate sentence in the prepare_* descriptions. The dashboard chat swaps it for its own guidance, so both sides use this one string. */
export const HUMANIZER_REQUIREMENT = 'The text must already be recorded with record_humanized, or this fails with HUMANIZER_REQUIRED.';

export function countTargets(deps: Deps, campaignId: string): Record<string, number> {
  const counts = { new: 0, requested: 0, connected: 0, not_reached_out: 0, messaged: 0, replied: 0, skipped: 0, unknown: 0, email_required: 0 };
  for (const { target } of deps.store.listTargets({ campaignId })) counts[target.status] += 1;
  return counts;
}

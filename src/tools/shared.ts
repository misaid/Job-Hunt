import type { Deps } from '../deps.js';
import type { Campaign, Person } from '../types.js';

export function publicPerson(person: Person): Person {
  return { ...person };
}

export function publicCampaign(campaign: Campaign): Campaign {
  return { ...campaign };
}

export function countTargets(deps: Deps, campaignId: string): Record<string, number> {
  const counts = { new: 0, requested: 0, connected: 0, not_reached_out: 0, messaged: 0, replied: 0, skipped: 0, unknown: 0, email_required: 0 };
  for (const { target } of deps.store.listTargets({ campaignId })) counts[target.status] += 1;
  return counts;
}

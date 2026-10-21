import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import { awaitDelay } from '../domain/pacing.js';
import type { MediaRecord, MediaKind } from '../types.js';

export interface CaptureMediaResult {
  captured: number;
  skipped: number;
  failed: number;
  remaining: number;
  records: MediaRecord[];
}

export async function captureMedia(
  deps: Deps,
  input: { kinds?: MediaKind[]; campaignId?: string; limit?: number },
): Promise<CaptureMediaResult> {
  const kinds = input.kinds ?? ['person', 'company'];
  const limit = input.limit ?? 10;
  const wantedPeople = kinds.includes('person');
  const wantedCompanies = kinds.includes('company');

  const people = wantedPeople
    ? deps.store.listPeople()
      .filter((person) => input.campaignId === undefined || deps.store.getTarget(input.campaignId, person.id) !== undefined)
      .filter((person) => deps.store.getMedia('person', personMediaKey(person.profileSlug)) === undefined)
    : [];

  const companies = wantedCompanies
    ? [...new Map(
      deps.store.listCampaigns()
        .filter((campaign) => input.campaignId === undefined || campaign.id === input.campaignId)
        .map((campaign) => [companyMediaKey(campaign.company), campaign.company] as const),
    ).entries()]
      .filter(([key]) => deps.store.getMedia('company', key) === undefined)
    : [];

  const work: Array<{ visit: () => Promise<void>; key: string; kind: MediaKind }> = [
    ...people.map((person) => ({
      kind: 'person' as MediaKind,
      key: personMediaKey(person.profileSlug),
      visit: async () => { await deps.browser.getProfile(person.profileSlug); },
    })),
    ...companies.map(([key, name]) => ({
      kind: 'company' as MediaKind,
      key,
      visit: async () => { await deps.browser.resolveCompanyId({ company: name }); },
    })),
  ];

  const batch = work.slice(0, limit);
  const records: MediaRecord[] = [];
  let failed = 0;

  for (let index = 0; index < batch.length; index += 1) {
    const item = batch[index]!;
    if (index > 0) await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
    // Re-check: an earlier capture in this batch may already have written this key.
    if (deps.store.getMedia(item.kind, item.key) !== undefined) continue;
    try {
      await item.visit();
    } catch {
      // A visit that throws is not automatically a failure: check the store below.
    }
    const record = deps.store.getMedia(item.kind, item.key);
    if (record === undefined) failed += 1;
    else records.push(record);
  }

  const remaining = Math.max(0, work.length - records.length);
  const skipped = batch.length - records.length - failed;

  return {
    captured: records.length,
    skipped,
    failed,
    remaining,
    records,
  };
}

export function registerMediaTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'capture_media', 'Backfill profile photos and company logos for stored people and companies, paced and bounded. Never runs automatically.', z.object({
    kinds: z.array(z.enum(['person', 'company'])).optional(),
    campaignId: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional(),
  }), (d, input) => captureMedia(d, input));
}

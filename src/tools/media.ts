import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { companyMediaKey, personMediaKey } from '../media/paths.js';
import { loadMediaAttempts, saveMediaAttempts } from '../media/attempts.js';
import { awaitDelay } from '../domain/pacing.js';
import { isCompanyPageUrl } from '../domain/company.js';
import type { MediaRecord, MediaKind } from '../types.js';

export interface CaptureMediaResult {
  captured: number;
  skipped: number;
  failed: number;
  remaining: number;
  records: MediaRecord[];
  failedKeys: string[];
  /** Why each failed visit failed, when the browser said. */
  failures: Array<{ key: string; reason: string }>;
  /** Set when the batch ended early because LinkedIn asked for a login or pushed back. */
  stoppedEarly?: string;
}

/** Errors that mean LinkedIn is pushing back; more visits would only make it worse. */
const HARD_STOP_CODES: ReadonlySet<string> = new Set(['SESSION_EXPIRED', 'RATE_LIMITED', 'BROWSER_BUSY', 'SHUTTING_DOWN', 'QUIET_HOURS']);
const LIVE_JOB_STATUSES: ReadonlySet<string> = new Set(['campaign_started', 'applied', 'phone_screen', 'onsite', 'offer']);

export async function captureMedia(
  deps: Deps,
  input: { kinds?: MediaKind[]; campaignId?: string; limit?: number; liveOnly?: boolean },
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

  // Jobs are not campaign-scoped in this store; when a campaign is selected,
  // only that campaign's company is included.
  const companyEntries: Array<{ key: string; name: string; companyUrl?: string; companyId?: string }> = [];
  const campaignCompanies = wantedCompanies
    ? deps.store.listCampaigns()
      .filter((campaign) => input.liveOnly === false || campaign.archivedAt === undefined)
      .filter((campaign) => input.campaignId === undefined || campaign.id === input.campaignId)
      .map((campaign) => ({
        key: companyMediaKey(campaign.company),
        name: campaign.company,
        companyUrl: campaign.companyUrl,
        companyId: campaign.companyId,
      }))
    : [];
  const jobCompanies = (wantedCompanies && input.campaignId === undefined)
    ? deps.store.listJobs().filter((job) => input.liveOnly === false || LIVE_JOB_STATUSES.has(job.status) || job.status === 'new').map((job) => ({
        key: companyMediaKey(job.company),
        name: job.company,
      }))
    : [];
  const allCompanyEntries = [...campaignCompanies, ...jobCompanies];
  const seenCompanyKeys = new Set<string>();
  for (const entry of allCompanyEntries) {
    if (seenCompanyKeys.has(entry.key)) continue;
    seenCompanyKeys.add(entry.key);
    if (deps.store.getMedia('company', entry.key) === undefined) {
      companyEntries.push(entry);
    }
  }

  const work: Array<{ visit: () => Promise<void>; key: string; kind: MediaKind }> = [
    ...people.map((person) => ({
      kind: 'person' as MediaKind,
      key: personMediaKey(person.profileSlug),
      visit: async () => { await deps.browser.getProfile(person.profileSlug); },
    })),
    ...companyEntries.map((entry) => ({
      kind: 'company' as MediaKind,
      key: entry.key,
      visit: async () => {
        const url = entry.companyUrl?.trim();
        const id = entry.companyId?.trim();
        const pageUrl = url ? url : id ? `https://www.linkedin.com/company/${id}/` : undefined;
        // A page URL (even one that already carries the id) must be opened to capture the logo.
        if (pageUrl && isCompanyPageUrl(pageUrl)) await deps.browser.captureCompanyMedia({ company: entry.name, pageUrl });
        else await deps.browser.resolveCompanyId(pageUrl ? { company: entry.name, companyUrl: pageUrl } : { company: entry.name });
      },
    })),
  ];

  const attempts = loadMediaAttempts(deps.config.dataDir);
  work.sort((a, b) => {
    const aAttempt = attempts[a.key] ? new Date(attempts[a.key]!).getTime() : Number.NEGATIVE_INFINITY;
    const bAttempt = attempts[b.key] ? new Date(attempts[b.key]!).getTime() : Number.NEGATIVE_INFINITY;
    return aAttempt - bAttempt;
  });

  const batch = work.slice(0, limit);
  const records: MediaRecord[] = [];
  let failed = 0;
  const failedKeys: string[] = [];
  const failures: Array<{ key: string; reason: string }> = [];
  let stoppedEarly: string | undefined;

  for (let index = 0; index < batch.length; index += 1) {
    const item = batch[index]!;
    if (index > 0) await awaitDelay(deps.store.getSettings(), deps.sleep, deps.random);
    // Re-check: an earlier capture in this batch may already have written this key.
    if (deps.store.getMedia(item.kind, item.key) !== undefined) continue;
    let reason: string | undefined;
    try {
      await item.visit();
    } catch (err) {
      // A visit that throws is not automatically a failure: check the store below.
      const code = (err as { code?: unknown } | null)?.code;
      reason = `${typeof code === 'string' ? `${code}: ` : ''}${err instanceof Error ? err.message : String(err)}`.slice(0, 200);
      if (typeof code === 'string' && HARD_STOP_CODES.has(code)) {
        // Not this item's fault: leave it unmarked so it is tried again later, and stop the batch.
        stoppedEarly = reason;
        break;
      }
    }
    attempts[item.key] = deps.now().toISOString();
    const record = deps.store.getMedia(item.kind, item.key);
    if (record === undefined) {
      failed += 1;
      failedKeys.push(item.key);
      failures.push({ key: item.key, reason: reason ?? 'no media was recorded' });
    } else records.push(record);
  }

  saveMediaAttempts(deps.config.dataDir, attempts);

  const remaining = Math.max(0, work.length - records.length);
  const skipped = Math.max(0, batch.length - records.length - failed - (stoppedEarly !== undefined ? 1 : 0));

  return {
    captured: records.length,
    skipped,
    failed,
    remaining,
    records,
    failedKeys,
    failures,
    ...(stoppedEarly !== undefined ? { stoppedEarly } : {}),
  };
}

export function registerMediaTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'capture_media', 'Backfill profile photos and company logos for stored people and companies, paced and bounded. Never runs automatically.', z.object({
    kinds: z.array(z.enum(['person', 'company'])).optional(),
    campaignId: z.string().optional(),
    limit: z.number().int().min(1).max(50).optional(),
    liveOnly: z.boolean().optional(),
  }), (d, input) => captureMedia(d, input));
}

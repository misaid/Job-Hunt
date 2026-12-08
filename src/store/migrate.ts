import { DEFAULT_SETTINGS } from '../config.js';
import { AppError } from '../errors.js';
import { withVariantCodes } from '../domain/variants.js';
import type { StateDoc } from './state.js';

export const CURRENT_STATE_VERSION = 4;

export function defaultState(): StateDoc {
  return {
    version: CURRENT_STATE_VERSION,
    profile: null,
    campaigns: [],
    jobs: [],
    people: [],
    targets: [],
    interactions: [],
    approvals: [],
    variants: [],
    media: [],
    scheduledTasks: [],
    taskRuns: [],
    notifications: [],
    draftContexts: [],
    applyProfiles: [],
    applyApplications: [],
    applyDraftRequests: [],
    settings: { ...DEFAULT_SETTINGS },
  };
}

function invalid(why: string): AppError {
  return new AppError(
    'INVALID_INPUT',
    `The state document is not a valid state document: ${why}.`,
    'Inspect or move the state file aside, or restore it from a backup, then retry.',
  );
}

/**
 * Read a state document from any supported schema version and return the
 * current shape. A future version is refused rather than half-read: writing it
 * back would silently drop the fields a newer server added.
 */
export function migrateState(raw: unknown): StateDoc {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw invalid('expected a JSON object');
  }
  const source = raw as Partial<StateDoc> & { version?: unknown };
  const version = source.version ?? 1;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw invalid('missing or invalid version');
  }
  if (version > CURRENT_STATE_VERSION) {
    throw new AppError(
      'STATE_VERSION',
      `The state file uses schema version ${version}, but this server supports ${CURRENT_STATE_VERSION}.`,
      'Update jobhunt, or restore a backup made by this version. The file has been left untouched.',
      { version },
    );
  }
  if (!Array.isArray(source.campaigns)) throw invalid('campaigns must be an array');

  const base = defaultState();
  const migrated: StateDoc = {
    ...base,
    ...source,
    version: CURRENT_STATE_VERSION,
    profile: source.profile ?? null,
    // `archivedAt` is either a timestamp or absent; null or "" from an import means live.
    campaigns: source.campaigns.map((campaign) => {
      const { archivedAt, ...rest } = campaign as typeof campaign & { archivedAt?: unknown };
      return typeof archivedAt === 'string' && archivedAt !== '' ? { ...rest, archivedAt } : rest;
    }) as typeof source.campaigns,
    jobs: Array.isArray(source.jobs) ? source.jobs : [],
    people: Array.isArray(source.people) ? source.people : [],
    targets: Array.isArray(source.targets) ? source.targets : [],
    interactions: Array.isArray(source.interactions) ? source.interactions : [],
    approvals: Array.isArray(source.approvals) ? source.approvals : [],
    variants: Array.isArray(source.variants) ? source.variants : [],
    media: Array.isArray(source.media) ? source.media : [],
    scheduledTasks: Array.isArray(source.scheduledTasks) ? source.scheduledTasks : [],
    taskRuns: Array.isArray(source.taskRuns) ? source.taskRuns : [],
    notifications: Array.isArray(source.notifications) ? source.notifications : [],
    draftContexts: Array.isArray(source.draftContexts) ? source.draftContexts : [],
    applyProfiles: Array.isArray(source.applyProfiles) ? source.applyProfiles : [],
    applyApplications: Array.isArray(source.applyApplications) ? source.applyApplications : [],
    applyDraftRequests: Array.isArray(source.applyDraftRequests) ? source.applyDraftRequests : [],
    settings: { ...base.settings, ...(source.settings ?? {}) },
  };

  // Each block upgrades a document that older versions wrote; add the next one beside it.
  if (version < 4) {
    // A job whose campaign exists but was never applied is in the new Campaign started stage.
    const unapplied = new Set(migrated.campaigns.filter((campaign) => !campaign.appliedAt).map((campaign) => campaign.id));
    const at = new Date().toISOString();
    migrated.jobs = migrated.jobs.map((job) =>
      job.status === 'new' && job.campaignId !== undefined && unapplied.has(job.campaignId)
        ? { ...job, status: 'campaign_started', history: [...(job.history ?? []), { status: 'campaign_started', at }] }
        : job);
  }

  // Variant codes arrived with version 4, but a version 4 file written before they did has none. Giving
  // codes to the variants that lack one is safe at any version: a code that exists is never touched.
  migrated.variants = withVariantCodes(migrated.variants);

  return migrated;
}

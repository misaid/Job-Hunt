import { DEFAULT_SETTINGS } from '../config.js';
import { AppError } from '../errors.js';
import type { StateDoc } from './state.js';

const CURRENT_STATE_VERSION = 4;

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
 * Check a stored state document and return it in the current shape: defaults fill the settings
 * and any collection a hand-edited or imported file lacks. An older or newer schema is refused
 * rather than half-read: writing it back would drop or misread fields.
 */
export function migrateState(raw: unknown): StateDoc {
  if (typeof raw !== 'object' || raw === null || Array.isArray(raw)) {
    throw invalid('expected a JSON object');
  }
  const source = raw as Partial<StateDoc> & { version?: unknown };
  const { version } = source;
  if (typeof version !== 'number' || !Number.isInteger(version) || version < 1) {
    throw invalid('missing or invalid version');
  }
  if (version !== CURRENT_STATE_VERSION) {
    throw new AppError(
      'STATE_VERSION',
      `The state file uses schema version ${version}, but this server supports ${CURRENT_STATE_VERSION}.`,
      version > CURRENT_STATE_VERSION
        ? 'Update jobhunt, or restore a backup made by this version. The file has been left untouched.'
        : 'Restore a backup made by this version. The file has been left untouched.',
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
    settings: { ...base.settings, ...(source.settings ?? {}) },
  };
  // A collection that is missing or not an array reads as empty. The defaults say which fields are collections.
  for (const [key, fallback] of Object.entries(base)) {
    if (Array.isArray(fallback) && !Array.isArray((source as Record<string, unknown>)[key])) {
      (migrated as unknown as Record<string, unknown>)[key] = [];
    }
  }
  return migrated;
}

import { z } from 'zod';
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import type { Deps } from '../deps.js';
import { registerTool } from '../mcp/register.js';
import { AppError } from '../errors.js';
import { migrateState } from '../store/migrate.js';
import { PRIVATE_PROFILE_KEYS } from '../apply/private-keys.js';
import { withoutPrivateKeys } from './apply.js';
import { assertImportShape, sanitizeImport } from '../store/import.js';

export async function exportData(deps: Deps, _input: Record<string, never>) {
  const raw = deps.store.raw();
  const state = { ...raw, applyProfiles: raw.applyProfiles.map((p) => withoutPrivateKeys(p)) } as unknown as typeof raw;
  return {
    version: state.version,
    exportedAt: deps.now().toISOString(),
    state,
  };
}

/**
 * Replace all state from an exported bundle (or a raw state document). Import is
 * intentionally not a merge: merging two interaction logs would silently change
 * counts. The current file is copied first, so replace is undoable.
 */
export async function importData(deps: Deps, input: { data: unknown; mode: 'replace' }) {
  if (input.mode !== 'replace') {
    throw new AppError('INVALID_INPUT', 'only replace mode is supported', 'Pass mode:"replace"; merging two histories is not safe.');
  }
  const bundle = input.data;
  const raw = bundle !== null && typeof bundle === 'object' && 'state' in bundle
    ? (bundle as { state: unknown }).state
    : bundle;
  assertImportShape(raw);
  const { state: next, dropped, normalized } = sanitizeImport(migrateState(raw), deps.now());
  const kept = deps.store.getApplyProfile();
  if (kept !== null) {
    if (!next.applyProfiles.some((profile) => profile.id === 'default')) {
      const privateOnly: Record<string, unknown> = { id: 'default', updatedAt: kept.updatedAt };
      for (const key of PRIVATE_PROFILE_KEYS) if (kept[key] !== undefined) privateOnly[key] = kept[key];
      if (Object.keys(privateOnly).length > 2) next.applyProfiles = [...next.applyProfiles, privateOnly as unknown as (typeof next.applyProfiles)[number]];
    }
    next.applyProfiles = next.applyProfiles.map((profile) => {
      if (profile.id !== 'default') return profile;
      const restored: Record<string, unknown> = { ...profile };
      for (const key of PRIVATE_PROFILE_KEYS) if (restored[key] === undefined && kept[key] !== undefined) restored[key] = kept[key];
      return restored as unknown as typeof profile;
    });
  }
  deps.store.replaceAll(next);
  return {
    imported: true,
    version: next.version,
    dropped,
    normalized,
    counts: {
      campaigns: next.campaigns.length,
      jobs: next.jobs.length,
      people: next.people.length,
      targets: next.targets.length,
      interactions: next.interactions.length,
      approvals: next.approvals.length,
      applyProfiles: next.applyProfiles.length,
      applyApplications: next.applyApplications.length,
      applyDraftRequests: next.applyDraftRequests.length,
    },
  };
}

export function registerDataTools(server: McpServer, deps: Deps): void {
  registerTool(server, deps, 'export_data', 'Export the full local state as JSON (campaigns, jobs, people, targets, interactions, approvals, scheduled tasks, runs, notifications). Citizenship, clearance and self-identification answers in the Apply Profile are left out.', z.object({}), exportData);
  registerTool(server, deps, 'import_data', 'Replace local state from export_data output after validating and migrating it. A backup is written first.', z.object({
    data: z.unknown(),
    mode: z.literal('replace'),
  }), importData);
}

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { StateFile } from '../../src/store/state.js';
import { Store } from '../../src/store/repository.js';
import type { Deps } from '../../src/deps.js';
import { getSettings, updateSettings, updateSettingsSchema } from '../../src/tools/stats.js';
import { applySettingsPatch } from '../../src/domain/settings.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';

let dir: string;
let deps: Deps;
const NOW = new Date('2026-10-19T12:00:00Z');

beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-'));
  const store = new Store({ stateFile: new StateFile(path.join(dir, 'state.json')), now: () => NOW });
  deps = { store, browser: {} as never, config: {} as never, now: () => NOW, sleep: async () => undefined, random: () => 0.5 };
});
afterEach(() => fs.rmSync(dir, { recursive: true, force: true }));

describe('get_settings pacing', () => {
  it('reports what is left under the daily and weekly caps', async () => {
    const person = deps.store.upsertPerson({ profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 2 });
    for (let i = 0; i < 3; i += 1) deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, at: new Date(NOW.getTime() - 60_000) });
    deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, at: new Date(NOW.getTime() - 3 * 86_400_000) });
    deps.store.appendInteraction({ type: 'message_sent', personId: person.id, text: 'hi', at: new Date(NOW.getTime() - 60_000) });
    const out = await getSettings(deps, {});
    expect(out.invitesPerDay).toBe(10);
    expect(out.pacing.invites).toMatchObject({ usedToday: 3, capToday: 10, remainingToday: 7, usedWeek: 4, capWeek: 40, remainingWeek: 36, canSendNow: true });
    expect(out.pacing.messages).toMatchObject({ usedToday: 1, capToday: 25, remainingToday: 24, canSendNow: true });
    expect(out.pacing.quietHoursActive).toBe(false);
  });

  it('shows zero remaining and the next slot once the cap is reached', async () => {
    deps.store.updateSettings({ invitesPerDay: 2 });
    const person = deps.store.upsertPerson({ profileSlug: 'dana', name: 'Dana', headline: 'Engineer', company: 'Acme', profileUrl: 'https://www.linkedin.com/in/dana/', degree: 2 });
    for (let i = 0; i < 2; i += 1) deps.store.appendInteraction({ type: 'invite_sent', personId: person.id, at: new Date(NOW.getTime() - 3_600_000) });
    const out = await getSettings(deps, {});
    expect(out.pacing.invites).toMatchObject({ remainingToday: 0, canSendNow: false });
    expect(out.pacing.invites?.nextSlotAt).toBeDefined();
  });
});

describe('update_settings ceilings', () => {
  it('accepts the ceilings and refuses anything above them on write', async () => {
    await expect(updateSettings(deps, { invitesPerDay: 25, invitesPerWeek: 100, messagesPerDay: 50 })).resolves.toMatchObject({ invitesPerDay: 25 });
    await expect(updateSettings(deps, { invitesPerDay: 26 })).rejects.toThrow(/at most 25/);
    await expect(updateSettings(deps, { invitesPerWeek: 101 })).rejects.toThrow(/at most 100/);
    await expect(updateSettings(deps, { messagesPerDay: 51 })).rejects.toThrow(/at most 50/);
    expect(updateSettingsSchema.safeParse({ invitesPerDay: 26 }).success).toBe(false);
  });

  it('does not reject a value already saved above a ceiling when another setting changes', () => {
    const legacy = { ...DEFAULT_SETTINGS, invitesPerDay: 80, invitesPerWeek: 300 };
    const next = applySettingsPatch(legacy, { followUpAfterDays: 5 });
    expect(next.invitesPerDay).toBe(80);
    expect(next.invitesPerWeek).toBe(300);
    expect(() => applySettingsPatch(legacy, { invitesPerDay: 80 })).toThrow(/at most 25/);
    expect(applySettingsPatch(legacy, { invitesPerDay: 80 }, { enforceCeilings: false }).invitesPerDay).toBe(80);
  });
});

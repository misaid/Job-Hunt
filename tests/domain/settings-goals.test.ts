import { describe, expect, it } from 'vitest';
import { applySettingsPatch } from '../../src/domain/settings.js';
import { DEFAULT_SETTINGS } from '../../src/config.js';
import { migrateState } from '../../src/store/migrate.js';

describe('daily goals', () => {
  it('default to 5 applications, 15 invites and 5 messages a day', () => {
    expect(DEFAULT_SETTINGS).toMatchObject({ dailyGoalApplied: 5, dailyGoalInvites: 15, dailyGoalMessages: 5 });
  });

  it('accept whole numbers from zero up', () => {
    const next = applySettingsPatch(DEFAULT_SETTINGS, { dailyGoalApplied: 0, dailyGoalInvites: 20, dailyGoalMessages: 8 });
    expect(next).toMatchObject({ dailyGoalApplied: 0, dailyGoalInvites: 20, dailyGoalMessages: 8 });
  });

  it('reject negatives and fractions', () => {
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, { dailyGoalApplied: -1 })).toThrow(/dailyGoalApplied/);
    expect(() => applySettingsPatch(DEFAULT_SETTINGS, { dailyGoalInvites: 2.5 })).toThrow(/whole number/);
  });

  it('are filled in for a state file written before goals existed', () => {
    const { dailyGoalApplied: _a, dailyGoalInvites: _i, dailyGoalMessages: _m, ...old } = DEFAULT_SETTINGS;
    const migrated = migrateState({ version: 4, campaigns: [], settings: old });
    expect(migrated.settings).toMatchObject({ dailyGoalApplied: 5, dailyGoalInvites: 15, dailyGoalMessages: 5 });
  });
});

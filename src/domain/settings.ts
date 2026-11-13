import { AppError } from '../errors.js';
import type { Settings } from '../types.js';
import { assertTimeZone } from './timezone.js';

const NUMERIC_KEYS = [
  'invitesPerDay', 'invitesPerWeek', 'messagesPerDay',
  'minDelayMs', 'maxDelayMs', 'noteMaxChars', 'messageMaxChars',
  'followUpAfterDays', 'maxInvitesPerCampaignPerDay', 'maxMessagesPerCampaignPerDay',
  'dailyGoalApplied', 'dailyGoalInvites', 'dailyGoalMessages',
] as const satisfies readonly (keyof Settings)[];

const MIN_ONE_KEYS: ReadonlySet<keyof Settings> = new Set(['noteMaxChars', 'messageMaxChars']);

const INTEGER_KEYS: ReadonlySet<keyof Settings> = new Set([
  'followUpAfterDays', 'maxInvitesPerCampaignPerDay', 'maxMessagesPerCampaignPerDay',
  'dailyGoalApplied', 'dailyGoalInvites', 'dailyGoalMessages',
]);

/**
 * Account-safety ceilings, checked on write only. A value already saved above one is never rejected or
 * rewritten on read; it keeps working until someone changes that same setting.
 */
export const SETTING_CEILINGS: Partial<Record<keyof Settings, number>> = {
  invitesPerDay: 25,
  invitesPerWeek: 100,
  messagesPerDay: 50,
};

const HOUR_KEYS = ['quietHoursStartHour', 'quietHoursEndHour'] as const satisfies readonly (keyof Settings)[];

/**
 * One validator for the MCP tool and the dashboard. A settings write from the
 * cockpit must be exactly as safe as one from the AI client.
 */
export function applySettingsPatch(current: Settings, patch: Partial<Settings>, opts: { enforceCeilings?: boolean } = {}): Settings {
  const enforceCeilings = opts.enforceCeilings ?? true;
  const next: Settings = { ...current };
  for (const key of NUMERIC_KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      throw new AppError('INVALID_INPUT', `${key} must be a non-negative number`, 'Pass a number of 0 or greater.');
    }
    const ceiling = SETTING_CEILINGS[key];
    if (enforceCeilings && ceiling !== undefined && value > ceiling) {
      throw new AppError('INVALID_INPUT', `${key} must be at most ${ceiling}`, `Pass ${ceiling} or less: higher volumes risk the LinkedIn account.`, { max: ceiling });
    }
    if (MIN_ONE_KEYS.has(key) && value < 1) {
      throw new AppError('INVALID_INPUT', `${key} must be at least 1`, 'Pass a number of 1 or greater.');
    }
    if (INTEGER_KEYS.has(key) && !Number.isInteger(value)) {
      throw new AppError('INVALID_INPUT', `${key} must be a whole number`, 'Pass an integer, for example 7.');
    }
    next[key] = value;
  }
  for (const key of HOUR_KEYS) {
    const value = patch[key];
    if (value === undefined) continue;
    if (typeof value !== 'number' || !Number.isInteger(value) || value < 0 || value > 23) {
      throw new AppError('INVALID_INPUT', `${key} must be an hour between 0 and 23`, 'Pass an integer from 0 (midnight) to 23 (11pm).');
    }
    next[key] = value;
  }
  if (patch.quietHoursEnabled !== undefined) {
    if (typeof patch.quietHoursEnabled !== 'boolean') {
      throw new AppError('INVALID_INPUT', 'quietHoursEnabled must be a boolean', 'Pass true or false.');
    }
    next.quietHoursEnabled = patch.quietHoursEnabled;
  }
  if (patch.timezone !== undefined) {
    if (typeof patch.timezone !== 'string') {
      throw new AppError('INVALID_INPUT', 'timezone must be a string', 'Pass an IANA zone such as "America/Vancouver", or empty for the host zone.');
    }
    assertTimeZone(patch.timezone);
    next.timezone = patch.timezone.trim();
  }
  if (next.minDelayMs > next.maxDelayMs) {
    throw new AppError(
      'INVALID_INPUT',
      'minDelayMs must not exceed maxDelayMs',
      'Keep the minimum delay at or below the maximum.',
      { minDelayMs: next.minDelayMs, maxDelayMs: next.maxDelayMs },
    );
  }
  return next;
}

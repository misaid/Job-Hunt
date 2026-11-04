import type { SettingsPayload } from '../../shared/api-contract.js';

type Settings = SettingsPayload['settings'];

/** The settings form while it is being edited: a number box may be empty (a cleared field), never silently 0. */
export type SettingsForm = { [K in keyof Settings]: Settings[K] extends number ? Settings[K] | '' : Settings[K] };

const LABELS: Partial<Record<keyof Settings, string>> = {
  invitesPerDay: 'Invites per day',
  invitesPerWeek: 'Invites per week',
  messagesPerDay: 'Messages per day',
  maxInvitesPerCampaignPerDay: 'Max per-campaign per day (invites)',
  maxMessagesPerCampaignPerDay: 'Max per-campaign per day (messages)',
  dailyGoalApplied: 'Applications per day',
  dailyGoalInvites: 'Invites per day goal',
  dailyGoalMessages: 'Messages per day goal',
  minDelayMs: 'Min delay',
  maxDelayMs: 'Max delay',
  noteMaxChars: 'Note limit',
  messageMaxChars: 'Message limit',
  quietHoursStartHour: 'Start hour',
  quietHoursEndHour: 'End hour',
  followUpAfterDays: 'Follow-up after',
};

/** What to POST: every number filled in, or the labels of the fields still empty. */
export function settingsRequest(form: SettingsForm): { ok: true; settings: Settings } | { ok: false; missing: string[] } {
  // Only the number fields can be "empty"; an empty timezone is valid (it means the host zone).
  const missing = (Object.keys(LABELS) as (keyof Settings)[])
    .filter((key) => form[key] === '')
    .map((key) => LABELS[key] as string);
  if (missing.length > 0) return { ok: false, missing };
  return { ok: true, settings: form as Settings };
}

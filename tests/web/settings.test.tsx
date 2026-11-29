import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Settings from '@/views/Settings';
import type { SettingsPayload } from '../../src/shared/api-contract';

// Inlined rather than imported from src/config.ts: that file is Node-only
// (uses node:os, node:path, process) and tsconfig.web.json compiles this
// test with no Node types, so pulling it in breaks the web typecheck.
const SETTINGS = {
  invitesPerDay: 10,
  invitesPerWeek: 40,
  messagesPerDay: 25,
  minDelayMs: 3000,
  maxDelayMs: 9000,
  noteMaxChars: 300,
  messageMaxChars: 1900,
  quietHoursEnabled: false,
  quietHoursStartHour: 22,
  quietHoursEndHour: 7,
  timezone: 'America/Vancouver',
  followUpAfterDays: 7,
  maxInvitesPerCampaignPerDay: 0,
  maxMessagesPerCampaignPerDay: 0,
  dailyGoalApplied: 5, dailyGoalInvites: 15, dailyGoalMessages: 5,
};

const payload: SettingsPayload = {
  settings: SETTINGS,
  pacing: { rows: [
    { kind: 'invite', label: 'connection requests', today: 3, week: 12, dailyCap: 10, weeklyCap: 40 },
    { kind: 'message', label: 'messages', today: 1, week: 5, dailyCap: 25, weeklyCap: null },
  ] },
};

describe('Settings', () => {
  it('is an editable form, not a read-only panel', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    expect(html).toContain('<form');
    // Nothing is edited yet, so there is no save bar to take up room.
    expect(html).not.toContain('settings-bar');
    expect(html).not.toContain('This view is read-only');
  });

  it('pre-fills caps, delays, and limits from the live payload', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    expect(html).toContain('Invites per day');
    expect(html).toContain('Invites per week');
    expect(html).toContain('Messages per day');
    expect(html).toContain('Shortest pause');
    expect(html).toContain('Longest pause');
    expect(html).toContain('Note limit');
    expect(html).toContain('Message limit');
    expect(html).toMatch(/value="10"/);
    expect(html).toMatch(/value="3"/);
    expect(html).toMatch(/value="9"/);
    expect(html).toContain('3/10 today');
    expect(html).toContain('1/25 today');
  });

  it('pre-fills the follow-up window, timezone, and per-campaign caps', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    expect(html).toContain('Follow-up after');
    expect(html).toContain('Timezone');
    expect(html).toContain('value="America/Vancouver"');
    expect(html).toContain('Max per-campaign per day');
  });

  it('explains the disabled state clearly', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    expect(html).toContain('Enable quiet hours');
  });

  it('shows the quiet-hours controls when enabled', () => {
    const enabled: SettingsPayload = { ...payload, settings: { ...SETTINGS, quietHoursEnabled: true, quietHoursStartHour: 22, quietHoursEndHour: 7 } };
    const html = renderToStaticMarkup(<Settings payload={enabled} />);
    expect(html).toContain('checked=""');
    expect(html).toContain('value="22"');
    expect(html).toContain('value="7"');
  });

  it('has daily goals for the header rings, pre-filled', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    expect(html).toContain('Daily goals');
    expect(html).toContain('Applications per day');
    expect(html).toContain('Invites per day goal');
    expect(html).toContain('Messages per day goal');
    expect(html).toContain('0 hides the ring');
  });

  it('renders pacing cap number fields as obvious editable phone inputs with 44px targets', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    // The cap values are real editable number inputs, not static read-only fills.
    expect(html).toMatch(/value="10"/);
    expect(html).toMatch(/value="40"/);
    expect(html).toContain('type="number"');
    // Visible border and background so the box reads as an input, with its label right above it.
    expect(html).toContain('border');
    expect(html).toContain('bg-surface-2');
    expect(html).toContain('Invites per day');
    expect(html).toContain('Invites per week');
    expect(html).toContain('Messages per day');
    // Phone-scoped 44px touch target: max-md is the phone breakpoint (≤767px), desktop untouched.
    expect(html).toContain('max-md:h-11');
    expect(html).toContain('max-md:leading-11');
    // Constrained width so the value reads as an editable field, not an empty card.
    expect(html).toContain('max-md:w-28');
  });
});

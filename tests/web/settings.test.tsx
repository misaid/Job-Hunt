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
};

const payload: SettingsPayload = {
  settings: SETTINGS,
  pacing: { rows: [
    { kind: 'invite', label: 'connection requests', today: 3, week: 12, dailyCap: 10, weeklyCap: 40 },
    { kind: 'message', label: 'messages', today: 1, week: 5, dailyCap: 25, weeklyCap: null },
  ] },
};

describe('Settings', () => {
  it('says the view is read-only and points at update_settings', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    expect(html).toContain('read-only');
    expect(html).toContain('update_settings');
  });

  it('shows the pacing caps from the live payload, not hardcoded ones', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    expect(html).toContain('3/10 today');
    expect(html).toContain('1/25 today');
  });

  it('shows the delay window and character limits', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    expect(html).toContain(`${SETTINGS.noteMaxChars} chars`);
    expect(html).toContain(`${SETTINGS.messageMaxChars} chars`);
    expect(html).toContain(`${Math.round(SETTINGS.minDelayMs / 1000)}s`);
  });

  it('says quiet hours are disabled when they are', () => {
    const html = renderToStaticMarkup(<Settings payload={payload} />);
    expect(html).toContain('Disabled');
  });

  it('shows the quiet-hours window in 12-hour time when enabled', () => {
    const enabled: SettingsPayload = { ...payload, settings: { ...SETTINGS, quietHoursEnabled: true, quietHoursStartHour: 22, quietHoursEndHour: 7 } };
    const html = renderToStaticMarkup(<Settings payload={enabled} />);
    expect(html).toContain('10pm');
    expect(html).toContain('7am');
  });
});

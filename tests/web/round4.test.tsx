// @vitest-environment jsdom
import { afterEach, describe, expect, it } from 'vitest';
import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import { renderToStaticMarkup } from 'react-dom/server';
import Insights from '@/views/Insights';
import Settings from '@/views/Settings';
import { rateTone } from '@/lib/heat';
import type { PerfPayload, SettingsPayload } from '../../src/shared/api-contract';

afterEach(cleanup);

const perf: PerfPayload = {
  funnel: [{ key: 'discovered', label: 'Discovered', count: 48, percentOfDiscovered: null }],
  overTime: [],
  groups: { groupBy: 'company', groups: [], totals: { sent: 20, accepted: 8, replied: 3, acceptRate: 40, replyRate: 15 } },
  scores: { buckets: [], total: 0, min: 0, max: 0 },
  pacing: { rows: [] },
  timeToAccept: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  timeToReply: { buckets: [], total: 0, min: 0, max: 0, unit: 'days' },
  heatmap: { weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'], rows: [], max: 0 },
  jobHeatmap: { weeks: ['This week', 'Last week', '2 weeks ago', '3 weeks ago'], rows: [], max: 0 },
  pipeline: [{ stage: 'applied', label: 'Applied', count: 5 }, { stage: 'offer', label: 'Offer', count: 1 }],
  leaderboard: [
    { campaignId: 'c1', company: 'Acme', roleTitle: 'Data Engineer', status: 'active', archivedAt: null, companyMediaKey: null, targets: 10, contacted: 6, accepted: 4, toGreet: 4, replied: 3, topScore: 70, createdAt: '2026-10-01T00:00:00.000Z' },
    { campaignId: 'c2', company: 'Globex', roleTitle: 'SRE', status: 'active', archivedAt: null, companyMediaKey: null, targets: 10, contacted: 4, accepted: 1, toGreet: 1, replied: 0, topScore: 50, createdAt: '2026-10-01T00:00:00.000Z' },
  ],
  attention: [], attentionPeople: 0,
};

describe('Round 4 Insights', () => {
  it('tones a reply rate by whether anyone replied', () => {
    expect(rateTone(0)).toBe('quiet');
    expect(rateTone(1)).toBe('good');
  });

  it('the pipeline scales each stage bar to the largest count', () => {
    const html = renderToStaticMarkup(<Insights payload={perf} groupBy="company" onGroupBy={() => {}} />);
    expect(html).toContain('transform:scaleX(1)');
    expect(html).toContain('transform:scaleX(0.2)');
  });
});

describe('Round 4 Settings', () => {
  it('marks a dirty form with a dot as well as colour, and keeps the text', async () => {
    const SETTINGS = {
      invitesPerDay: 10, invitesPerWeek: 40, messagesPerDay: 25, minDelayMs: 3000, maxDelayMs: 9000, noteMaxChars: 300, messageMaxChars: 1900,
      quietHoursEnabled: false, quietHoursStartHour: 22, quietHoursEndHour: 7, timezone: 'America/Vancouver', followUpAfterDays: 7,
      maxInvitesPerCampaignPerDay: 0, maxMessagesPerCampaignPerDay: 0, dailyGoalApplied: 5, dailyGoalInvites: 15, dailyGoalMessages: 5,
    };
    const payload: SettingsPayload = { settings: SETTINGS, pacing: { rows: [] } };
    const { container } = render(<Settings payload={payload} />);
    // A clean form has no save bar, so it reserves no room for one; the first edit brings it in with the dot and the text.
    expect(container.querySelector('[data-dirty]')).toBeNull();
    fireEvent.change(screen.getByLabelText('Invites per day'), { target: { value: '12' } });
    const bar = container.querySelector('[data-dirty]');
    expect(bar?.getAttribute('data-dirty')).toBe('true');
    expect(bar?.textContent).toContain('Unsaved changes');
  });
});

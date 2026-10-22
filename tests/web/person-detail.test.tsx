import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import PersonDetail from '@/views/PersonDetail';
import type { PersonDetailPayload } from '../../src/shared/api-contract';

const NOW = new Date('2026-10-20T12:00:00.000Z');

const payload: PersonDetailPayload = {
  person: {
    id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed',
    profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'connected',
    location: null, score: 61, status: 'connected', campaignId: 'cmp_1', mediaKey: null,
  },
  scoreBreakdown: { functionRelevance: 40, persona: 15, personaKind: 'peer', degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 },
  notes: 'Met at a conference in May.',
  campaigns: [{ campaignId: 'cmp_1', company: 'Acme', roleTitle: 'Staff Engineer', status: 'connected', score: 61, variant: null }],
  interactions: [
    { id: 'int_2', type: 'accept_detected', at: '2026-10-19T00:00:00.000Z', text: null, outcome: 'ok', campaignId: 'cmp_1' },
    { id: 'int_1', type: 'invite_sent', at: '2026-10-18T00:00:00.000Z', text: null, outcome: 'ok', campaignId: 'cmp_1' },
  ],
};

function render(data: PersonDetailPayload): string {
  return renderToStaticMarkup(<PersonDetail payload={data} onBack={() => {}} onOpenCampaign={() => {}} now={NOW} />);
}

describe('PersonDetail', () => {
  it('shows the person, their score breakdown, and a way back', () => {
    const html = render(payload);
    expect(html).toContain('Dana Reed');
    expect(html).toContain('data-back');
    expect(html).toContain('all people');
    expect(html).toContain('61');
  });

  it('shows the notes when present and a prompt when absent', () => {
    expect(render(payload)).toContain('Met at a conference in May.');
    expect(render({ ...payload, notes: null })).toContain('No notes yet');
  });

  it('lists every campaign the person is a target in', () => {
    const html = render(payload);
    expect(html).toContain('data-campaign="cmp_1"');
    expect(html).toContain('Staff Engineer');
  });

  it('renders the interaction history newest first with an age', () => {
    const html = render(payload);
    const acceptedAt = html.indexOf('accepted the connection');
    const sentAt = html.indexOf('connection request sent');
    expect(acceptedAt).toBeGreaterThan(-1);
    expect(sentAt).toBeGreaterThan(-1);
    expect(acceptedAt).toBeLessThan(sentAt);
    expect(html).toContain('2 days ago');
  });

  it('renders an empty state when there is no score breakdown or history', () => {
    const html = render({ ...payload, scoreBreakdown: null, campaigns: [], interactions: [] });
    expect(html).toContain('Not a target in any campaign yet');
    expect(html).toContain('No activity recorded');
    expect(html).not.toContain('Score breakdown');
  });
});

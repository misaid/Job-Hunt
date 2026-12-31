import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import JobPanel from '@/components/JobPanel';
import PersonDetail from '@/views/PersonDetail';
import type { JobDetailPayload, PersonDetailPayload, PersonInteractionRow } from '../../src/shared/api-contract';

const row = (over: Partial<PersonInteractionRow> & { id: string; type: PersonInteractionRow['type']; at: string }): PersonInteractionRow => ({
  text: null, outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: null, draftText: null, variant: null, sentiment: null, ...over,
});

describe('JobPanel stage history', () => {
  const base: JobDetailPayload = {
    job: { id: 'job_1', title: 'Data Engineer', company: 'Acme', location: 'Edmonton', workplaceType: 'hybrid', url: '', postedText: '', postedAt: null, status: 'applied', previousStatus: null, interviewAt: null, appliedAt: null, mediaKey: null, campaignId: null, fit: null, contacted: 0, accepted: 0, replied: 0 },
    fit: null, description: '', campaign: null, topContacts: [],
    history: [{ status: 'applied', at: '2026-10-21T12:00:00.000Z' }, { status: 'phone_screen', at: '2026-11-02T12:00:00.000Z' }],
  };
  const render = (detail: JobDetailPayload) => renderToStaticMarkup(
    <JobPanel detail={detail} onClose={() => {}} onOpenCampaign={() => {}} onOpenOutreach={() => {}} onClear={() => {}} onRestore={() => {}} onSetInterview={() => {}} onSaveDescription={async () => {}} />,
  );
  it('shows the stage timeline when there is a history', () => {
    const html = render(base);
    expect(html).toContain('aria-label="Stage timeline"');
    expect(html).toContain('>Timeline<');
  });
  it('adds nothing without a history', () => {
    expect(render({ ...base, history: [] })).not.toContain('aria-label="Stage timeline"');
    expect(render({ ...base, history: undefined })).not.toContain('aria-label="Stage timeline"');
  });
});

describe('PersonDetail interactions', () => {
  const payload: PersonDetailPayload = {
    person: { id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed', profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'connected', location: null, score: 61, status: 'connected', campaignId: 'cmp_1', campaignRole: 'Staff Engineer', campaignCompany: 'Acme', mediaKey: null, discoveredAt: '2026-09-01T00:00:00.000Z' },
    scoreBreakdown: null, notes: null, campaigns: [], thread: null,
    interactions: [
      row({ id: 'int_1', type: 'message_sent', at: '2026-11-02T12:00:00.000Z' }),
      row({ id: 'int_2', type: 'reply_detected', at: '2026-11-03T12:00:00.000Z' }),
    ],
  };
  const render = (data: PersonDetailPayload) => renderToStaticMarkup(<PersonDetail payload={data} onBack={() => {}} onOpenCampaign={() => {}} now={new Date('2026-11-05T12:00:00.000Z')} />);
  it('shows each interaction on the timeline', () => {
    const html = render(payload);
    expect(html).toContain('Conversation');
    expect(html).toContain('Message sent');
    expect(html).toContain('Reply received');
    expect(html).toContain('<ol');
  });
  it('shows a message sent outside the app on the timeline as sent on LinkedIn, with its text', () => {
    const html = render({ ...payload, interactions: [row({ id: 'int_x', type: 'message_external', at: '2026-11-02T12:00:00.000Z', text: 'Sent from my phone', campaignId: null, dateKnown: true })] });
    expect(html).toContain('Sent on LinkedIn');
    expect(html).toContain('Sent from my phone');
  });
  it('shows an undated outside message as date unknown on the timeline, in its own group, never as the sync day', () => {
    const html = render({ ...payload, interactions: [
      row({ id: 'int_a', type: 'message_sent', at: '2026-11-01T12:00:00.000Z', text: 'App one' }),
      row({ id: 'int_x', type: 'message_external', at: '2026-11-02T12:00:00.000Z', text: 'Sent from my phone', campaignId: null, dateKnown: false }),
    ] });
    expect(html).toContain('Date unknown');
    expect(html).toContain('date unknown');
    expect(html).not.toContain('Nov 2');
    expect(html).toContain('Nov 1');
  });
  it('treats a missing dateKnown on an outside message as undated, like an older export', () => {
    const html = render({ ...payload, interactions: [row({ id: 'int_x', type: 'message_external', at: '2026-11-02T12:00:00.000Z', text: 'Sent from my phone', campaignId: null })] });
    expect(html).toContain('Date unknown');
    expect(html).not.toContain('Nov 2');
  });
  it('keeps the empty line when there is no activity', () => {
    const html = render({ ...payload, interactions: [] });
    expect(html).toContain('No activity yet.');
  });
});

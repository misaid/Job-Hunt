import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import PersonDetail from '@/views/PersonDetail';
import type { PersonDetailPayload } from '../../src/shared/api-contract';

const NOW = new Date('2026-10-20T12:00:00.000Z');

const payload: PersonDetailPayload = {
  person: {
    id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed',
    profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'connected',
    location: null, score: 61, status: 'connected', campaignId: 'cmp_1', campaignRole: 'Staff Engineer', campaignCompany: 'Acme', mediaKey: null,
    discoveredAt: '2026-09-01T00:00:00.000Z',
  },
  scoreBreakdown: { functionRelevance: 40, persona: 15, personaKind: 'peer', degreeBonus: 6, mutualBonus: 0, unknownTitlePenalty: 0, total: 61 },
  notes: 'Met at a conference in May.',
  campaigns: [{ campaignId: 'cmp_1', company: 'Acme', roleTitle: 'Staff Engineer', status: 'connected', score: 61, variant: null }],
  thread: null,
  interactions: [
    { id: 'int_2', type: 'accept_detected', at: '2026-10-19T00:00:00.000Z', text: null, outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: null, draftText: null, variant: null, sentiment: null },
    { id: 'int_1', type: 'invite_sent', at: '2026-10-18T00:00:00.000Z', text: null, outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: 'apr_1', draftText: null, variant: null, sentiment: null },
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
    expect(html).toContain('All people');
    expect(html).toContain('61');
  });

  it('shows the notes when present and a prompt when absent', () => {
    expect(render(payload)).toContain('Met at a conference in May.');
    expect(render({ ...payload, notes: null })).toContain('No notes yet');
  });

  it('keeps the campaign status and score on the page when there is only one campaign', () => {
    const html = render(payload);
    expect(html).not.toMatch(/<section class="hidden"/);
    expect(html).toContain('Score 61');
  });

  it('drops the company from the headline line only when the headline names it as a word', () => {
    const at = (headline: string, company: string) => render({ ...payload, person: { ...payload.person, headline, company, campaignCompany: null }, campaigns: [] });
    expect(at('Metadata engineer', 'Meta')).toContain('Metadata engineer · Meta<');
    expect(at('Engineer at Meta', 'Meta')).toContain('>Engineer at Meta<');
  });

  it('lists every campaign the person is a target in', () => {
    const html = render(payload);
    expect(html).toContain('data-campaign="cmp_1"');
    expect(html).toContain('Staff Engineer');
  });

  it('renders the conversation chain oldest first with an age', () => {
    const html = render(payload);
    const sentAt = html.indexOf('Connection request');
    const acceptedAt = html.indexOf('Accepted the connection');
    expect(sentAt).toBeGreaterThan(-1);
    expect(acceptedAt).toBeGreaterThan(-1);
    expect(sentAt).toBeLessThan(acceptedAt);
    expect(html).toContain('2 days ago');
  });

  it('pairs a prepared draft with its send and shows the draft text', () => {
    const html = render({
      ...payload,
      interactions: [
        {
          id: 'int_p', type: 'message_prepared', at: '2026-10-19T09:00:00.000Z', text: null,
          outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: 'apr_2',
          draftText: 'Hi Dana, thanks for connecting.', variant: null, sentiment: null,
        },
        {
          id: 'int_s', type: 'message_sent', at: '2026-10-19T09:05:00.000Z', text: 'Hi Dana, thanks for connecting.',
          outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: 'apr_2', draftText: null, variant: null, sentiment: null,
        },
        {
          id: 'int_r', type: 'reply_logged', at: '2026-10-20T09:00:00.000Z', text: 'Happy to chat next week.',
          outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: null, draftText: null, variant: null, sentiment: null,
        },
      ],
    });
    expect(html).toContain('Message sent');
    expect(html).toContain('Hi Dana, thanks for connecting.');
    expect(html).not.toContain('Happy to chat next week.');
    // A short history is already readable: no tally line repeating it.
    expect(html).not.toContain('1 message');
    expect(html).not.toContain('1 reply');
  });

  it('tallies sent invites, messages and replies once the history is long, and never counts a draft as a message', () => {
    const sent = (id: string, at: string, approvalId: string) => ({ id, type: 'message_sent' as const, at, text: `Hi ${id}`, outcome: 'ok' as const, error: null, campaignId: 'cmp_1', approvalId, draftText: null, variant: null, sentiment: null });
    const html = render({
      ...payload,
      interactions: [
        ...payload.interactions,
        sent('int_a', '2026-10-19T09:00:00.000Z', 'apr_a'),
        sent('int_b', '2026-10-19T10:00:00.000Z', 'apr_b'),
        { id: 'int_d', type: 'message_prepared', at: '2026-10-19T11:00:00.000Z', text: null, outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: 'apr_d', draftText: 'Unsent', variant: null, sentiment: null },
        { id: 'int_r', type: 'reply_logged', at: '2026-10-20T09:00:00.000Z', text: null, outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: null, draftText: null, variant: null, sentiment: null },
      ],
    });
    expect(html).toContain('1 invite · 2 messages · 1 reply');
  });

  it('writes every date of the card in the reader\'s zone, so a heading and an age agree', () => {
    const html = render({
      ...payload,
      interactions: [{ id: 'int_z', type: 'invite_sent', at: '2026-10-24T23:30:00.000Z', text: null, outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: 'apr_z', draftText: null, variant: null, sentiment: null }],
    });
    // The suite runs in UTC: the day heading is the UTC day of the event, the same day any other date on the page shows.
    expect(html).toContain('Sat, Oct 24');
  });

  it('writes statuses as words, not stored values, and shows nothing for no relationship', () => {
    const html = render({ ...payload, person: { ...payload.person, status: 'not_reached_out', relationship: 'none' } });
    expect(html).toContain('>Not reached out<');
    expect(html).not.toContain('not_reached_out</');
    expect(html).not.toContain('>None<');
  });

  it('collapses repeated unsent drafts into one step', () => {
    const drafts = Array.from({ length: 4 }, (_unused, index) => ({
      id: `int_d${index}`, type: 'message_prepared' as const, at: `2026-10-19T09:0${index}:00.000Z`, text: null,
      outcome: 'ok' as const, error: null, campaignId: 'cmp_1', approvalId: `apr_${index}`,
      draftText: `Draft ${index}`, variant: null, sentiment: null,
    }));
    const html = render({ ...payload, interactions: drafts });
    expect(html).toContain('Message drafts (4)');
    expect(html).toContain('4 drafts · never sent');
    expect(html).toContain('Draft 3');
  });

  it('renders an empty state when there is no score breakdown or history', () => {
    const html = render({ ...payload, scoreBreakdown: null, campaigns: [], interactions: [] });
    expect(html).toContain('Not in any campaign yet');
    expect(html).toContain('No activity yet');
    expect(html).not.toContain('Score breakdown');
  });

  it('shows a detected reply as unopened, with the snippet LinkedIn showed', () => {
    const html = render({
      ...payload,
      interactions: [
        ...payload.interactions,
        { id: 'int_9', type: 'reply_detected', at: '2026-10-20T08:00:00.000Z', text: 'Happy to chat', outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: null, draftText: null, variant: null, sentiment: null },
      ],
    });
    expect(html).toContain('Happy to chat');
    expect(html).toContain('Reply (not opened)');
  });

  it('shows that a reply was logged without printing any logged text as a message', () => {
    const html = render({
      ...payload,
      interactions: [
        ...payload.interactions,
        { id: 'int_r', type: 'reply_logged', at: '2026-10-20T09:00:00.000Z', text: 'ANY LOGGED SUMMARY', outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: null, draftText: null, variant: null, sentiment: 'neutral' },
      ],
    });
    expect(html).not.toContain('ANY LOGGED SUMMARY');
  });

  it('gives the campaign, profile and add-note links a 44px touch target', () => {
    const html = renderToStaticMarkup(
      <PersonDetail
        payload={{ ...payload, notes: null }}
        onBack={() => {}}
        onOpenCampaign={() => {}}
        now={NOW}
        actions={{
          readonly: false,
          busy: null,
          onCheckReplies: () => {},
          onCheckAccepted: () => {},
          onSyncConversation: async () => {},
          onSnooze: () => {},
          onSaveNote: async () => {},
        }}
      />
    );
    const elementWith = (tag: string, bodyPattern: RegExp): string => {
      const elements = [...html.matchAll(new RegExp(`<${tag}\\b[^>]*>([\\s\\S]*?)<\\/${tag}>`, 'g'))];
      return elements.find(([, body = '']) => bodyPattern.test(body))?.[0] ?? '';
    };
    const controls: Array<[string, string]> = [
      ['campaign link', elementWith('button', /Acme · Staff Engineer/)],
      ['Profile link', elementWith('a', /^Profile/)],
      ['Add note button', elementWith('button', /^Add note$/)],
    ];
    for (const [label, control] of controls) expect(control, label).toContain('pointer-coarse:min-h-11');
  });
});

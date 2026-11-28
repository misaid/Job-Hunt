import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import JobPanel from '@/components/JobPanel';
import PersonDetail from '@/views/PersonDetail';
import { ToolChipRow } from '@/components/ToolChip';
import { MAX_INTERACTION_CHIPS, interactionChips, shortDay, stageChips, stageSummary } from '@/lib/activity';
import { SCHEDULER_SKIP_MARKER } from '../../src/shared/markers';
import type { JobDetailPayload, PersonDetailPayload, PersonInteractionRow } from '../../src/shared/api-contract';

const row = (over: Partial<PersonInteractionRow> & { id: string; type: PersonInteractionRow['type']; at: string }): PersonInteractionRow => ({
  text: null, outcome: 'ok', error: null, campaignId: 'cmp_1', approvalId: null, draftText: null, variant: null, sentiment: null, ...over,
});

describe('shortDay', () => {
  it('writes the month and day, and n/a for a time it cannot read', () => {
    expect(shortDay('2026-10-21T12:00:00.000Z')).toBe('Oct 21');
    expect(shortDay('not a date')).toBe('n/a');
  });
});

describe('stageChips', () => {
  const history = [
    { status: 'campaign_started', at: '2026-10-10T12:00:00.000Z' },
    { status: 'applied', at: '2026-10-21T12:00:00.000Z' },
    { status: 'phone_screen', at: '2026-11-02T12:00:00.000Z' },
  ];
  it('makes one chip per stage, oldest first, as "Stage, Mon D"', () => {
    const chips = stageChips(history, new Date('2026-11-05T12:00:00.000Z'));
    expect(chips.map((c) => c.label)).toEqual(['Campaign started, Oct 10', 'Applied, Oct 21', 'Phone screen, Nov 2']);
    expect(chips.map((c) => c.glyph)).toEqual(['megaphone', 'check', 'phone']);
    expect(chips.map((c) => c.tone)).toEqual(['sky', 'mint', 'accent']);
    expect(stageSummary(chips)).toBe('3 stages, latest Phone screen');
  });
  it('gives a rejection a coral chip and an empty history no chips and no summary', () => {
    const chips = stageChips([{ status: 'applied', at: '2026-10-21T12:00:00.000Z' }, { status: 'rejected', at: '2026-10-25T12:00:00.000Z' }], new Date('2026-11-05T12:00:00.000Z'));
    expect(chips[1]).toMatchObject({ label: 'Rejected, Oct 25', tone: 'coral', glyph: 'x' });
    expect(stageSummary(stageChips([], new Date()))).toBe('');
    expect(stageSummary(chips.slice(0, 1))).toBe('1 stage, latest Applied');
  });
});

describe('interactionChips', () => {
  it('words each event and counts what happened', () => {
    const { chips, summary, earlier } = interactionChips([
      row({ id: 'a', type: 'invite_sent', at: '2026-10-18T12:00:00.000Z' }),
      row({ id: 'b', type: 'accept_detected', at: '2026-10-19T12:00:00.000Z' }),
      row({ id: 'c', type: 'message_sent', at: '2026-11-02T12:00:00.000Z' }),
      row({ id: 'd', type: 'reply_detected', at: '2026-11-03T12:00:00.000Z' }),
    ]);
    expect(chips.map((c) => c.label)).toEqual(['Invite sent, Oct 18', 'Invite accepted, Oct 19', 'Message sent, Nov 2', 'Reply received, Nov 3']);
    expect(summary).toBe('4 events, 1 message sent, 1 reply');
    expect(earlier).toBe(0);
  });
  it('says date unknown on the chip of an outside message the sync could not date', () => {
    const { chips } = interactionChips([
      row({ id: 'b', type: 'message_external', at: '2026-11-03T12:00:00.000Z', text: 'x', campaignId: null, dateKnown: false }),
      row({ id: 'c', type: 'message_external', at: '2026-11-04T12:00:00.000Z', text: 'y', campaignId: null }),
    ]);
    expect(chips.map((c) => c.label)).toEqual(['Sent on LinkedIn, date unknown', 'Sent on LinkedIn, date unknown']);
    expect(chips[0]?.title).toBe('Date unknown');
  });
  it('words a message sent outside the app as sent on LinkedIn, and does not count it as an app send', () => {
    const { chips, summary } = interactionChips([
      row({ id: 'a', type: 'message_sent', at: '2026-11-02T12:00:00.000Z' }),
      row({ id: 'b', type: 'message_external', at: '2026-11-03T12:00:00.000Z', text: 'Sent from my phone', campaignId: null, dateKnown: true }),
    ]);
    expect(chips.map((c) => c.label)).toEqual(['Message sent, Nov 2', 'Sent on LinkedIn, Nov 3']);
    expect(chips[1]).toMatchObject({ glyph: 'send', tone: 'accent' });
    expect(summary).toBe('2 events, 1 message sent, 1 sent on LinkedIn');
  });
  it('marks a failed send in coral and counts it', () => {
    const { chips, summary } = interactionChips([row({ id: 'a', type: 'message_sent', at: '2026-11-02T12:00:00.000Z', outcome: 'error', error: 'x' })]);
    expect(chips[0]).toMatchObject({ label: 'Message failed, Nov 2', tone: 'coral', glyph: 'alert' });
    expect(summary).toBe('1 event, 1 failed');
  });
  it('leaves out searches, the scheduler skip marker, and a draft that was sent', () => {
    const { chips } = interactionChips([
      row({ id: 'a', type: 'search', at: '2026-10-01T12:00:00.000Z' }),
      row({ id: 'b', type: 'note', at: '2026-10-02T12:00:00.000Z', text: `${SCHEDULER_SKIP_MARKER}: no match` }),
      row({ id: 'c', type: 'message_prepared', at: '2026-10-03T12:00:00.000Z', approvalId: 'apr_1' }),
      row({ id: 'd', type: 'message_sent', at: '2026-10-04T12:00:00.000Z', approvalId: 'apr_1' }),
      row({ id: 'e', type: 'message_prepared', at: '2026-10-05T12:00:00.000Z', approvalId: 'apr_2' }),
      row({ id: 'f', type: 'note', at: '2026-10-06T12:00:00.000Z', text: 'Met at a talk' }),
    ]);
    expect(chips.map((c) => c.key)).toEqual(['d', 'e', 'f']);
  });
  it('keeps the newest chips and counts the earlier ones', () => {
    const rows = Array.from({ length: MAX_INTERACTION_CHIPS + 3 }, (_, i) => row({ id: `r${i}`, type: 'note', at: `2026-10-${String(i + 1).padStart(2, '0')}T12:00:00.000Z`, text: 'n' }));
    const { chips, earlier } = interactionChips(rows);
    expect(chips).toHaveLength(MAX_INTERACTION_CHIPS);
    expect(earlier).toBe(3);
    expect(chips[chips.length - 1]!.key).toBe(`r${MAX_INTERACTION_CHIPS + 2}`);
  });
  it('writes n/a for a time it cannot read and returns nothing for nothing', () => {
    expect(interactionChips([row({ id: 'a', type: 'note', at: 'garbage', text: 'n' })]).chips[0]!.label).toBe('Note added, n/a');
    expect(interactionChips([])).toEqual({ chips: [], earlier: 0, summary: '' });
  });
});

describe('ToolChipRow', () => {
  it('renders nothing for no chips', () => {
    expect(renderToStaticMarkup(<ToolChipRow label="x" summary="s" chips={[]} />)).toBe('');
  });
  it('is a labelled list of decorative-glyph chips with a summary line', () => {
    const chips = stageChips([{ status: 'applied', at: '2026-10-21T12:00:00.000Z' }], new Date('2026-11-05T12:00:00.000Z'));
    const html = renderToStaticMarkup(<ToolChipRow label="Stage history" summary="1 stage, latest Applied" chips={chips} earlier={2} />);
    expect(html).toContain('aria-label="Stage history"');
    expect(html).toContain('1 stage, latest Applied');
    expect(html).toContain('Applied, Oct 21');
    expect(html).toContain('+2 earlier');
    expect(html).toContain('aria-hidden="true"');
    expect(html).not.toContain('<button');
  });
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
  it('shows the timeline only, with no chips or count line restating it', () => {
    const html = render(base);
    expect(html).not.toContain('aria-label="Stage history"');
    expect(html).not.toContain('2 stages, latest Phone screen');
    expect(html).toContain('aria-label="Stage timeline"');
    expect(html).toContain('>Timeline<');
  });
  it('adds nothing without a history', () => {
    expect(render({ ...base, history: [] })).not.toContain('aria-label="Stage timeline"');
    expect(render({ ...base, history: undefined })).not.toContain('aria-label="Stage timeline"');
  });
});

describe('PersonDetail interaction chips', () => {
  const payload: PersonDetailPayload = {
    person: { id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed', profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'connected', location: null, score: 61, status: 'connected', campaignId: 'cmp_1', campaignRole: 'Staff Engineer', campaignCompany: 'Acme', mediaKey: null, discoveredAt: '2026-09-01T00:00:00.000Z' },
    scoreBreakdown: null, notes: null, campaigns: [], thread: null,
    interactions: [
      row({ id: 'int_1', type: 'message_sent', at: '2026-11-02T12:00:00.000Z' }),
      row({ id: 'int_2', type: 'reply_detected', at: '2026-11-03T12:00:00.000Z' }),
    ],
  };
  const render = (data: PersonDetailPayload) => renderToStaticMarkup(<PersonDetail payload={data} onBack={() => {}} onOpenCampaign={() => {}} now={new Date('2026-11-05T12:00:00.000Z')} />);
  it('shows the timeline only: no chip row or event count repeating it', () => {
    const html = render(payload);
    expect(html).not.toContain('aria-label="Interaction summary"');
    expect(html).not.toContain('Message sent, Nov 2');
    expect(html).not.toContain('2 events');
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
    expect(html).not.toContain('aria-label="Interaction summary"');
    expect(html).toContain('No activity yet.');
  });
});

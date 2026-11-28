import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Outreach, { ThreadView, ComposeView } from '@/views/Outreach';
import type { DraftCheck } from '../../src/shared/api-contract';
import type { Conversation } from '@/lib/outreach';
import type { SummaryPayload } from '../../src/shared/api-contract';

const entry = (rung: string, personId: string, title: string, acceptedAt?: string) => ({ rung, personId, title, subtitle: 'Acme · Staff Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61, ...(acceptedAt === undefined ? {} : { acceptedAt }) });
const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 16, accepted: 5, pendingApprovals: 2 },
  rungs: {
    pendingApprovals: 2,
    groups: [
      { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'p1', 'Dana Reed')] },
      { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'p2', 'Bo Low', '2026-10-18T12:00:00.000Z')] },
    ],
  },
} as unknown as SummaryPayload;

const render = (p: SummaryPayload) => renderToStaticMarkup(<Outreach payload={p} />);

// The sidebar ages accepts against the clock, so pin it to the payload's moment.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse(payload.generatedAt)); });
afterEach(() => { vi.useRealTimers(); });

describe('Outreach', () => {
  it('lists the people who need you under their group headings', () => {
    const html = render(payload);
    expect(html).toContain('Replied, your turn');
    expect(html).toContain('Accepted, say hi');
    expect(html).toContain('Dana Reed');
    expect(html).toContain('Bo Low');
  });

  it('lists a connection with no accept time under Already connected, with the can message now chip', () => {
    const html = render({ ...payload, rungs: { pendingApprovals: 0, groups: [{ rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'p3', 'Cy Wu')] }] } } as unknown as SummaryPayload);
    expect(html).toContain('Already connected');
    expect(html).toContain('can message now');
    expect(html).not.toContain('Accepted, say hi');
    expect(html).toContain('Cy Wu');
  });

  it('puts the Focused/All segment first and keeps Outreach stats out of the top bar', () => {
    const html = render(payload);
    expect(html).not.toMatch(/<b[^>]*>16<\/b>\s*sent/);
    expect(html).not.toMatch(/<b[^>]*>2<\/b>\s*to do/);
    expect(html.indexOf('aria-label="Outreach view"')).toBeLessThan(html.indexOf('Check inbox'));
  });

  it('opens the first person by default and offers to read the waiting reply, with no send button', () => {
    const html = render(payload);
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('Read thread and draft');
    expect(html).not.toContain('Review and send');
    expect(html).not.toContain('Approve');
  });

  it('rings each queue avatar and the open person with their fit, and has no Fit/Details side card', () => {
    const html = render(payload);
    // Two queue rows plus the open person's header avatar.
    expect(html.match(/data-fit-ring="mint"/g)?.length).toBe(3);
    expect(html.match(/title="Fit 61"/g)?.length).toBe(3);
    expect(html).toContain('<span class="sr-only">Fit 61</span>');
    expect(html).not.toContain('Details');
    expect(html).not.toContain('score 61');
  });

  it('shows inbox zero when nobody needs you', () => {
    const html = render({ ...payload, rungs: { pendingApprovals: 0, groups: [] } } as unknown as SummaryPayload);
    expect(html).toContain('Inbox zero');
  });
});

describe('ThreadView', () => {
  const at = '2026-10-20T00:00:00.000Z';
  const conv = (over: Partial<Conversation>): Conversation => ({ messages: [], full: false, readAt: null, sentiment: null, ...over });
  const msg = (over: Partial<Conversation['messages'][number]>) => ({ id: '1', direction: 'in' as const, text: 'x', at, unopened: false, kind: 'message' as const, ...over });

  it('marks a reply known only from the inbox preview and says how to read the full thread', () => {
    const html = renderToStaticMarkup(<ThreadView name="Yousuf Jamal" conversation={conv({ messages: [msg({ text: 'Bing chiling', unopened: true })] })} />);
    expect(html).toContain('Bing chiling');
    expect(html).toContain('Preview only');
    expect(html).toContain('Read thread and draft');
    expect(html).toContain('marks it seen');
  });

  it('shows the whole thread with a note saying when it was read, and no preview notice', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, messages: [msg({ text: 'Hello', label: '1:47 PM' }), msg({ id: '2', direction: 'out', text: 'Hi Dana', label: 'Oct 18' })] })} />);
    expect(html).toContain('Full conversation');
    expect(html).toContain('1:47 PM');
    expect(html).toContain('Hi Dana');
    expect(html).not.toContain('Preview only');
  });

  it('shows the overall sentiment next to the full-conversation line, and nothing about summaries', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, sentiment: 'neutral', messages: [msg({ text: 'Hi' })] })} />);
    expect(html).toContain('Overall: neutral');
    expect(html).not.toContain('Summary');
  });

  it('shows no sentiment chip until the thread has been rated', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, messages: [msg({ text: 'Hi' })] })} />);
    expect(html).not.toContain('Overall:');
  });

  it('labels an outgoing message by where it was sent from, and leaves legacy and incoming ones unlabelled', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, messages: [
      msg({ id: '1', direction: 'out', text: 'From the app', source: 'app' }),
      msg({ id: '2', direction: 'out', text: 'From my phone', source: 'linkedin' }),
      msg({ id: '3', direction: 'out', text: 'Legacy send' }),
      msg({ id: '4', direction: 'in', text: 'A reply' }),
    ] })} />);
    expect(html.match(/Sent from the app/g)).toHaveLength(1);
    expect(html.match(/Sent on LinkedIn/g)).toHaveLength(1);
    expect(html).toContain('Legacy send');
  });

  it('labels an app message whose send is not confirmed as not confirmed, never as sent from the app', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, messages: [
      msg({ id: '1', direction: 'out', text: 'Pending', source: 'app', unconfirmed: true, label: 'time unknown' }),
    ] })} />);
    expect(html).toContain('Sent, not confirmed');
    expect(html).not.toContain('Sent from the app');
  });

  it('shows an attachment as a file chip with its name, with or without text', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, messages: [
      msg({ id: '1', direction: 'out', text: 'See attached', attachments: [{ name: 'Resume.pdf' }, { name: 'Cover letter.docx' }] }),
      msg({ id: '2', direction: 'in', text: '', attachments: [{ name: 'Portfolio.zip' }] }),
    ] })} />);
    expect(html).toContain('Resume.pdf');
    expect(html).toContain('Cover letter.docx');
    expect(html).toContain('Portfolio.zip');
    expect(html).toContain('title="Cover letter.docx"');
    expect(html).toContain('See attached');
    expect(html).not.toContain('<a ');
  });

  it('shows an earlier-history note above a gap marker and nowhere else', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, messages: [
      msg({ id: '1', text: 'before the gap' }),
      msg({ id: '2', text: 'after the gap', gapBefore: true }),
    ] })} />);
    expect(html.match(/Earlier history not loaded/g)).toHaveLength(1);
    expect(html.indexOf('Earlier history not loaded')).toBeGreaterThan(html.indexOf('before the gap'));
    expect(html.indexOf('Earlier history not loaded')).toBeLessThan(html.indexOf('after the gap'));
  });

  it('groups by LinkedIn day heading when messages carry one, one heading per run', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, messages: [
      msg({ id: '1', text: 'a', dayLabel: 'Mon' }),
      msg({ id: '2', text: 'b', dayLabel: 'Mon' }),
      msg({ id: '3', text: 'c', dayLabel: 'Today' }),
    ] })} />);
    expect(html.match(/>Mon</g)).toHaveLength(1);
    expect(html.match(/>Today</g)).toHaveLength(1);
  });

  it('renders an old payload without the new fields exactly as before: no headings, labels, chips or notes', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, messages: [msg({ text: 'Hello', label: '1:47 PM' }), msg({ id: '2', direction: 'out', text: 'Hi Dana', label: 'Oct 18' })] })} />);
    expect(html).not.toContain('Sent from the app');
    expect(html).not.toContain('Sent on LinkedIn');
    expect(html).not.toContain('Earlier history');
    expect(html).not.toContain('<h4');
    expect(html).toContain('Dana · 1:47 PM');
    expect(html).toContain('You · Oct 18');
  });

  it('does not call an empty mirror a full conversation: it is not synced yet', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({ full: true, readAt: at, messages: [] })} />);
    expect(html).not.toContain('Full conversation');
    expect(html).toContain('Not synced');
  });

  it('says there are no messages for an empty thread', () => {
    expect(renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({})} />)).toContain('No messages.');
  });
});

describe('ComposeView', () => {
  const noop = () => {};
  const clean: DraftCheck = { ok: true, problems: [], charCount: 12, limit: 1900 };
  const base = { name: 'Dana Reed', waiting: false, draft: null, check: null, checks: [], busy: false, readonly: false, error: null, onRead: noop, onChange: noop, onWriteOwn: noop, onReview: noop };

  it('offers Read thread and draft when a reply is waiting and there is no draft', () => {
    const html = renderToStaticMarkup(<ComposeView {...base} waiting />);
    expect(html).toContain('Read thread and draft');
    expect(html).not.toContain('Review and send');
  });
  it('shows the editor and Review and send for a draft', () => {
    const html = renderToStaticMarkup(<ComposeView {...base} draft="Hello Dana" check={clean} />);
    expect(html).toContain('12 / 1900');
    expect(html).toContain('Review and send');
    expect(html).not.toMatch(/<button[^>]*disabled=""[^>]*>Review and send/);
  });
  it('says the draft was not humanized when the pass failed, and nothing otherwise', () => {
    const flagged = renderToStaticMarkup(<ComposeView {...base} draft="Hello Dana" check={clean} notHumanized />);
    expect(flagged).toContain('Not humanized');
    expect(flagged).toMatch(/role="status"[^>]*>Not humanized/);
    const normal = renderToStaticMarkup(<ComposeView {...base} draft="Hello Dana" check={clean} />);
    expect(normal).not.toContain('Not humanized');
  });
  it('disables Review and send and says why', () => {
    const bad: DraftCheck = { ok: false, charCount: 3, limit: 1900, problems: [{ code: 'FORBIDDEN_CHARACTERS', message: 'Remove [ ] from the message' }] };
    const html = renderToStaticMarkup(<ComposeView {...base} draft="a[b]" check={bad} />);
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Review and send/);
    expect(html).toContain('Remove [ ] from the message');
  });
  it('explains the view-only dashboard and keeps the action buttons, disabled', () => {
    const html = renderToStaticMarkup(<ComposeView {...base} waiting draft="Hi" check={clean} readonly />);
    expect(html).toContain('view-only');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Review and send/);
    const waiting = renderToStaticMarkup(<ComposeView {...base} waiting readonly />);
    expect(waiting).toMatch(/<button[^>]*disabled=""[^>]*><span[^>]*>Read thread and draft/);
    expect(waiting).toMatch(/<button[^>]*disabled=""[^>]*>Write my own/);
  });
  it('always offers Write my own when a reply is waiting and drafting failed', () => {
    const html = renderToStaticMarkup(<ComposeView {...base} waiting error={{ kind: 'other', text: 'Claude is unavailable' }} />);
    expect(html).toContain('Claude is unavailable');
    expect(html).toContain('Write my own');
  });
  it('makes the textarea read-only while a review is requested', () => {
    const html = renderToStaticMarkup(<ComposeView {...base} draft="Hi" check={clean} editLocked busy />);
    expect(html).toMatch(/<textarea[^>]*readOnly=""|<textarea[^>]*readonly=""/i);
  });
  it('disables Write my own while read-and-draft is in flight', () => {
    const html = renderToStaticMarkup(<ComposeView {...base} waiting busy />);
    expect(html).toContain('Reading…');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Write my own/);
    expect(renderToStaticMarkup(<ComposeView {...base} waiting />)).not.toMatch(/<button[^>]*disabled=""[^>]*>Write my own/);
  });
  it('shows Checking… right after an edit until the new check returns', () => {
    const html = renderToStaticMarkup(<ComposeView {...base} draft="Hi!" check={null} />);
    expect(html).toContain('Checking…');
    expect(html).toMatch(/<button[^>]*disabled=""[^>]*>Review and send/);
  });
});

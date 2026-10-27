import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Outreach, { ThreadView } from '@/views/Outreach';
import type { Conversation } from '@/lib/outreach';
import type { SummaryPayload } from '../../src/shared/api-contract';

const entry = (rung: string, personId: string, title: string) => ({ rung, personId, title, subtitle: 'Acme · Staff Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 });
const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 16, accepted: 5, pendingApprovals: 2 },
  rungs: {
    pendingApprovals: 2,
    groups: [
      { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'p1', 'Dana Reed')] },
      { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'p2', 'Bo Low')] },
    ],
  },
} as unknown as SummaryPayload;

const render = (p: SummaryPayload) => renderToStaticMarkup(<Outreach payload={p} />);

describe('Outreach', () => {
  it('lists the people who need you under their group headings', () => {
    const html = render(payload);
    expect(html).toContain('Replied, your turn');
    expect(html).toContain('Accepted, say hi');
    expect(html).toContain('Dana Reed');
    expect(html).toContain('Bo Low');
  });

  it('shows the stat strip', () => {
    const html = render(payload);
    expect(html).toMatch(/<b[^>]*>16<\/b>\s*sent/);
    expect(html).toMatch(/<b[^>]*>2<\/b>\s*need you/);
  });

  it('opens the first person by default and says sending is not connected yet', () => {
    const html = render(payload);
    expect(html).toContain('aria-current="true"');
    expect(html).toContain('Sending from the dashboard is not connected yet');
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
    expect(html).toContain('check_replies');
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

  it('says there are no messages for an empty thread', () => {
    expect(renderToStaticMarkup(<ThreadView name="Dana" conversation={conv({})} />)).toContain('No messages yet.');
  });
});

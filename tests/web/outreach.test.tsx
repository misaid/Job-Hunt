import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Outreach, { ThreadView } from '@/views/Outreach';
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
  it('marks a reply known only from the inbox preview and says how to read the full thread', () => {
    const html = renderToStaticMarkup(<ThreadView name="Yousuf Jamal" thread={[{ id: '1', direction: 'in', text: 'Bing chiling', at, unopened: true }]} />);
    expect(html).toContain('Bing chiling');
    expect(html).toContain('Preview only');
    expect(html).toContain('check_replies');
    expect(html).toContain('marks it seen');
  });

  it('shows no preview notice when every message was read in full', () => {
    const html = renderToStaticMarkup(<ThreadView name="Dana" thread={[{ id: '1', direction: 'in', text: 'Happy to chat', at, unopened: false }]} />);
    expect(html).not.toContain('Preview only');
  });

  it('says there are no messages for an empty thread', () => {
    expect(renderToStaticMarkup(<ThreadView name="Dana" thread={[]} />)).toContain('No messages yet.');
  });
});


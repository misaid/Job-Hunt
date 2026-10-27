import { describe, expect, it } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Outreach from '@/views/Outreach';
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

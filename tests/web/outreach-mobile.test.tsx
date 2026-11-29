import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import Outreach from '@/views/Outreach';
import type { SummaryPayload } from '../../src/shared/api-contract';

const REPLY = 'Good question, it rotates weekly. Want me to walk you through it?';
const generatedAt = '2026-11-29T12:00:00.000Z';
const entry = (personId: string, title: string, subtitle: string) => ({ rung: 'replied_awaiting', personId, title, subtitle, at: '2026-11-29T07:00:00.000Z', mediaKey: null, score: 74, detail: 'New reply, not opened' });
const payload = {
  generatedAt,
  counts: { sent: 16, accepted: 5, pendingApprovals: 2 },
  rungs: {
    pendingApprovals: 2,
    groups: [{ rung: 'replied_awaiting', label: 'Replied', entries: [entry('sam', 'Sam Ortiz', REPLY), entry('dana', 'Dana Reed', 'Thanks for reaching out. Happy to chat: what time works for you this week?')] }],
  },
} as unknown as SummaryPayload;

// The queue ages accepts against the clock, so pin it to the payload's moment.
beforeEach(() => { vi.useFakeTimers({ toFake: ['Date'] }); vi.setSystemTime(Date.parse(generatedAt)); });
afterEach(() => { vi.useRealTimers(); });

const html = (): string => renderToStaticMarkup(<Outreach payload={payload} />);

describe('Outreach queue on a phone', () => {
  it('sizes queue cards to the phone instead of leaving one cut off at the viewport edge', () => {
    // The wrapper keeps the desktop card width; the phone override is what makes a card fit the strip.
    const card = /class="([^"]*lg:w-auto)"[^>]*><button[^>]*class="pick-row/.exec(html())?.[1] ?? '';
    expect(card).toContain('max-md:w-[calc(100vw_-_2*var(--jh-gutter)_-_1rem)]');
  });

  it('shows the whole reply preview on a phone while wider screens still ellipsize it', () => {
    const markup = html();
    expect(markup).toContain(REPLY);
    const preview = /<small class="([^"]*)">Good question, it rotates/.exec(markup)?.[1] ?? '';
    expect(preview).toContain('truncate');
    expect(preview).toContain('max-md:whitespace-normal');
  });

  it('tells phone users that more people can be swiped into view', () => {
    expect(html()).toContain('Swipe for more people');
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { renderToStaticMarkup } from 'react-dom/server';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import Outreach from '@/views/Outreach';
import type { PersonDetailPayload, SummaryPayload } from '../../src/shared/api-contract';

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
    expect(html()).toContain('Next →');
  });
});

describe('Outreach preview-only and queue hierarchy on a phone', () => {
  let previewOnly = true;

  const danaEntry = entry('dana', 'Dana Reed', 'Thanks for reaching out. Happy to chat: what time works for you this week?');
  const danaPayload = {
    ...payload,
    rungs: { ...payload.rungs, groups: [{ rung: 'replied_awaiting', label: 'Replied, your turn', entries: [danaEntry] }] },
  } as unknown as SummaryPayload;

  const personDetail = (unopened: boolean) => ({
    person: { id: 'dana', name: 'Dana Reed' },
    scoreBreakdown: null, notes: null, campaigns: [], thread: null,
    interactions: [
      { id: 'm1', type: 'note', at: '2026-11-29T10:00:00.000Z', outcome: 'ok', text: null, draftText: null },
      ...(unopened ? [{ id: 'm2', type: 'reply_detected', at: '2026-11-29T11:00:00.000Z', outcome: 'ok', text: REPLY, draftText: null }] : []),
    ],
  }) as unknown as PersonDetailPayload;

  beforeEach(() => {
    previewOnly = true;
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input);
      if (url === '/api/person/dana') return new Response(JSON.stringify(personDetail(previewOnly)), { status: 200 });
      if (url === '/api/variants') return new Response(JSON.stringify({ variants: [] }), { status: 200 });
      return new Response('{}', { status: 404 });
    }));
  });

  afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

  it('hides Open person on phones when the thread is preview only', async () => {
    render(<Outreach payload={danaPayload} onOpenPerson={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Dana Reed' });
    await waitFor(() => {
      const button = screen.getByRole('button', { name: 'Open person →' });
      expect(button.getAttribute('class')).toContain('max-md:hidden');
    });
  });

  it('still shows Open person when the thread is not preview only', async () => {
    previewOnly = false;
    render(<Outreach payload={danaPayload} onOpenPerson={vi.fn()} />);
    await screen.findByRole('heading', { name: 'Dana Reed' });
    await waitFor(() => {
      const button = screen.getByRole('button', { name: 'Open person →' });
      expect(button.getAttribute('class')).not.toContain('max-md:hidden');
    });
  });

  it('adds a phone-only Conversation section label between the queue row and the person card', () => {
    const markup = html();
    expect(markup).toContain('max-md:block hidden');
    expect(markup).toMatch(/<p[^>]*class="[^"]*max-md:block hidden[^"]*"[^>]*>Conversation<\/p>/);
  });
});

// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import App from '@/App';
import type { PersonDetailPayload } from '../../src/shared/api-contract';

const entry = { rung: 'replied_awaiting', personId: 'p1', title: 'Dana Reed', subtitle: 'Acme · Staff Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 };
const summary = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 1, accepted: 1, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [{ rung: 'replied_awaiting', label: 'Replied', entries: [entry] }] },
  goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } },
  nextInterview: null,
};
const TEXT = 'Thanks Dana, Thursday works for me.';
const detail = {
  person: { id: 'p1', name: 'Dana Reed' }, scoreBreakdown: null, notes: null, campaigns: [], thread: null,
  interactions: [{ id: 'm1', type: 'message_prepared', at: '2026-10-20T10:00:00.000Z', outcome: 'ok', text: null, draftText: TEXT }],
} as unknown as PersonDetailPayload;

let finishSend: (response: Response) => void;

beforeEach(() => {
  window.location.hash = '#/outreach';
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).split('?')[0] as string;
    const method = init?.method ?? 'GET';
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (url === '/api/runtime') return ok({ ok: true });
    if (url === '/api/summary') return ok(summary);
    if (method === 'GET' && url === '/api/person/p1') return ok(detail);
    if (url === '/api/person/p1/draft-check') return ok({ ok: true, problems: [], charCount: TEXT.length, limit: 1900 });
    if (url === '/api/person/p1/review') {
      return ok({ approvalId: 'apr_1', text: TEXT, textHash: 'h', recipient: { personId: 'p1', name: 'Dana Reed', profileUrl: 'https://www.linkedin.com/in/dana', mediaKey: null }, checks: [] });
    }
    if (url === '/api/approval/apr_1/send') return new Promise<Response>((resolve) => { finishSend = resolve; });
    if (url === '/api/notifications') return ok({ notifications: [] });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

describe('navigation during a send', () => {
  it('stays on Outreach and keeps the progress toast until the send finishes', async () => {
    const user = userEvent.setup();
    render(<App />);
    const reviewButton = await screen.findByRole('button', { name: 'Review and send' });
    await waitFor(() => expect((reviewButton as HTMLButtonElement).disabled).toBe(false));
    await user.click(reviewButton);
    await user.click(await screen.findByRole('button', { name: 'Yes, send to Dana Reed' }));
    await screen.findByText('Sending to Dana Reed…');

    const nav = screen.getByRole('navigation', { name: 'Sections' });
    const insights = Array.from(nav.querySelectorAll('button')).find((button) => button.textContent?.includes('Insights')) as HTMLButtonElement;
    await waitFor(() => expect(insights.getAttribute('aria-disabled')).toBe('true'));
    await user.click(insights);
    expect(window.location.hash).toBe('#/outreach');
    expect(screen.getByText('Sending to Dana Reed…')).toBeTruthy();
    expect(screen.getByRole('button', { name: 'Check inbox' }).hasAttribute('disabled')).toBe(true);

    finishSend(new Response(JSON.stringify({ status: 'sent', interactionAt: '2026-10-20T10:05:00.000Z' }), { status: 200 }));
    await screen.findByText('Sent to Dana Reed');
    await waitFor(() => expect(insights.getAttribute('aria-disabled')).toBeNull());
    await user.click(insights);
    await waitFor(() => expect(window.location.hash).toBe('#/insights'));
  });
});

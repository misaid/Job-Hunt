// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Outreach from '@/views/Outreach';
import type { PersonDetailPayload, SummaryPayload } from '../../src/shared/api-contract';

const entry = { rung: 'replied_awaiting', personId: 'p1', title: 'Dana Reed', subtitle: 'Acme · Staff Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 };
const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 1, accepted: 1, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [{ rung: 'replied_awaiting', label: 'Replied', entries: [entry] }] },
} as unknown as SummaryPayload;

const SENT_TEXT = 'Thanks Dana, Thursday works for me.';
const row = (over: Record<string, unknown>) => ({ id: 'i', type: 'note', at: '2026-10-20T10:00:00.000Z', outcome: 'ok', text: null, draftText: null, ...over });
const detail = (sent: boolean) => ({
  person: { id: 'p1', name: 'Dana Reed' },
  scoreBreakdown: null, notes: null, campaigns: [], thread: null,
  interactions: sent
    ? [row({ id: 'm1', type: 'message_prepared', draftText: SENT_TEXT, at: '2026-10-20T10:00:00.000Z' }), row({ id: 'm2', type: 'message_sent', text: SENT_TEXT, at: '2026-10-20T10:05:00.000Z' })]
    : [row({ id: 'm1', type: 'message_prepared', draftText: SENT_TEXT, at: '2026-10-20T10:00:00.000Z' })],
}) as unknown as PersonDetailPayload;

let sentYet = false;
let personGets: number;
let calls: string[];

beforeEach(() => {
  sentYet = false;
  personGets = 0;
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (method === 'GET' && url.startsWith('/api/person/p1')) { personGets += 1; return ok(detail(sentYet)); }
    if (url.startsWith('/api/person/p1/draft-check')) return ok({ ok: true, problems: [], charCount: SENT_TEXT.length, limit: 1900 });
    if (url.startsWith('/api/person/p1/review')) {
      return ok({ approvalId: 'apr_1', text: SENT_TEXT, textHash: 'h', recipient: { personId: 'p1', name: 'Dana Reed', profileUrl: 'https://www.linkedin.com/in/dana', mediaKey: null }, checks: [], expiresAt: '2026-10-20T11:00:00.000Z' });
    }
    if (url.startsWith('/api/approval/apr_1/send')) { sentYet = true; return ok({ status: 'sent', interactionAt: '2026-10-20T10:05:00.000Z' }); }
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Outreach after a send', () => {
  it('moves on at once: the sent person leaves the list, the next one opens, the owner refreshes, and a toast confirms', async () => {
    const onSent = vi.fn();
    const user = userEvent.setup();
    const second = { ...entry, personId: 'p2', title: 'Bo Low' };
    const two = { ...payload, rungs: { pendingApprovals: 0, groups: [{ rung: 'replied_awaiting', label: 'Replied', entries: [entry, second] }] } } as unknown as SummaryPayload;
    render(<Outreach payload={two} onSent={onSent} />);

    const reviewButton = await screen.findByRole('button', { name: 'Review and send' });
    // The courtesy check runs after a debounce; the button stays off until it passes.
    await waitFor(() => expect((reviewButton as HTMLButtonElement).disabled).toBe(false));
    await user.click(reviewButton);
    await user.click(await screen.findByRole('button', { name: 'Yes, send to Dana Reed' }));

    await waitFor(() => expect(onSent).toHaveBeenCalledTimes(1));
    expect(await screen.findByText('Sent to Dana Reed')).toBeTruthy();
    expect(calls.some((call) => call.startsWith('POST /api/approval/apr_1/send'))).toBe(true);
    // Bo Low is open now; Dana Reed is gone from the list without waiting for a refetch.
    expect((await screen.findByRole('heading', { name: 'Bo Low' })).tagName).toBe('H2');
    expect(screen.queryByRole('heading', { name: 'Dana Reed' })).toBeNull();
    expect(screen.getByText('2').closest('span')?.textContent).toMatch(/2\s*messages sent/);
  });

  it('shows the inbox-zero state when the last person was sent to', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} onSent={vi.fn()} />);
    const reviewButton = await screen.findByRole('button', { name: 'Review and send' });
    await waitFor(() => expect((reviewButton as HTMLButtonElement).disabled).toBe(false));
    await user.click(reviewButton);
    await user.click(await screen.findByRole('button', { name: 'Yes, send to Dana Reed' }));
    expect(await screen.findByText('Inbox zero')).toBeTruthy();
  });
});

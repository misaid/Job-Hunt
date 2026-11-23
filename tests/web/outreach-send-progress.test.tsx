// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Outreach from '@/views/Outreach';
import type { PersonDetailPayload, SummaryPayload } from '../../src/shared/api-contract';

const entry = { rung: 'replied_awaiting', personId: 'p1', title: 'Dana Reed', subtitle: 'Acme · Staff Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 };
const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 1, accepted: 1, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [{ rung: 'replied_awaiting', label: 'Replied', entries: [entry] }] },
} as unknown as SummaryPayload;

const TEXT = 'Thanks Dana, Thursday works for me.';
const detail = {
  person: { id: 'p1', name: 'Dana Reed' }, scoreBreakdown: null, notes: null, campaigns: [], thread: null,
  interactions: [{ id: 'm1', type: 'message_prepared', at: '2026-10-20T10:00:00.000Z', outcome: 'ok', text: null, draftText: TEXT }],
} as unknown as PersonDetailPayload;

/** The send answers only when the test lets it, so the in-flight state can be looked at. */
let finishSend: (response: Response) => void;

beforeEach(() => {
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (method === 'GET' && url.startsWith('/api/person/p1')) return ok(detail);
    if (method === 'GET' && url.startsWith('/api/person/p2')) return ok({ ...detail, person: { id: 'p2', name: 'Bo Low' }, interactions: [] });
    if (url.startsWith('/api/person/p1/draft-check')) return ok({ ok: true, problems: [], charCount: TEXT.length, limit: 1900 });
    if (url.startsWith('/api/person/p1/review')) {
      return ok({ approvalId: 'apr_1', text: TEXT, textHash: 'h', recipient: { personId: 'p1', name: 'Dana Reed', profileUrl: 'https://www.linkedin.com/in/dana', mediaKey: null }, checks: [] });
    }
    if (url.startsWith('/api/approval/apr_1/send')) return new Promise<Response>((resolve) => { finishSend = resolve; });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

async function confirmSend(user: ReturnType<typeof userEvent.setup>): Promise<void> {
  const reviewButton = await screen.findByRole('button', { name: 'Review and send' });
  await waitFor(() => expect((reviewButton as HTMLButtonElement).disabled).toBe(false));
  await user.click(reviewButton);
  await user.click(await screen.findByRole('button', { name: 'Yes, send to Dana Reed' }));
}

describe('Outreach while a send is in flight', () => {
  it('closes the review and shows a Sending toast, then confirms with Sent to', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} onSent={vi.fn()} />);
    await confirmSend(user);

    expect(await screen.findByText('Sending to Dana Reed…')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    finishSend(new Response(JSON.stringify({ status: 'sent', interactionAt: '2026-10-20T10:05:00.000Z' }), { status: 200 }));
    expect(await screen.findByText('Sent to Dana Reed')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Sending to Dana Reed…')).toBeNull());
  });

  it('brings the review back with the reason when the send fails, and drops the Sending toast', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} onSent={vi.fn()} />);
    await confirmSend(user);
    await screen.findByText('Sending to Dana Reed…');

    finishSend(new Response(JSON.stringify({ error: 'could not confirm a conversation with Dana Reed', code: 'WRONG_RECIPIENT', remedy: 'Nothing was sent. Call close_overlay, then retry.' }), { status: 409 }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The message window for Dana Reed never opened in the LinkedIn browser.');
    expect(screen.getByRole('dialog')).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Sending to Dana Reed…')).toBeNull());
    expect(screen.queryByText('Sent to Dana Reed')).toBeNull();
  });

  it('keeps Review and send off while the send is in flight', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} onSent={vi.fn()} />);
    await confirmSend(user);
    await screen.findByText('Sending to Dana Reed…');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    expect((screen.getByRole('button', { name: 'Review and send' }) as HTMLButtonElement).disabled).toBe(true);
    finishSend(new Response(JSON.stringify({ status: 'sent', interactionAt: '2026-10-20T10:05:00.000Z' }), { status: 200 }));
    await screen.findByText('Sent to Dana Reed');
  });

  it('reopens the review locked when LinkedIn does not confirm the send', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} onSent={vi.fn()} />);
    await confirmSend(user);
    await screen.findByText('Sending to Dana Reed…');

    finishSend(new Response(JSON.stringify({ error: 'LinkedIn did not confirm the send', code: 'AMBIGUOUS_WRITE' }), { status: 409 }));
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByText(/Do not retry/)).toBeTruthy();
    expect((within(dialog).getByRole('button', { name: 'Yes, send to Dana Reed' }) as HTMLButtonElement).disabled).toBe(true);
    await waitFor(() => expect(screen.queryByText('Sending to Dana Reed…')).toBeNull());
  });

  it('keeps the locked review and its person when a poll reshuffles the queue', async () => {
    const two = {
      ...payload,
      rungs: { pendingApprovals: 0, groups: [{ rung: 'replied_awaiting', label: 'Replied', entries: [entry, { ...entry, personId: 'p2', title: 'Bo Low' }] }] },
    } as unknown as SummaryPayload;
    // The poll after an unconfirmed send: Dana has left the list, Bo is first.
    const polled = {
      ...two,
      generatedAt: '2026-10-20T12:00:03.000Z',
      rungs: { pendingApprovals: 0, groups: [{ rung: 'replied_awaiting', label: 'Replied', entries: [{ ...entry, personId: 'p2', title: 'Bo Low' }] }] },
    } as unknown as SummaryPayload;
    const user = userEvent.setup();
    const { rerender } = render(<Outreach payload={two} onSent={vi.fn()} />);
    await confirmSend(user);
    await screen.findByText('Sending to Dana Reed…');
    finishSend(new Response(JSON.stringify({ error: 'LinkedIn did not confirm the send', code: 'AMBIGUOUS_WRITE' }), { status: 409 }));
    await screen.findByRole('dialog');

    rerender(<Outreach payload={polled} onSent={vi.fn()} />);
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 20)); });

    const dialog = screen.getByRole('dialog');
    expect(within(dialog).getByText(/Do not retry/)).toBeTruthy();
    expect(screen.getByRole('heading', { level: 2, name: 'Dana Reed' })).toBeTruthy();

    // Closing the locked review lets the pane move on to whoever is first now.
    await user.click(within(dialog).getByRole('button', { name: 'Close' }));
    expect(await screen.findByRole('heading', { level: 2, name: 'Bo Low' })).toBeTruthy();
  });
});

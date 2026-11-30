// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DraftReview from '@/components/DraftReview';
import type { DraftView } from '@/lib/chat';

const draft: DraftView = {
  key: 'e1', approvalId: 'apr_1', personId: 'p1', name: 'Dana Reed',
  text: 'Hi Dana, following up on the role.', followUp: true,
};

let finishSend: (response: Response) => void;
let reviewReadonly: boolean;

beforeEach(() => {
  reviewReadonly = false;
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (method === 'POST' && url === '/api/person/p1/review') {
      if (reviewReadonly) return new Response(JSON.stringify({ error: 'Read-only', code: 'DASHBOARD_READONLY' }), { status: 403 });
      return ok({ approvalId: 'apr_1', text: draft.text, textHash: 'h', recipient: { personId: 'p1', name: 'Dana Reed', profileUrl: 'https://www.linkedin.com/in/dana', mediaKey: null }, checks: ['Checked'] });
    }
    if (method === 'POST' && url === '/api/approval/apr_1/send') return new Promise<Response>((resolve) => { finishSend = resolve; });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('sending a chat draft from the buddy', () => {
  it('closes the review on confirm and lets the sending toast take over, like Outreach', async () => {
    const user = userEvent.setup();
    const onSent = vi.fn();
    const onClose = vi.fn();
    render(<DraftReview draft={draft} onSent={onSent} onClose={onClose} />);

    const confirm = await screen.findByRole('button', { name: 'Yes, send to Dana Reed' });
    await user.click(confirm);
    expect(await screen.findByText('Sending to Dana Reed…')).toBeTruthy();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await waitFor(() => expect(document.body.style.overflow).toBe(''));

    finishSend(new Response(JSON.stringify({ status: 'sent', interactionAt: '2026-11-28T10:05:00.000Z' }), { status: 200 }));
    expect(await screen.findByText('Sent to Dana Reed')).toBeTruthy();
    expect(onSent).toHaveBeenCalledTimes(1);
  });

  it('keeps the read-only reason on screen instead of silently closing', async () => {
    const user = userEvent.setup();
    reviewReadonly = true;
    const onClose = vi.fn();
    render(<DraftReview draft={draft} onSent={vi.fn()} onClose={onClose} />);

    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toMatch(/view-only/i);
    expect(onClose).not.toHaveBeenCalled();
    await user.click(within(alert).getByRole('button', { name: 'Close' }));
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it('keeps the review open with the reason when the send fails', async () => {
    const user = userEvent.setup();
    render(<DraftReview draft={draft} onSent={vi.fn()} onClose={vi.fn()} />);
    await user.click(await screen.findByRole('button', { name: 'Yes, send to Dana Reed' }));
    await screen.findByText('Sending to Dana Reed…');
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());

    finishSend(new Response(JSON.stringify({ error: 'could not confirm a conversation with Dana Reed', code: 'WRONG_RECIPIENT', remedy: 'Nothing was sent.' }), { status: 409 }));
    const alert = await screen.findByRole('alert');
    expect(alert.textContent).toContain('The message window for Dana Reed never opened');
    const dialog = await screen.findByRole('dialog');
    expect(within(dialog).getByRole('button', { name: 'Yes, send to Dana Reed' })).toBeTruthy();
    await waitFor(() => expect(screen.queryByText('Sending to Dana Reed…')).toBeNull());
  });
});

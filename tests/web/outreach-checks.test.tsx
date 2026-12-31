// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Outreach from '@/views/Outreach';
import { READONLY_TEXT } from '@/lib/compose';
import type { SummaryPayload } from '../../src/shared/api-contract';

const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 3, accepted: 2, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [] },
} as unknown as SummaryPayload;

type Reply = () => Response | Promise<Response>;
let replies: Record<string, Reply>;
let posts: string[];

const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  posts = [];
  replies = {};
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if ((init?.method ?? 'GET') === 'POST') {
      posts.push(url);
      const reply = replies[url];
      if (reply !== undefined) return reply();
    }
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Outreach check buttons', () => {
  it('Check inbox posts /api/check-inbox, toasts the summary and refetches the queue', async () => {
    replies['/api/check-inbox'] = () => json(200, { checked: 4, newReplies: [{ personId: 'p1', name: 'Dana Reed' }], ambiguous: 0 });
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    render(<Outreach payload={payload} onRefresh={onRefresh} />);
    await user.click(screen.getByRole('button', { name: 'Check inbox' }));
    expect(await screen.findByText('1 new reply')).toBeTruthy();
    expect(posts).toEqual(['/api/check-inbox']);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('a check reloads the open conversation too, not only the queue', async () => {
    replies['/api/check-inbox'] = () => json(200, { checked: 1, newReplies: [], ambiguous: 0 });
    const open = { ...payload, rungs: { pendingApprovals: 0, groups: [{ rung: 'replied_awaiting', label: 'Replied, your turn', entries: [{ rung: 'replied_awaiting', personId: 'p1', title: 'Dana Reed', subtitle: 'Acme', since: '2026-10-19T00:00:00.000Z' }] }] } } as unknown as SummaryPayload;
    const loads = () => vi.mocked(fetch).mock.calls.filter(([url]) => String(url) === '/api/person/p1').length;
    const user = userEvent.setup();
    render(<Outreach payload={open} onRefresh={() => {}} />);
    await waitFor(() => expect(loads()).toBe(1));
    await user.click(screen.getByRole('button', { name: 'Check inbox' }));
    await waitFor(() => expect(loads()).toBe(2));
  });

  it('Check accepted posts /api/check-accepted', async () => {
    replies['/api/check-accepted'] = () => json(200, { newlyConnected: 2, stillPending: 5, notChecked: 0 });
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    render(<Outreach payload={payload} onRefresh={onRefresh} />);
    await user.click(screen.getByRole('button', { name: 'Check accepted' }));
    expect(await screen.findByText('2 accepted, 5 still pending')).toBeTruthy();
    expect(posts).toEqual(['/api/check-accepted']);
    expect(onRefresh).toHaveBeenCalledTimes(1);
  });

  it('a failed check toasts the server message and remedy as an error', async () => {
    replies['/api/check-inbox'] = () => json(503, { error: 'Browser is busy', code: 'BROWSER_BUSY', remedy: 'Try again in a minute' });
    const onRefresh = vi.fn();
    const user = userEvent.setup();
    render(<Outreach payload={payload} onRefresh={onRefresh} />);
    await user.click(screen.getByRole('button', { name: 'Check inbox' }));
    const text = await screen.findByText('Browser is busy. Try again in a minute');
    expect((text.closest('[data-sonner-toast]') as HTMLElement).dataset.type).toBe('error');
    expect(onRefresh).not.toHaveBeenCalled();
    // The buttons come back so the owner can try again.
    expect((screen.getByRole('button', { name: 'Check inbox' }) as HTMLButtonElement).disabled).toBe(false);
  });

  it('readonly answer disables the buttons and shows READONLY_TEXT', async () => {
    replies['/api/check-accepted'] = () => json(503, { error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' });
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(screen.getByRole('button', { name: 'Check accepted' }));
    expect(await screen.findByText(READONLY_TEXT)).toBeTruthy();
    expect((screen.getByRole('button', { name: 'Check accepted' }) as HTMLButtonElement).disabled).toBe(true);
    expect((screen.getByRole('button', { name: 'Check inbox' }) as HTMLButtonElement).disabled).toBe(true);
  });

  it('a running check is a disabled "Checking…" button with aria-busy, and the other check waits', async () => {
    let finish: (res: Response) => void = () => {};
    replies['/api/check-inbox'] = () => new Promise<Response>((resolve) => { finish = resolve; });
    const user = userEvent.setup();
    render(<Outreach payload={payload} onRefresh={vi.fn()} />);
    await user.click(screen.getByRole('button', { name: 'Check inbox' }));
    const running = await screen.findByRole('button', { name: 'Checking…' }) as HTMLButtonElement;
    expect(running.disabled).toBe(true);
    expect(running.getAttribute('aria-busy')).toBe('true');
    expect((screen.getByRole('button', { name: 'Check accepted' }) as HTMLButtonElement).disabled).toBe(true);
    finish(json(200, { checked: 0, newReplies: [], ambiguous: 0 }));
    await waitFor(() => expect((screen.getByRole('button', { name: 'Check inbox' }) as HTMLButtonElement).disabled).toBe(false));
    expect(screen.getByRole('button', { name: 'Check inbox' }).getAttribute('aria-busy')).toBeNull();
  });
});

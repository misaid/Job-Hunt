// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Outreach from '@/views/Outreach';
import type { SummaryPayload } from '../../src/shared/api-contract';

const entry = (personId: string, title: string) => ({ rung: 'replied_awaiting', personId, title, subtitle: 'Acme · Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 });
const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 3, accepted: 1, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [{ rung: 'replied_awaiting', label: 'Replied', entries: [entry('p1', 'Dana Reed'), entry('p2', 'Bo Low'), entry('p3', 'Cy Park')] }] },
} as unknown as SummaryPayload;

let calls: string[];
beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const id = /\/api\/person\/(p\d)/.exec(url)?.[1] ?? 'p1';
    if (method === 'GET' && url.startsWith('/api/person/')) return ok({ person: { id, name: id }, scoreBreakdown: null, notes: null, campaigns: [], thread: null, interactions: [] });
    if (url.endsWith('/read-and-draft')) return ok({ messages: [], sentiment: 'positive', draft: 'Thanks, Thursday works.', check: { ok: true, problems: [], charCount: 23, limit: 300 } });
    if (url.endsWith('/draft-check')) return ok({ ok: true, problems: [], charCount: 23, limit: 300 });
    if (url.endsWith('/review')) return ok({ approvalId: 'apr', text: 'Thanks, Thursday works.', textHash: 'h', recipient: { personId: id, name: id, profileUrl: 'https://www.linkedin.com/in/x', mediaKey: null }, checks: [], expiresAt: '2026-10-20T13:00:00.000Z' });
    if (url.endsWith('/today/clear')) return ok({ ok: true });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const heading = () => screen.findByRole('heading', { level: 2 });

describe('Outreach triage mode', () => {
  it('ignores the keys until triage is on', async () => {
    render(<Outreach payload={payload} />);
    expect((await heading()).textContent).toBe('Dana Reed');
    fireEvent.keyDown(window, { key: 'j' });
    expect((await heading()).textContent).toBe('Dana Reed');
    expect(screen.queryByRole('progressbar')).toBeNull();
  });

  it('shows a single-person view with progress, and J and K move through the list', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(await screen.findByRole('button', { name: 'Triage mode' }));
    expect(screen.getByText('3 need you, 0 done')).toBeTruthy();
    expect(screen.getByRole('progressbar').getAttribute('aria-valuenow')).toBe('0');
    expect(screen.queryByRole('complementary', { name: /./ })).toBeNull();
    fireEvent.keyDown(window, { key: 'j' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Bo Low'));
    fireEvent.keyDown(window, { key: 'K' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Dana Reed'));
  });

  it('D reads and drafts, and R only opens the review dialog without sending', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(await screen.findByRole('button', { name: 'Triage mode' }));
    await screen.findByRole('button', { name: 'Read thread and draft' });
    fireEvent.keyDown(window, { key: 'd' });
    const reviewButton = await screen.findByRole('button', { name: 'Review and send' });
    await waitFor(() => expect((reviewButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.keyDown(window, { key: 'r' });
    expect(await screen.findByRole('dialog', { name: 'Review before sending' })).toBeTruthy();
    expect(calls.some((call) => call.includes('/send'))).toBe(false);
    // With the dialog open the other keys do nothing.
    fireEvent.keyDown(window, { key: 'j' });
    expect(screen.getByRole('dialog')).toBeTruthy();
  });

  it('S skips and opens the next person, and the progress counts it as done', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(await screen.findByRole('button', { name: 'Triage mode' }));
    await heading();
    fireEvent.keyDown(window, { key: 's' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Bo Low'));
    expect(screen.getByText('2 need you, 1 done')).toBeTruthy();
    expect(calls).toContain('POST /api/today/clear');
  });

  it('does not take letters typed into the draft', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(await screen.findByRole('button', { name: 'Triage mode' }));
    await screen.findByRole('button', { name: 'Read thread and draft' });
    fireEvent.keyDown(window, { key: 'd' });
    const box = await screen.findByRole('textbox');
    fireEvent.keyDown(box, { key: 's' });
    fireEvent.keyDown(box, { key: 'j' });
    expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Dana Reed');
    expect(calls).not.toContain('POST /api/today/clear');
  });
});

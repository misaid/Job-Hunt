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
let snoozeBodies: unknown[];
beforeEach(() => {
  calls = [];
  snoozeBodies = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    calls.push(`${method} ${url}`);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    const id = /\/api\/person\/(p\d)/.exec(url)?.[1] ?? 'p1';
    if (method === 'GET' && url.startsWith('/api/person/')) return ok({ person: { id, name: id }, scoreBreakdown: null, notes: null, campaigns: [], thread: null, interactions: [] });
    if (url.endsWith('/read-and-draft')) return ok({ messages: [], sentiment: 'positive', draft: 'Thanks, Thursday works.', check: { ok: true, problems: [], charCount: 23, limit: 300 } });
    if (url.endsWith('/draft-check')) return ok({ ok: true, problems: [], charCount: 23, limit: 300 });
    if (url.endsWith('/review')) return ok({ approvalId: 'apr', text: 'Thanks, Thursday works.', textHash: 'h', recipient: { personId: id, name: id, profileUrl: 'https://www.linkedin.com/in/x', mediaKey: null }, checks: [] });
    if (url.endsWith('/today/clear')) return ok({ ok: true });
    if (url.endsWith('/today/snooze')) { snoozeBodies.push(JSON.parse(String(init?.body))); return ok({ personId: 'p1', until: '2026-10-21T12:00:00.000Z' }); }
    if (url.endsWith('/today/unsnooze')) return ok({ personId: 'p1' });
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
    expect(screen.getByText('3 to go')).toBeTruthy();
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

  it('backing out of a review opened with R fades the dialog out and leaves focus on "Review and send"', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    // Focus sits on the triage toggle when R is pressed, so that is what "opened" the dialog.
    await user.click(await screen.findByRole('button', { name: 'Triage mode' }));
    await screen.findByRole('button', { name: 'Read thread and draft' });
    fireEvent.keyDown(window, { key: 'd' });
    const reviewButton = await screen.findByRole('button', { name: 'Review and send' });
    await waitFor(() => expect((reviewButton as HTMLButtonElement).disabled).toBe(false));
    fireEvent.keyDown(window, { key: 'r' });
    await screen.findByRole('dialog', { name: 'Review before sending' });
    // The dialog node can be present before its modal-focus effect applies the scroll lock under parallel load.
    await waitFor(() => expect(document.body.style.overflow).toBe('hidden'));
    fireEvent.click(screen.getByRole('button', { name: 'Back to editing' }));
    // The exit animation keeps the node for a moment; once it is gone the page scrolls again.
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    // The unlock and the focus restore run in the dialog's effect cleanup, just after the node goes.
    await waitFor(() => expect(document.body.style.overflow).toBe(''));
    // The late focus restore must not pull focus back to the triage toggle.
    expect(document.activeElement).toBe(screen.getByRole('button', { name: 'Review and send' }));
    expect(calls.some((call) => call.includes('/send'))).toBe(false);
  });

  it('S snoozes until tomorrow and opens the next person, counted apart from sends', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(await screen.findByRole('button', { name: 'Triage mode' }));
    await heading();
    fireEvent.keyDown(window, { key: 's' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Bo Low'));
    expect(screen.getByText('2 to go')).toBeTruthy();
    expect(screen.getByText('0 sent, 1 snoozed')).toBeTruthy();
    expect(calls).toContain('POST /api/today/snooze');
    expect(snoozeBodies).toEqual([{ personId: 'p1', days: 1 }]);
    expect(calls).not.toContain('POST /api/today/clear');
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
    expect(calls).not.toContain('POST /api/today/snooze');
  });

  it('keeps a typed draft when you step away and back', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} />);
    await user.click(await screen.findByRole('button', { name: 'Triage mode' }));
    await screen.findByRole('button', { name: 'Read thread and draft' });
    fireEvent.keyDown(window, { key: 'd' });
    const box = await screen.findByRole('textbox');
    await user.clear(box);
    await user.type(box, 'Hi Dana, typed by hand');
    fireEvent.keyDown(window, { key: 'j' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Bo Low'));
    fireEvent.keyDown(window, { key: 'k' });
    await waitFor(() => expect(screen.getByRole('heading', { level: 2 }).textContent).toBe('Dana Reed'));
    expect((await screen.findByRole('textbox') as HTMLTextAreaElement).value).toBe('Hi Dana, typed by hand');
  });

  it('All mode offers Read thread and draft for a person who is not waiting on a reply', async () => {
    const allPayload = {
      ...payload,
      rungs: {
        pendingApprovals: 0,
        groups: [{ rung: 'accepted_not_messaged', label: 'Accepted', entries: [{ ...entry('p9', 'Nia Park'), rung: 'accepted_not_messaged' }] }],
      },
    } as unknown as SummaryPayload;
    render(<Outreach payload={allPayload} />);
    await userEvent.setup().click(await screen.findByRole('button', { name: 'All' }));
    expect(await screen.findByRole('button', { name: 'Read thread and draft' })).toBeTruthy();
  });
});

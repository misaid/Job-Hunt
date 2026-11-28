// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Outreach from '@/views/Outreach';
import type { SummaryPayload } from '../../src/shared/api-contract';

const entry = (rung: string, personId: string, title: string) => ({ rung, personId, campaignId: 'c1', title, subtitle: 'Acme · Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 });
const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 3, accepted: 2, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [
    { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'r1', 'Rae Fox')] },
    { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'a1', 'Dana Reed'), entry('accepted_not_messaged', 'a2', 'Bo Low')] },
    { rung: 'drafted_unsent', label: 'Drafts', entries: [entry('drafted_unsent', 'd1', 'Eli Park')] },
  ] },
} as unknown as SummaryPayload;

let clearBodies: unknown[];
beforeEach(() => {
  clearBodies = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if ((init?.method ?? 'GET') === 'GET' && url.startsWith('/api/person/')) return ok({ person: { id: 'x', name: 'x' }, scoreBreakdown: null, notes: null, campaigns: [], thread: null, interactions: [] });
    if (url.endsWith('/today/clear')) { clearBodies.push(JSON.parse(String(init?.body))); return ok({ cleared: 1, skipped: 0 }); }
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

describe('Outreach Skip', () => {
  it('is offered for an accepted connection and marks them not reached out', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />);
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(clearBodies).toEqual([{ rung: 'accepted_not_messaged', personId: 'a1', campaignId: 'c1' }]));
    expect(await screen.findByRole('heading', { level: 2, name: 'Bo Low' })).toBeTruthy();
  });

  it('skipping from Already connected still posts the accepted_not_messaged rung', async () => {
    const user = userEvent.setup();
    // The fixture has no acceptedAt, so both accepted people sit under Already connected.
    render(<Outreach payload={payload} initialPersonId="a2" />);
    expect(screen.getByText('Already connected')).toBeTruthy();
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(clearBodies).toEqual([{ rung: 'accepted_not_messaged', personId: 'a2', campaignId: 'c1' }]));
  });

  it('is offered for someone who replied and marks the reply handled', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="r1" />);
    await screen.findByRole('heading', { level: 2, name: 'Rae Fox' });
    await user.click(screen.getByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(clearBodies).toEqual([{ rung: 'replied_awaiting', personId: 'r1', campaignId: 'c1' }]));
    expect(await screen.findByRole('heading', { level: 2, name: 'Dana Reed' })).toBeTruthy();
    expect(screen.getByText('Skipped Rae Fox')).toBeTruthy();
  });

  it('is offered on a draft row and dismisses just the draft for someone not accepted', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="d1" />);
    await user.click(await screen.findByRole('button', { name: 'Skip' }));
    await waitFor(() => expect(clearBodies).toEqual([{ rung: 'drafted_unsent', personId: 'd1', campaignId: 'c1' }]));
  });
});

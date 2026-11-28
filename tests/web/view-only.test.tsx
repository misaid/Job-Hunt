// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { ReactNode } from 'react';
import Outreach, { type DraftMemory } from '@/views/Outreach';
import PersonDetail from '@/views/PersonDetail';
import { READONLY_TEXT } from '@/lib/compose';
import { ActionsAvailableContext } from '@/lib/actions-available';
import { usePersonActions } from '@/lib/person-actions';
import type { PersonDetailPayload, SummaryPayload, VariantPayload } from '../../src/shared/api-contract';

const entry = (rung: string, personId: string, title: string) => ({ rung, personId, campaignId: 'c1', title, subtitle: 'Acme · Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 });
const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 3, accepted: 2, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [
    { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'r1', 'Rae Fox')] },
    { rung: 'accepted_not_messaged', label: 'Accepted', entries: [entry('accepted_not_messaged', 'a1', 'Dana Reed')] },
  ] },
} as unknown as SummaryPayload;
const variants: VariantPayload[] = [
  { id: 'var_m1', code: 'M1', name: 'Direct ask', stage: 'first_message', template: 'Hi [Name], I saw the role at [Company].', stats: null },
  { id: 'var_m2', code: 'M2', name: 'Mutual friend', stage: 'first_message', template: 'Hi [Name], [Mutual Friend] suggested I write.', stats: null },
];
const personPayload: PersonDetailPayload = {
  person: {
    id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed',
    profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'connected',
    location: null, score: 61, status: 'connected', campaignId: null, campaignRole: null, campaignCompany: null, mediaKey: null,
    discoveredAt: '2026-09-01T00:00:00.000Z',
  },
  scoreBreakdown: null, notes: 'A note.', campaigns: [], thread: null, interactions: [],
};

/** Every POST the page sent, by path. The action routes are the ones that need the running service. */
let posts: string[];
const ACTION = /\/(check-inbox|check-accepted|check-replies|read-and-draft|variant-draft|personalize|review|send|draft-check)$/;
const actionPosts = (): string[] => posts.filter((url) => ACTION.test(url));

beforeEach(() => {
  posts = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
    if (method === 'POST') { posts.push(url); return ok({ until: new Date(Date.now() + 86_400_000).toISOString() }); }
    if (url === '/api/variants') return ok({ variants });
    if (url.startsWith('/api/person/')) return ok({ person: { id: 'x', name: 'x' }, scoreBreakdown: null, notes: null, campaigns: [], thread: null, interactions: [] });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const viewOnly = ({ children }: { children: ReactNode }) => <ActionsAvailableContext.Provider value={false}>{children}</ActionsAvailableContext.Provider>;
const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('a view-only dashboard (actions unavailable) disables the action buttons up front', () => {
  it('Check inbox and Check accepted are disabled with the reason, and a click sends nothing', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="r1" />, { wrapper: viewOnly });
    for (const name of ['Check inbox', 'Check accepted']) {
      expect(button(name).disabled).toBe(true);
      expect(button(name).title).toBe(READONLY_TEXT);
      await user.click(button(name));
    }
    expect(actionPosts()).toEqual([]);
  });

  it('Read thread and draft is disabled with the reason, and a click sends nothing', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="r1" />, { wrapper: viewOnly });
    const read = (await screen.findByRole('button', { name: 'Read thread and draft' })) as HTMLButtonElement;
    expect(read.disabled).toBe(true);
    expect(read.title).toBe(READONLY_TEXT);
    await user.click(read);
    expect(actionPosts()).toEqual([]);
  });

  it('the picker cards are off with the reason, and a click or arrow key sends nothing', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="a1" />, { wrapper: viewOnly });
    const card = await screen.findByRole('radio', { name: /M1/ });
    expect(card.getAttribute('aria-disabled')).toBe('true');
    expect(card.getAttribute('title')).toBe(READONLY_TEXT);
    await user.click(card);
    await user.keyboard('{ArrowDown}');
    expect(card.getAttribute('aria-checked')).toBe('false');
    expect(actionPosts()).toEqual([]);
  });

  it('Personalize and Review and send are disabled with the reason, and a click sends nothing', async () => {
    const user = userEvent.setup();
    const memory: DraftMemory = new Map([['a1', { text: 'Hi Dana, I saw the role at Acme.', read: null, variantId: 'var_m1' }]]);
    render(<Outreach payload={payload} initialPersonId="a1" memory={memory} />, { wrapper: viewOnly });
    const personalize = (await screen.findByRole('button', { name: /Personalize/ })) as HTMLButtonElement;
    expect(personalize.disabled).toBe(true);
    expect(personalize.title).toBe(READONLY_TEXT);
    const review = button('Review and send');
    expect(review.disabled).toBe(true);
    expect(review.title).toBe(READONLY_TEXT);
    await user.click(personalize);
    await user.click(review);
    // Give the courtesy check's debounce time to fire too: nothing goes to an action route.
    await act(async () => { await new Promise((resolve) => setTimeout(resolve, 400)); });
    expect(actionPosts()).toEqual([]);
  });

  it('Snooze still works on the Outreach pane', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="r1" />, { wrapper: viewOnly });
    await screen.findByRole('heading', { level: 2, name: 'Rae Fox' });
    const tomorrow = screen.getByRole('group', { name: 'Snooze' }).querySelector('button') as HTMLButtonElement;
    expect(tomorrow.disabled).toBe(false);
    await user.click(tomorrow);
    await waitFor(() => expect(posts).toContain('/api/today/snooze'));
  });

  it('with no provider the buttons are enabled as before', async () => {
    render(<Outreach payload={payload} initialPersonId="r1" />);
    expect(button('Check inbox').disabled).toBe(false);
    expect(button('Check inbox').title).toBe('');
    expect(((await screen.findByRole('button', { name: 'Read thread and draft' })) as HTMLButtonElement).disabled).toBe(false);
  });
});

function PersonPage() {
  const actions = usePersonActions('per_1', { reload: () => {}, toast: () => {} });
  return <PersonDetail payload={personPayload} onBack={() => {}} onOpenCampaign={() => {}} actions={actions} />;
}

describe('the person page on a view-only dashboard', () => {
  it('Check replies is disabled with the reason and sends nothing; Snooze and Edit note stay enabled', async () => {
    const user = userEvent.setup();
    render(<PersonPage />, { wrapper: viewOnly });
    const check = button('Check replies');
    expect(check.disabled).toBe(true);
    expect(check.title).toBe(READONLY_TEXT);
    await user.click(check);
    const sync = button('Sync with LinkedIn');
    expect(sync.disabled).toBe(true);
    expect(sync.title).toBe(READONLY_TEXT);
    await user.click(sync);
    expect(actionPosts()).toEqual([]);
    expect(button('Edit note').disabled).toBe(false);
    expect(button('Tomorrow').disabled).toBe(false);
    await user.click(button('Tomorrow'));
    await waitFor(() => expect(posts).toEqual(['/api/today/snooze']));
  });

  it('the hook reports read-only up front and its checks post nothing', () => {
    const { result } = renderHook(() => usePersonActions('per_1', { reload: () => {}, toast: () => {} }), { wrapper: viewOnly });
    expect(result.current.readonly).toBe(true);
    act(() => { result.current.onCheckReplies(); result.current.onCheckAccepted(); result.current.onSyncConversation(); });
    expect(posts).toEqual([]);
  });

  it('with no provider the check is enabled', () => {
    render(<PersonPage />);
    expect(button('Check replies').disabled).toBe(false);
  });
});

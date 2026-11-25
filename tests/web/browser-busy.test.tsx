// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import Outreach, { type DraftMemory } from '@/views/Outreach';
import PersonDetail, { type PersonActions } from '@/views/PersonDetail';
import type { PersonDetailPayload, SummaryPayload } from '../../src/shared/api-contract';

const BUSY = 'The browser is busy (checkInbox). Try again in a moment.';
const entry = (rung: string, personId: string, title: string) => ({ rung, personId, campaignId: 'c1', title, subtitle: 'Acme · Engineer', at: '2026-10-20T00:00:00.000Z', mediaKey: null, score: 61 });
const payload = {
  generatedAt: '2026-10-20T12:00:00.000Z',
  counts: { sent: 3, accepted: 2, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [
    { rung: 'replied_awaiting', label: 'Replied', entries: [entry('replied_awaiting', 'r1', 'Rae Fox'), entry('replied_awaiting', 'r2', 'Lee Chen')] },
  ] },
} as unknown as SummaryPayload;

let posts: string[];
let checkInbox: () => Promise<Response>;
const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });

beforeEach(() => {
  posts = [];
  checkInbox = async () => ok({ checked: 1, newReplies: [], ambiguous: 0 });
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input);
    if ((init?.method ?? 'GET') === 'POST') {
      posts.push(url);
      if (url === '/api/check-inbox') return checkInbox();
      if (url.endsWith('/draft-check')) return ok({ ok: true, problems: [], charCount: 5, limit: 1900 });
      if (url.endsWith('/review')) return ok({ approvalId: 'apr_1', text: 'Hello', textHash: 'h', recipient: { personId: 'r2', name: 'Lee Chen', profileUrl: 'https://www.linkedin.com/in/lee', mediaKey: null }, checks: [] });
      return ok({});
    }
    if (url.startsWith('/api/person/')) return ok({ person: { id: 'x', name: 'x' }, scoreBreakdown: null, notes: null, campaigns: [], thread: null, interactions: [] });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

const button = (name: string | RegExp) => screen.getByRole('button', { name }) as HTMLButtonElement;

describe('Outreach while the browser is busy', () => {
  it('Check inbox and Check accepted are disabled with the reason, and a click posts nothing', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="r1" browserBusy="checkInbox" />);
    for (const name of ['Check inbox', 'Check accepted']) {
      expect(button(name).disabled).toBe(true);
      expect(button(name).title).toBe(BUSY);
      await user.click(button(name));
    }
    expect(posts).toEqual([]);
  });

  it('Read thread and draft is disabled with the reason, and a click posts nothing', async () => {
    const user = userEvent.setup();
    render(<Outreach payload={payload} initialPersonId="r1" browserBusy="checkInbox" />);
    const read = (await screen.findByRole('button', { name: 'Read thread and draft' })) as HTMLButtonElement;
    expect(read.disabled).toBe(true);
    expect(read.title).toBe(BUSY);
    await user.click(read);
    expect(posts.filter((url) => url.endsWith('/read-and-draft'))).toEqual([]);
  });

  it('Review and send is not held back by a busy browser', async () => {
    const user = userEvent.setup();
    const memory: DraftMemory = new Map([['r2', { text: 'Hello', read: null }]]);
    render(<Outreach payload={payload} initialPersonId="r2" browserBusy="checkInbox" memory={memory} />);
    const review = (await screen.findByRole('button', { name: 'Review and send' })) as HTMLButtonElement;
    await waitFor(() => expect(review.disabled).toBe(false));
    await user.click(review);
    await waitFor(() => expect(posts).toContain('/api/person/r2/review'));
  });

  it('a running check keeps its own Checking… label when its hold shows up as the busy browser', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    checkInbox = () => new Promise<Response>((resolve) => { finish = () => resolve(ok({ checked: 1, newReplies: [], ambiguous: 0 })); });
    const view = render(<Outreach payload={payload} initialPersonId="r1" browserBusy={null} />);
    await user.click(button('Check inbox'));
    view.rerender(<Outreach payload={payload} initialPersonId="r1" browserBusy="checkInbox" />);
    const running = button('Checking…');
    expect(running.getAttribute('aria-busy')).toBe('true');
    expect(running.title).toBe('');
    finish();
    await waitFor(() => expect(button('Check inbox')).toBeTruthy());
  });

  it('with no busy browser the checks are enabled', () => {
    render(<Outreach payload={payload} initialPersonId="r1" browserBusy={null} />);
    expect(button('Check inbox').disabled).toBe(false);
  });
});

const person: PersonDetailPayload = {
  person: {
    id: 'per_1', name: 'Dana Reed', headline: 'Staff Engineer', company: 'Acme', profileSlug: 'dana-reed',
    profileUrl: 'https://www.linkedin.com/in/dana-reed', degree: 2, relationship: 'connected',
    location: null, score: 61, status: 'connected', campaignId: null, campaignRole: null, campaignCompany: null, mediaKey: null,
    discoveredAt: '2026-09-01T00:00:00.000Z',
  },
  scoreBreakdown: null, notes: null, campaigns: [], thread: null, interactions: [],
};
const requested: PersonDetailPayload = { ...person, person: { ...person.person, relationship: 'pending', status: 'requested' } };
const actions = (over: Partial<PersonActions> = {}): PersonActions => ({
  readonly: false, busy: null, onCheckReplies: vi.fn(), onCheckAccepted: vi.fn(), onSyncConversation: vi.fn(), onSnooze: vi.fn(), onSaveNote: vi.fn(async () => {}), ...over,
});

describe('the person page while the browser is busy', () => {
  it.each([
    ['Check replies', person, 'onCheckReplies'],
    ['Sync with LinkedIn', person, 'onSyncConversation'],
    ['Check if accepted', requested, 'onCheckAccepted'],
  ] as const)('%s is disabled with the reason and does nothing on click; Snooze stays enabled', async (name, payload, handler) => {
    const user = userEvent.setup();
    const a = actions();
    render(<PersonDetail payload={payload} onBack={() => {}} onOpenCampaign={() => {}} actions={a} browserBusy="checkInbox" />);
    expect(button(name).disabled).toBe(true);
    expect(button(name).title).toBe(BUSY);
    await user.click(button(name));
    expect(a[handler]).not.toHaveBeenCalled();
    expect(button('Tomorrow').disabled).toBe(false);
  });

  it('a running check reads Checking… without the busy reason', () => {
    render(<PersonDetail payload={person} onBack={() => {}} onOpenCampaign={() => {}} actions={actions({ busy: 'replies' })} browserBusy="checkReplies" />);
    expect(button('Checking…').title).toBe('');
  });

  it('with no busy browser the check is enabled', () => {
    render(<PersonDetail payload={person} onBack={() => {}} onOpenCampaign={() => {}} actions={actions()} browserBusy={null} />);
    expect(button('Check replies').disabled).toBe(false);
  });
});

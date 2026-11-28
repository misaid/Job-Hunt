// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';

const summary = {
  generatedAt: '2026-11-24T12:00:00.000Z',
  counts: { sent: 0, accepted: 0, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [] },
  goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } },
  nextInterview: null,
  browserQueue: { holding: null, waiting: 0 },
};
let phone: boolean;
let mediaListeners: Set<() => void>;

beforeEach(() => {
  window.location.hash = '#/board';
  window.localStorage.setItem('jh-theme-preset', 'light');
  phone = true;
  mediaListeners = new Set();
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() { return query === '(max-width: 767px)' ? phone : false; },
    addEventListener: (_: string, fn: () => void) => { mediaListeners.add(fn); },
    removeEventListener: (_: string, fn: () => void) => { mediaListeners.delete(fn); },
  }));
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).split('?')[0] as string;
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/runtime') return ok({ ok: true });
    if (url === '/api/summary') return ok(summary);
    // Every chat route is mocked; no test may reach a real chat endpoint or a key.
    if (url === '/api/chat/connection') return ok({ connected: true, last4: null, model: 'anthropic/claude-sonnet-5.5', maxSteps: 20, maxSpendUsd: 0.5 });
    if (url === '/api/chat/chats') return ok({ chats: [] });
    if (url.startsWith('/api/chat/')) return ok(init?.method === 'POST' ? {} : { changes: [] });
    return new Response('{}', { status: 404 });
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

const buddyPresent = () => document.querySelector('[data-chat-buddy]') !== null;
const setPhone = (next: boolean): void => { act(() => { phone = next; for (const fn of mediaListeners) fn(); }); };

describe('Phone chat buddy', () => {
  it('is unmounted on every phone tab, including the sections behind More', async () => {
    render(<App />);
    const bar = await screen.findByRole('navigation', { name: 'Sections' });
    expect(buddyPresent()).toBe(false);
    for (const label of ['Outreach', 'Chat', 'Insights', 'Board']) {
      fireEvent.click(within(bar).getByRole('button', { name: label }));
      expect(buddyPresent()).toBe(false);
    }
    fireEvent.click(within(bar).getByRole('button', { name: /^More/ }));
    const sheet = await screen.findByRole('dialog', { name: 'More sections' });
    for (const label of ['Campaigns', 'People', 'Settings']) {
      fireEvent.click(within(sheet).getByRole('button', { name: label }));
      expect(buddyPresent()).toBe(false);
      fireEvent.click(within(bar).getByRole('button', { name: /^More/ }));
      await screen.findByRole('dialog', { name: 'More sections' });
    }
  });

  it('does not answer the / shortcut on a phone', async () => {
    render(<App />);
    await screen.findByRole('navigation', { name: 'Sections' });
    fireEvent.keyDown(document.body, { key: '/' });
    expect(screen.queryByRole('dialog', { name: 'Ask J*b Hunt' })).toBeNull();
    expect(buddyPresent()).toBe(false);
  });

  it('stays mounted on desktop tabs other than Chat', async () => {
    phone = false;
    render(<App />);
    expect(await screen.findByRole('button', { name: /^Ask J\*b Hunt/ })).toBeTruthy();
  });

  it('mounts and unmounts as the viewport crosses the phone breakpoint', async () => {
    phone = false;
    render(<App />);
    expect(await screen.findByRole('button', { name: /^Ask J\*b Hunt/ })).toBeTruthy();
    setPhone(true);
    await waitFor(() => expect(buddyPresent()).toBe(false));
    setPhone(false);
    await waitFor(() => expect(buddyPresent()).toBe(true));
  });
});

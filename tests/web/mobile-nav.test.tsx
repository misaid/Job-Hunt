// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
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
    if (url === '/api/jobs') return ok({ jobs: [] });
    if (url === '/api/people') return ok({ people: [] });
    if (url === '/api/campaigns') return ok({ campaigns: [] });
    // Every chat route is mocked; no test may reach a real chat endpoint or a key.
    if (url === '/api/chat/connection') return ok({ connected: true, last4: null, model: 'anthropic/claude-sonnet-5.5', maxSteps: 20, maxSpendUsd: 0.5 });
    if (url === '/api/chat/models') return ok({ models: [] });
    if (url === '/api/chat/chats') return ok({ chats: [] });
    if (url.startsWith('/api/chat/')) return ok(init?.method === 'POST' ? {} : { changes: [] });
    return new Response('{}', { status: 404 });
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

const nav = () => screen.findByRole('navigation', { name: 'Sections' });
const more = (root: HTMLElement) => within(root).getByRole('button', { name: /^More/ });
const labels = (root: HTMLElement) => within(root).getAllByRole('button').map((button) => button.textContent);

describe('Phone section bar', () => {
  it('shows four primary tabs and More, all with roomy targets, and no hidden section buttons', async () => {
    render(<App />);
    const bar = await nav();
    expect(labels(bar)).toEqual(['Board', 'Outreach', 'Chat', 'Insights', 'More']);
    for (const button of within(bar).getAllByRole('button')) {
      expect(button.className).toContain('min-h-14');
      expect(button.className).toContain('min-w-14');
    }
    expect(within(bar).queryByRole('button', { name: 'Campaigns' })).toBeNull();
    expect(bar.className).not.toContain('overflow-x-auto');
  });

  it('opens a sheet with its large rows and moves to a hidden section', async () => {
    render(<App />);
    fireEvent.click(more(await nav()));
    const sheet = await screen.findByRole('dialog', { name: 'More sections' });
    // Refresh and the theme switch sit under the sections, off the phone header.
    const rows = within(sheet).getAllByRole('button').filter((row) => row.closest('[data-more-actions]') === null);
    expect(rows.map((row) => row.textContent)).toEqual(['Settings']);
    for (const row of rows) expect(row.className).toContain('min-h-14');
    fireEvent.click(within(sheet).getByRole('button', { name: 'Settings' }));
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'More sections' })).toBeNull());
    expect(document.querySelector('main h1')?.textContent).toBe('Settings');
  });

  it('names and marks More for the hidden section, and reopens the sheet from there', async () => {
    render(<App />);
    const bar = await nav();
    fireEvent.click(more(bar));
    const sheet = await screen.findByRole('dialog', { name: 'More sections' });
    fireEvent.click(within(sheet).getByRole('button', { name: 'Settings' }));
    const active = within(bar).getByRole('button', { name: 'More: Settings' });
    expect(active.getAttribute('aria-current')).toBe('page');
    expect(active.textContent).toBe('More');
    fireEvent.click(active);
    expect(await screen.findByRole('dialog', { name: 'More sections' })).toBeTruthy();
  });

  it('closes the sheet on Escape and an outside press, returning focus to More', async () => {
    render(<App />);
    const opener = more(await nav());
    fireEvent.click(opener);
    await screen.findByRole('dialog', { name: 'More sections' });
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'More sections' })).toBeNull());
    expect(document.activeElement).toBe(opener);

    fireEvent.click(opener);
    await screen.findByRole('dialog', { name: 'More sections' });
    fireEvent.pointerDown(document.querySelector('[data-more-scrim]') as HTMLElement);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'More sections' })).toBeNull());
    expect(document.activeElement).toBe(opener);
  });

  it('keeps one text tab per section, Outreach covering people and campaigns, and no More button from md up', async () => {
    phone = false;
    render(<App />);
    const bar = await nav();
    expect(labels(bar)).toEqual(['Board', 'Outreach', 'Insights', 'Chat', 'Settings']);
    expect(within(bar).queryByRole('button', { name: /^More/ })).toBeNull();
  });
});

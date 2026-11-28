// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import App from '@/App';

const baseSummary = {
  generatedAt: '2026-11-24T12:00:00.000Z',
  counts: { sent: 0, accepted: 0, pendingApprovals: 0 },
  rungs: { pendingApprovals: 0, groups: [] },
  goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } },
  nextInterview: null,
  browserQueue: { holding: null, waiting: 0 },
};
let summary: typeof baseSummary;

let fetches: string[];

beforeEach(() => {
  window.location.hash = '#/chat';
  window.localStorage.setItem('jh-theme-preset', 'light');
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  Element.prototype.scrollIntoView = () => {};
  summary = structuredClone(baseSummary);
  fetches = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).split('?')[0] as string;
    fetches.push(`${init?.method ?? 'GET'} ${url}`);
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/runtime') return ok({ ok: true });
    if (url === '/api/summary') return ok(summary);
    if (url === '/api/chat/connection') return ok({ connected: true, last4: null, model: 'anthropic/claude-sonnet-5.5', maxSteps: 20, maxSpendUsd: 0.5 });
    if (url === '/api/chat/models') return ok({ models: [] });
    if (url === '/api/chat/chats') return ok({ chats: [] });
    if (url === '/api/chat/changes') return ok({ changes: [] });
    return new Response('{}', { status: 404 });
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

async function openOptions() {
  const button = await screen.findByRole('button', { name: 'Chat options' });
  fireEvent.click(button);
  return { button, menu: await screen.findByRole('dialog', { name: 'Chat options' }) };
}

describe('Mobile chat chrome', () => {
  it('puts refresh, search, theme, view and daily goals in one chat options menu', async () => {
    render(<App />);
    const options = await screen.findByRole('button', { name: 'Chat options' });
    expect(options.getAttribute('aria-expanded')).toBe('false');
    fireEvent.click(options);
    const menu = await screen.findByRole('dialog', { name: 'Chat options' });
    expect(within(menu).getByRole('button', { name: /Refresh/ })).toBeTruthy();
    expect(within(menu).getByRole('button', { name: 'Search and jump' })).toBeTruthy();
    expect(within(menu).getByRole('button', { name: /^Theme:/ })).toBeTruthy();
    expect(within(menu).getByRole('group', { name: 'Chat view' })).toBeTruthy();
    expect(within(menu).getByText('No daily goals set')).toBeTruthy();
  });

  it('marks the shell immersive on Chat and returns to the normal header on other tabs', async () => {
    render(<App />);
    const shell = document.querySelector('.page-shell') as HTMLElement;
    expect(shell.getAttribute('data-immersive')).toBe('true');
    const nav = await screen.findByRole('navigation', { name: 'Sections' });
    fireEvent.click(within(nav).getByRole('button', { name: 'Board' }));
    await waitFor(() => expect(shell.getAttribute('data-immersive')).toBeNull());
  });

  it('refreshes the dashboard from the chat menu', async () => {
    render(<App />);
    const { menu } = await openOptions();
    const before = fetches.filter((entry) => entry === 'GET /api/summary').length;
    fireEvent.click(within(menu).getByRole('button', { name: 'Refresh' }));
    await waitFor(() => expect(fetches.filter((entry) => entry === 'GET /api/summary').length).toBeGreaterThan(before));
  });

  it('opens search and jump from the chat menu', async () => {
    render(<App />);
    const { menu } = await openOptions();
    fireEvent.click(within(menu).getByRole('button', { name: 'Search and jump' }));
    expect(await screen.findByRole('dialog', { name: 'Search and jump' })).toBeTruthy();
  });

  it('switches theme from the chat menu', async () => {
    render(<App />);
    const { menu } = await openOptions();
    fireEvent.click(within(menu).getByRole('button', { name: 'Theme: light. Switch to dark' }));
    await waitFor(() => expect(document.documentElement.getAttribute('data-theme')).toBe('dark'));
  });

  it('switches between Chat and Changes from the menu', async () => {
    render(<App />);
    const { menu } = await openOptions();
    fireEvent.click(within(menu).getByRole('button', { name: 'Changes' }));
    expect(await screen.findByRole('heading', { name: 'Changes made by chat' })).toBeTruthy();
    const again = await openOptions();
    fireEvent.click(within(again.menu).getByRole('button', { name: 'Chat' }));
    expect(await screen.findByRole('textbox', { name: 'Message' })).toBeTruthy();
  });

  it('keeps focus on the options button after switching views from the menu', async () => {
    render(<App />);
    const { menu } = await openOptions();
    fireEvent.click(within(menu).getByRole('button', { name: 'Changes' }));
    await screen.findByRole('heading', { name: 'Changes made by chat' });
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Chat options'));
    const again = await openOptions();
    fireEvent.click(within(again.menu).getByRole('button', { name: 'Chat' }));
    await screen.findByRole('textbox', { name: 'Message' });
    await waitFor(() => expect(document.activeElement?.getAttribute('aria-label')).toBe('Chat options'));
  });

  it('shows configured daily goals in the menu', async () => {
    summary.goals.applied = { value: 3, goal: 10 };
    render(<App />);
    const { menu } = await openOptions();
    expect(within(menu).getByText('Applied')).toBeTruthy();
    expect(within(menu).getByText('3 of 10')).toBeTruthy();
    expect(within(menu).queryByText('No daily goals set')).toBeNull();
  });

  it('closes the chat menu on Escape and returns focus to its button', async () => {
    render(<App />);
    const { button, menu } = await openOptions();
    fireEvent.keyDown(menu, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chat options' })).toBeNull());
    expect(document.activeElement).toBe(button);
  });

  it('closes the chat menu on an outside press and returns focus to its button', async () => {
    render(<App />);
    const { button } = await openOptions();
    fireEvent.pointerDown(document.body);
    await waitFor(() => expect(screen.queryByRole('dialog', { name: 'Chat options' })).toBeNull());
    expect(document.activeElement).toBe(button);
  });
});

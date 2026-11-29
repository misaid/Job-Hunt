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
let connection: unknown;
let connectionStatus: number;

beforeEach(() => {
  window.location.hash = '#/chat';
  window.localStorage.setItem('jh-theme-preset', 'light');
  phone = true;
  connection = { error: 'MCP server offline' };
  connectionStatus = 503;
  // The app's phone breakpoint: (max-width: 767px). Every other media query stays false.
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() { return query === '(max-width: 767px)' ? phone : false; },
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input).split('?')[0] as string;
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/runtime') return ok({ ok: true });
    if (url === '/api/summary') return ok(summary);
    if (url === '/api/chat/connection') return ok(connection, connectionStatus);
    if (url === '/api/chat/chats') return ok({ chats: [] });
    if (url === '/api/chat/changes') return ok({ changes: [] });
    return new Response('{}', { status: 404 });
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

async function readyChat(): Promise<void> {
  render(<App />);
  await screen.findByRole('log', { name: 'Conversation' });
}

const chatFrame = (): HTMLElement => document.querySelector('.chat-frame') as HTMLElement;

describe('Phone chat fixes', () => {
  it('pulls the unavailable block toward the top on a phone while keeping one CTA', async () => {
    await readyChat();
    const heading = await screen.findByText('Chat is not available right now');
    const card = heading.parentElement as HTMLElement;
    expect(card.className).toContain('max-md:justify-start');
    expect(card.className).toContain('max-md:pt-8');
    expect(card.className).toContain('max-md:gap-2');
    expect(card.className).toContain('justify-center');
    const note = card.querySelector('p.text-ink-muted') as HTMLElement;
    expect(note.className).toContain('max-md:text-[13px]');
    expect(within(card).getAllByRole('button')).toHaveLength(1);
    // The dead composer is gone on a phone, so the setup CTA owns the cleared viewport.
    expect(within(chatFrame()).queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(within(chatFrame()).queryByRole('button', { name: 'Send' })).toBeNull();
  });

  it('explains the disabled send button and links to the model picker on a phone', async () => {
    connection = { connected: true, last4: 'a91f', model: null, maxSteps: 20, maxSpendUsd: 0.5 };
    connectionStatus = 200;
    await readyChat();
    const send = within(chatFrame()).getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(send.disabled).toBe(true);
    const hintId = send.getAttribute('aria-describedby');
    expect(hintId).toBeTruthy();
    const hint = document.getElementById(hintId as string) as HTMLElement;
    expect(hint.textContent).toMatch(/choose a model/i);
    expect(hint.textContent).toMatch(/send/i);
    const link = within(hint).getByRole('button');
    fireEvent.click(link);
    await waitFor(() => expect(window.location.hash).toBe('#/settings'));
    expect(await screen.findByRole('heading', { name: 'Chat connection' })).toBeTruthy();
  });

  it('moves Draft only out of the phone hot bar and raises its contrast', async () => {
    connection = { connected: true, last4: 'a91f', model: null, maxSteps: 20, maxSpendUsd: 0.5 };
    connectionStatus = 200;
    await readyChat();
    const textarea = within(chatFrame()).getByRole('textbox', { name: 'Message' });
    const hotBar = textarea.nextElementSibling as HTMLElement;
    const chip = [...document.querySelectorAll('span')].find((el) => el.textContent === 'Draft only') as HTMLElement;
    expect(chip).toBeTruthy();
    expect(hotBar.contains(chip)).toBe(false);
    expect(chip.className).toContain('text-ink');
    expect(chip.className).toContain('bg-surface-2');
  });

  it('keeps the desktop hot bar, send button and empty state as they were', async () => {
    phone = false;
    connection = { connected: true, last4: 'a91f', model: null, maxSteps: 20, maxSpendUsd: 0.5 };
    connectionStatus = 200;
    await readyChat();
    const textarea = within(chatFrame()).getByRole('textbox', { name: 'Message' });
    const hotBar = textarea.nextElementSibling as HTMLElement;
    const chip = [...hotBar.querySelectorAll('span')].find((el) => el.textContent === 'Draft only') as HTMLElement;
    expect(chip).toBeTruthy();
    expect(chip.className).toContain('bg-mint-soft');
    expect(chip.className).toContain('text-mint-ink');
    const send = within(chatFrame()).getByRole('button', { name: 'Send' });
    expect(send.getAttribute('aria-describedby')).toBeNull();
    expect(send.getAttribute('title')).toBe('Send (Enter)');
    const heading = await screen.findByText('Pick a model to start chatting');
    expect(heading.parentElement?.className).toContain('justify-center');
  });

  it('does not blame the model when the connection itself is unavailable', async () => {
    await readyChat();
    expect(within(chatFrame()).queryByRole('button', { name: 'Send' })).toBeNull();
    expect(document.body.textContent).not.toContain('to enable sending');
  });

  it('does not blame the model when the OpenRouter key is missing', async () => {
    connection = { connected: false, last4: null, model: null, maxSteps: 20, maxSpendUsd: 0.5 };
    connectionStatus = 200;
    await readyChat();
    const send = within(chatFrame()).getByRole('button', { name: 'Send' }) as HTMLButtonElement;
    expect(send.getAttribute('aria-describedby')).toBeNull();
    expect(document.body.textContent).not.toContain('to enable sending');
  });
});

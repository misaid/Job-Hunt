// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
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
let connectionError: string;
let copied: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.location.hash = '#/chat';
  window.localStorage.setItem('jh-theme-preset', 'light');
  phone = true;
  connectionError = 'MCP server offline';
  copied = vi.fn().mockResolvedValue(undefined);
  Object.defineProperty(navigator, 'clipboard', { configurable: true, value: { writeText: copied } });
  // The app's phone breakpoint: (max-width: 767px). Every other media query stays false.
  vi.stubGlobal('matchMedia', (query: string) => ({
    media: query,
    get matches() { return query === '(max-width: 767px)' ? phone : false; },
    addEventListener: () => {},
    removeEventListener: () => {},
  }));
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  Element.prototype.scrollIntoView = () => {};
  vi.stubGlobal('fetch', vi.fn(async (input: string, init?: RequestInit) => {
    const url = String(input).split('?')[0] as string;
    const ok = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status });
    if (url === '/api/runtime') return ok({ ok: true });
    if (url === '/api/summary') return ok(summary);
    // The MCP-backed connection could not be read: the chat is genuinely unavailable.
    if (url === '/api/chat/connection') return ok({ error: connectionError }, 503);
    if (url === '/api/chat/chats') return ok({ chats: [] });
    if (url === '/api/chat/changes') return ok({ changes: [] });
    return new Response('{}', { status: 404 });
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

async function readyChat(withComposer = true) {
  render(<App />);
  const log = await screen.findByRole('log', { name: 'Conversation' });
  const textarea = withComposer ? await screen.findByRole('textbox', { name: 'Message' }) : null;
  return { log, textarea };
}

describe('Phone chat unavailable state', () => {
  it('keeps one clear message and a prominent CTA into the existing chat setup', async () => {
    // A connection problem inside the running MCP is fixed in Settings, not by starting the service.
    connectionError = 'Chat connection failed';
    await readyChat(false);

    expect(await screen.findByText('Chat is not available right now')).toBeTruthy();
    // An unusable composer is hidden on phones instead of repeating the empty state and wasting the viewport.
    expect(screen.queryByRole('textbox', { name: 'Message' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull();

    const cta = screen.getByRole('button', { name: 'Set up chat in Settings' });
    expect(cta.className).toContain('bg-primary');
    expect(cta.className).toContain('min-h-12');

    fireEvent.click(cta);
    await waitFor(() => expect(window.location.hash).toBe('#/settings'));
    expect(await screen.findByRole('heading', { name: 'Chat connection' })).toBeTruthy();
  });

  it('turns the dead-end "start the MCP" line into a selectable command with a copy CTA', async () => {
    connectionError = 'start the MCP to use chat';
    await readyChat(false);

    expect(await screen.findByText('Chat is not available right now')).toBeTruthy();
    expect(screen.queryByText('Start the MCP to use chat')).toBeNull();
    // The documented setup command is shown verbatim so it can be selected even when copying is unavailable.
    expect(screen.getByText('/jobhunt:setup').className).toContain('select-all');
    expect(screen.getByText(/Run this in Claude Code on your computer/)).toBeTruthy();

    const cta = screen.getByRole('button', { name: 'Copy setup command' });
    expect(cta.className).toContain('min-h-12');
    expect(cta.className).toContain('bg-primary');
    fireEvent.click(cta);
    expect(copied).toHaveBeenCalledWith('/jobhunt:setup');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    // Settings cannot start the MCP, so it is not offered as the fix for this error.
    expect(screen.queryByRole('button', { name: 'Set up chat in Settings' })).toBeNull();
  });

  it('keeps the thread scrollable while adding phone clearance above the nav', async () => {
    const { log } = await readyChat(false);

    // The nav is fixed, but it does not cover the scroll window: the immersive shell reserves --jh-nav-clear.
    expect((document.querySelector('.page-shell') as HTMLElement).className).toContain('chat-immersive');
    expect(log.className).toContain('overflow-y-auto');
    expect(log.closest('.chat-frame')?.querySelector('.chat-composer')).toBeNull();
  });

  it('leaves the desktop unavailable state visually unchanged', async () => {
    phone = false;
    connectionError = 'start the MCP to use chat';
    const { textarea } = await readyChat();

    expect(await screen.findByText('Chat is not available right now')).toBeTruthy();
    expect(textarea?.getAttribute('placeholder')).toBe('Chat is not available right now');
    // The new phone-only setup command must not leak into the unchanged desktop empty state.
    expect(screen.getByText('Start the MCP to use chat')).toBeTruthy();
    expect(screen.queryByRole('button', { name: 'Set up chat in Settings' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy setup command' })).toBeNull();
    expect(screen.queryByText('/jobhunt:setup')).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeTruthy();
  });
});

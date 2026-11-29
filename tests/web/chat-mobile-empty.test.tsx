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
let copied: ReturnType<typeof vi.fn>;

beforeEach(() => {
  window.location.hash = '#/chat';
  window.localStorage.setItem('jh-theme-preset', 'light');
  phone = true;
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
    // MCP cannot be read: chat is genuinely unavailable on this phone.
    if (url === '/api/chat/connection') return ok({ error: 'MCP server offline' }, 503);
    if (url === '/api/chat/chats') return ok({ chats: [] });
    if (url === '/api/chat/changes') return ok({ changes: [] });
    return new Response('{}', { status: 404 });
  }));
});

afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

async function blockedPhone() {
  render(<App />);
  await screen.findByText('Chat is not available right now');
  return screen;
}

describe('Phone chat empty state is honest and actionable', () => {
  it('replaces the "New chat" header with honest copy when chat is blocked on a phone', async () => {
    const screen = await blockedPhone();

    // The thread header must not imply a new chat can be started while the screen says it is blocked.
    expect(await screen.findByRole('heading', { name: 'Chat unavailable' })).toBeTruthy();
    // Shortened phone copy, never clipped mid-word.
    const subtitle = await screen.findByText('Open in Claude Code on your computer');
    expect(subtitle.className).toContain('max-md:whitespace-normal');
    expect(subtitle.className).toContain('max-md:break-words');

    // The honest subline replaces "Saved when you send the first message" on the blocked phone screen.
    expect(screen.queryByText('Saved when you send the first message')).toBeNull();
  });

  it('centers the unavailable card in the available phone space', async () => {
    const screen = await blockedPhone();

    const heading = await screen.findByText('Chat is not available right now');
    const card = heading.parentElement as HTMLElement;
    expect(card.className).toContain('justify-center');
    expect(card.className).toContain('max-md:min-h-[calc(100dvh-19rem)]');
  });

  it('says "Copy setup command" visibly on the phone copy pill', async () => {
    // 'MCP server offline' is the beforeEach error, which routes to the setup command on phones.
    const screen = await blockedPhone();

    const pill = screen.getByText('Copy setup command');
    const button = pill.closest('button');
    expect(button).toBeTruthy();
    expect(button!.getAttribute('aria-label')).toBe('Copy setup command');
    expect(button!.className).toContain('min-h-12');
    expect(button!.className).toContain('bg-primary');
    fireEvent.click(button!);
    expect(copied).toHaveBeenCalledWith('/jobhunt:setup');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
  });

  it('renders the setup command as one unbroken monospace command in a light gray pill', async () => {
    const screen = await blockedPhone();

    const chip = screen.getByText('/jobhunt:setup');
    expect(chip.className).toContain('select-all');
    // Monospace (ui-monospace / SF Mono), regular weight, normal letter spacing, left aligned.
    expect(chip.className).toContain('font-mono');
    expect(chip.className).toContain('font-normal');
    expect(chip.className).toContain('text-left');
    expect(chip.className).not.toContain('font-bold');
    expect(chip.className).not.toContain('text-center');
    // Light gray pill.
    expect(chip.className).toContain('bg-surface-2');
    expect(chip.className).toContain('rounded-lg');
  });

  it('offers a clearly visible 44px+ copy command and no Settings dead-end for an MCP-down error', async () => {
    const screen = await blockedPhone();

    const cta = screen.getByRole('button', { name: 'Copy setup command' });
    expect(cta.className).toContain('min-h-12');
    expect(cta.className).toContain('bg-primary');
    fireEvent.click(cta);
    expect(copied).toHaveBeenCalledWith('/jobhunt:setup');
    expect(await screen.findByRole('button', { name: 'Copied' })).toBeTruthy();
    // Settings cannot start the MCP host, so it is not offered as the fix here.
    expect(screen.queryByRole('button', { name: 'Set up chat in Settings' })).toBeNull();
  });

  it('leaves the desktop unavailable state byte-for-byte unchanged', async () => {
    phone = false;
    const screen = await blockedPhone();

    expect(await screen.findByText('Chat is not available right now')).toBeTruthy();
    // Desktop header strings and DOM stay identical: the phone-only honest copy does not leak up.
    expect(screen.getAllByText('New chat').length).toBeGreaterThan(0);
    expect(await screen.findByText('Saved when you send the first message')).toBeTruthy();
    expect(screen.queryByText('Chat unavailable')).toBeNull();
    expect(screen.queryByText('/jobhunt:setup')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Copy setup command' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set up chat in Settings' })).toBeNull();
    expect(screen.queryByRole('navigation', { name: 'Sections' })).toBeTruthy();
  });
});

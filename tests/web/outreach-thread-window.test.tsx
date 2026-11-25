// @vitest-environment jsdom
import { afterEach, describe, expect, it, vi } from 'vitest';
import { cleanup, render, screen, within } from '@testing-library/react';
import { ThreadView } from '@/views/Outreach';
import type { Conversation } from '@/lib/outreach';

const message = (n: number): Conversation['messages'][number] => ({
  id: String(n), direction: n % 2 === 0 ? 'out' : 'in', text: `Message ${n}`, at: '2026-10-20T00:00:00.000Z', label: `Oct ${n}`, unopened: false,
} as Conversation['messages'][number]);
const convo = (count: number, extra: Partial<Conversation> = {}): Conversation => ({
  messages: Array.from({ length: count }, (_, i) => message(i + 1)), full: true, readAt: '2026-10-20T00:00:00.000Z', sentiment: null, ...extra,
});

afterEach(() => { cleanup(); vi.restoreAllMocks(); });

describe('ThreadView window', () => {
  it('keeps every message in a labelled, capped, keyboard-scrollable log', () => {
    render(<ThreadView name="Rae Fox" conversation={convo(30)} />);
    const log = screen.getByRole('log', { name: 'Conversation with Rae Fox' });
    expect(log.className).toMatch(/\bmax-h-/);
    expect(log.className).toContain('overflow-y-auto');
    expect(log.className).toContain('overscroll-contain');
    expect(log.getAttribute('tabindex')).toBe('0');
    expect(within(log).getByText(/Message 30/)).toBeTruthy();
    expect(within(log).getAllByText(/Message \d+/)).toHaveLength(30);
  });

  it('keeps the header line and the preview note outside the scroll area', () => {
    render(<ThreadView name="Rae Fox" conversation={convo(5, { messages: [...convo(4).messages, { ...message(5), unopened: true }] })} />);
    const log = screen.getByRole('log', { name: 'Conversation with Rae Fox' });
    expect(screen.getByText(/Full conversation · read/)).toBeTruthy();
    expect(log.contains(screen.getByText(/Full conversation · read/))).toBe(false);
    expect(log.contains(screen.getByText(/Read thread and draft opens the conversation/))).toBe(false);
  });

  it('starts at the newest message and follows when one arrives', () => {
    vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(900);
    const view = render(<ThreadView name="Rae Fox" conversation={convo(10)} />);
    const log = screen.getByRole('log', { name: 'Conversation with Rae Fox' });
    expect(log.scrollTop).toBe(900);
    log.scrollTop = 120;
    view.rerender(<ThreadView name="Rae Fox" conversation={convo(11)} />);
    expect(log.scrollTop).toBe(900);
  });

  it('still says there are no messages when the thread is empty', () => {
    render(<ThreadView name="Rae Fox" conversation={convo(0, { full: false, readAt: null })} />);
    expect(screen.getByText('No messages.')).toBeTruthy();
  });
});

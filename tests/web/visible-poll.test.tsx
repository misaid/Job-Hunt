// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, render, renderHook } from '@testing-library/react';
import App from '@/App';
import { useVisiblePollTick } from '@/lib/visible-poll';

let visibility: 'visible' | 'hidden';
const setVisibility = (next: 'visible' | 'hidden'): void => {
  visibility = next;
  document.dispatchEvent(new Event('visibilitychange'));
};

beforeEach(() => {
  vi.useFakeTimers();
  visibility = 'visible';
  Object.defineProperty(document, 'visibilityState', { configurable: true, get: () => visibility });
});
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); vi.restoreAllMocks(); });

describe('useVisiblePollTick', () => {
  it('ticks on the interval while the tab is visible', () => {
    const { result } = renderHook(() => useVisiblePollTick(3000));
    expect(result.current).toBe(0);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current).toBe(1);
    act(() => { vi.advanceTimersByTime(6000); });
    expect(result.current).toBe(3);
  });

  it('does not tick while the tab is hidden, and ticks once when it becomes visible again', () => {
    visibility = 'hidden';
    const { result } = renderHook(() => useVisiblePollTick(3000));
    act(() => { vi.advanceTimersByTime(12000); });
    expect(result.current).toBe(0);
    act(() => { setVisibility('visible'); });
    expect(result.current).toBe(1);
    act(() => { vi.advanceTimersByTime(3000); });
    expect(result.current).toBe(2);
    act(() => { setVisibility('hidden'); });
    act(() => { vi.advanceTimersByTime(12000); });
    expect(result.current).toBe(2);
  });

  it('clears the interval and the listener on unmount', () => {
    const removed = vi.spyOn(document, 'removeEventListener');
    const { unmount } = renderHook(() => useVisiblePollTick(3000));
    expect(vi.getTimerCount()).toBe(1);
    unmount();
    expect(vi.getTimerCount()).toBe(0);
    expect(removed).toHaveBeenCalledWith('visibilitychange', expect.any(Function));
  });
});

describe('App summary polling', () => {
  const summary = (holding: string | null) => ({
    generatedAt: '2026-10-20T12:00:00.000Z', counts: { sent: 0, accepted: 0, pendingApprovals: 0 }, rungs: { pendingApprovals: 0, groups: [] },
    goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } }, nextInterview: null,
    browserQueue: { holding, waiting: 0 },
  });
  let summaryGets: number;
  let holding: string | null;
  let failing: boolean;

  beforeEach(() => {
    window.location.hash = '';
    summaryGets = 0;
    holding = null;
    failing = false;
    vi.stubGlobal('fetch', vi.fn(async (input: string) => {
      const url = String(input).split('?')[0] as string;
      const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
      if (url === '/api/summary') {
        summaryGets += 1;
        return failing ? new Response('boom', { status: 500 }) : ok(summary(holding));
      }
      if (url === '/api/runtime') return ok({ takeOverRequest: null });
      if (url === '/api/jobs') return ok({ jobs: [] });
      return ok({});
    }));
  });

  it('refetches the summary every ~3s while visible, shows the new browser state, and keeps the old one when a refresh fails', async () => {
    const { container } = render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(summaryGets).toBe(1);
    expect(container.querySelector('[data-browser-queue]')).toBeNull();

    holding = 'send_message';
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(summaryGets).toBe(2);
    expect(container.querySelector('[data-browser-queue]')?.textContent).toContain('send_message');

    failing = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(3000); });
    expect(summaryGets).toBe(3);
    expect(container.querySelector('[data-browser-queue]')?.textContent).toContain('send_message');
  });

  it('does not refetch the summary while the tab is hidden', async () => {
    render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(summaryGets).toBe(1);
    act(() => { setVisibility('hidden'); });
    await act(async () => { await vi.advanceTimersByTimeAsync(12000); });
    expect(summaryGets).toBe(1);
    await act(async () => { setVisibility('visible'); await vi.advanceTimersByTimeAsync(0); });
    expect(summaryGets).toBe(2);
  });

  it('stops polling after unmount', async () => {
    const { unmount } = render(<App />);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    unmount();
    await act(async () => { await vi.advanceTimersByTimeAsync(12000); });
    expect(summaryGets).toBe(1);
  });
});

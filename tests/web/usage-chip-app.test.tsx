// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { cleanup, fireEvent, render, screen, waitFor } from '@testing-library/react';
import App from '@/App';

const summary = (usageToday: { tokensEst: number; costUsd: number } | null) => ({
  generatedAt: '2026-10-20T12:00:00.000Z', counts: { sent: 0, accepted: 0, pendingApprovals: 0 }, rungs: { pendingApprovals: 0, groups: [] },
  goals: { applied: { value: 0, goal: 0 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 0 } }, nextInterview: null, usageToday,
});

let fetches: string[];
beforeEach(() => {
  window.location.hash = '#/settings';
  fetches = [];
  vi.stubGlobal('ResizeObserver', class { observe(): void {} unobserve(): void {} disconnect(): void {} });
  vi.stubGlobal('fetch', vi.fn(async (input: string) => {
    const url = String(input).split('?')[0] as string;
    fetches.push(String(input));
    if (url === '/api/summary') return new Response(JSON.stringify(summary({ tokensEst: 12000, costUsd: 0.31 })), { status: 200 });
    if (url === '/api/runtime') return new Response('{"ok":true}', { status: 200 });
    return new Response('{}', { status: 404 });
  }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); window.location.hash = ''; });

describe('App usage chip', () => {
  it('shows today\'s usage from the summary and opens the Insights tab on click', async () => {
    render(<App />);
    fireEvent.click(await screen.findByRole('button', { name: '~12k tokens · $0.31 today' }));
    await waitFor(() => expect(window.location.hash).toBe('#/insights'));
    await waitFor(() => expect(fetches.some((f) => f.startsWith('/api/perf'))).toBe(true));
  });
});

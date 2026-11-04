// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, fireEvent, render, renderHook, screen } from '@testing-library/react';
import Shell from '@/components/Shell';
import { DISCONNECT_AFTER_FAILURES, useTakeOverRequest } from '@/lib/api';

afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

function shell(over: { takeOver?: Parameters<typeof Shell>[0]['takeOver']; disconnected?: boolean }) {
  return render(
    <Shell tab="board" onTab={() => {}} needCount={0} generatedAt={null} onRefresh={() => {}} theme="system" onTheme={() => {}} goals={null} nextInterview={null} {...over}>
      <p>body</p>
    </Shell>,
  );
}

describe('hand-over banner', () => {
  it('is pinned to the top and says what each answer does', () => {
    shell({ takeOver: { requestedAt: 'x', pending: false, error: null, onHandOver: () => {}, onKeep: () => {} } });
    const banner = screen.getByRole('alert');
    expect(banner.className).toContain('sticky');
    expect(banner.className).toContain('top-0');
    expect(banner.textContent).toContain('closes this session');
    expect(banner.textContent).toContain('stays on standby');
  });

  it('needs a second click to hand over, and Cancel backs out without handing over', () => {
    const onHandOver = vi.fn();
    shell({ takeOver: { requestedAt: 'x', pending: false, error: null, onHandOver, onKeep: () => {} } });
    fireEvent.click(screen.getByRole('button', { name: 'Hand over' }));
    expect(onHandOver).not.toHaveBeenCalled();
    expect(screen.getByRole('alert').textContent).toContain('ends this session');
    fireEvent.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onHandOver).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Hand over' }));
    fireEvent.click(screen.getByRole('button', { name: 'Yes, hand over' }));
    expect(onHandOver).toHaveBeenCalledTimes(1);
  });

  it('Keep this one answers immediately', () => {
    const onKeep = vi.fn();
    shell({ takeOver: { requestedAt: 'x', pending: false, error: null, onHandOver: () => {}, onKeep } });
    fireEvent.click(screen.getByRole('button', { name: 'Keep this one' }));
    expect(onKeep).toHaveBeenCalledTimes(1);
  });

  it('replaces itself with a disconnected notice once the server is gone, naming the hand-over when that was why', () => {
    shell({ disconnected: true, takeOver: { requestedAt: 'x', pending: false, handingOver: true, error: null, onHandOver: () => {}, onKeep: () => {} } });
    const banner = screen.getByRole('alert');
    expect(banner.textContent).toContain('Handed over');
    expect(screen.queryByRole('button', { name: 'Hand over' })).toBeNull();
    cleanup();
    shell({ disconnected: true });
    expect(screen.getByRole('alert').textContent).toContain('Disconnected from the MCP server');
  });
});

describe('useTakeOverRequest disconnect detection', () => {
  beforeEach(() => { vi.useFakeTimers(); });

  it('reports disconnected after consecutive failed polls, and recovers when one succeeds', async () => {
    let ok = false;
    vi.stubGlobal('fetch', vi.fn(async () => (ok ? new Response(JSON.stringify({ takeOverRequest: null }), { status: 200 }) : Promise.reject(new TypeError('network')))));
    const { result } = renderHook(() => useTakeOverRequest());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.disconnected).toBe(false); // one failed poll is a blip
    for (let i = 1; i < DISCONNECT_AFTER_FAILURES; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(result.current.disconnected).toBe(true);
    ok = true;
    await act(async () => { await vi.advanceTimersByTimeAsync(5_000); });
    expect(result.current.disconnected).toBe(false);
  });

  it('treats a non-OK answer as a failure too (the old code swallowed it)', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('gone', { status: 502 })));
    const { result } = renderHook(() => useTakeOverRequest());
    for (let i = 0; i < DISCONNECT_AFTER_FAILURES; i += 1) await act(async () => { await vi.advanceTimersByTimeAsync(i === 0 ? 0 : 5_000); });
    expect(result.current.disconnected).toBe(true);
  });
});

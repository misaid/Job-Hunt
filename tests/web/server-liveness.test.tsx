// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook } from '@testing-library/react';
import { DISCONNECT_AFTER_FAILURES, useServerLiveness } from '@/lib/api';

beforeEach(() => { vi.useFakeTimers(); });
afterEach(() => { cleanup(); vi.useRealTimers(); vi.unstubAllGlobals(); });

const flush = async (): Promise<void> => { await act(async () => { await vi.advanceTimersByTimeAsync(5_000); }); };

describe('useServerLiveness', () => {
  it('stays connected while /api/runtime answers', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}', { status: 200 })));
    const { result } = renderHook(() => useServerLiveness());
    await flush();
    expect(result.current.disconnected).toBe(false);
  });

  it('reports disconnected only after repeated failures, and recovers', async () => {
    let up = false;
    vi.stubGlobal('fetch', vi.fn(async () => { if (!up) throw new Error('down'); return new Response('{"ok":true}', { status: 200 }); }));
    const { result } = renderHook(() => useServerLiveness());
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    expect(result.current.disconnected).toBe(false); // one blip is not an outage
    for (let i = 1; i < DISCONNECT_AFTER_FAILURES; i++) await flush();
    expect(result.current.disconnected).toBe(true);
    up = true;
    await flush();
    expect(result.current.disconnected).toBe(false);
  });

  it('actionsAvailable is true until the first answer, and when the answer has no actions field', async () => {
    vi.stubGlobal('fetch', vi.fn(async () => new Response('{"ok":true}', { status: 200 })));
    const { result } = renderHook(() => useServerLiveness());
    expect(result.current.actionsAvailable).toBe(true);
    await flush();
    expect(result.current.actionsAvailable).toBe(true);
  });

  it('actionsAvailable follows the actions field of /api/runtime', async () => {
    let actions = false;
    vi.stubGlobal('fetch', vi.fn(async () => new Response(JSON.stringify({ ok: true, actions }), { status: 200 })));
    const { result } = renderHook(() => useServerLiveness());
    await flush();
    expect(result.current.actionsAvailable).toBe(false);
    actions = true;
    await flush();
    expect(result.current.actionsAvailable).toBe(true);
  });
});

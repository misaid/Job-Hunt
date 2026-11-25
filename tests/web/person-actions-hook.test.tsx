// @vitest-environment jsdom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { act, cleanup, renderHook, waitFor } from '@testing-library/react';
import { usePersonActions } from '@/lib/person-actions';

let calls: string[];
let reply: (url: string) => Response | Promise<Response>;
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status });

beforeEach(() => {
  calls = [];
  vi.stubGlobal('fetch', vi.fn(async (input: string) => { calls.push(String(input)); return reply(String(input)); }));
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); });

function setup() {
  const host = { reload: vi.fn(), changed: vi.fn(), toast: vi.fn() };
  const hook = renderHook(() => usePersonActions('per_1', host));
  return { host, hook };
}

describe('usePersonActions', () => {
  it('a DASHBOARD_READONLY answer flips the page to read-only and toasts it', async () => {
    reply = () => json(503, { error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' });
    const { host, hook } = setup();
    act(() => hook.result.current.onCheckReplies());
    await waitFor(() => expect(hook.result.current.readonly).toBe(true));
    expect(host.toast).toHaveBeenCalledWith(expect.stringContaining('view-only'), 'error');
    expect(host.reload).not.toHaveBeenCalled();
  });

  it('sets busy at once, and ignores a second action while one runs', async () => {
    let finish: () => void = () => {};
    reply = () => new Promise<Response>((resolve) => { finish = () => resolve(json(200, { newReply: false, messageCount: 0 })); });
    const { host, hook } = setup();
    act(() => { hook.result.current.onCheckReplies(); hook.result.current.onCheckAccepted(); });
    expect(hook.result.current.busy).toBe('replies');
    await expect(hook.result.current.onSaveNote('x')).rejects.toThrow();
    expect(calls).toEqual(['/api/person/per_1/check-replies']);
    await act(async () => { finish(); });
    await waitFor(() => expect(hook.result.current.busy).toBeNull());
    expect(host.toast).toHaveBeenCalledWith('No new replies');
    expect(host.reload).toHaveBeenCalledTimes(1);
    expect(host.changed).toHaveBeenCalledTimes(1);
  });

  it('a failed note save toasts the error and rejects so the editor stays open', async () => {
    reply = () => json(500, { error: 'disk is full' });
    const { host, hook } = setup();
    await act(async () => { await expect(hook.result.current.onSaveNote('x')).rejects.toThrow('disk is full'); });
    expect(host.toast).toHaveBeenCalledWith('disk is full', 'error');
    expect(host.reload).not.toHaveBeenCalled();
    expect(hook.result.current.busy).toBeNull();
  });

  it('snooze posts to /api/today/snooze, toasts when they are back and refetches the summary', async () => {
    reply = () => json(200, { until: new Date(Date.now() + 86_400_000).toISOString() });
    const { host, hook } = setup();
    act(() => hook.result.current.onSnooze(1));
    await waitFor(() => expect(host.toast).toHaveBeenCalledWith('Snoozed, back tomorrow'));
    expect(calls).toEqual(['/api/today/snooze']);
    expect(host.changed).toHaveBeenCalledTimes(1);
  });

  it('after a check answers read-only, snooze still posts', async () => {
    reply = (url) => url === '/api/today/snooze'
      ? json(200, { until: new Date(Date.now() + 86_400_000).toISOString() })
      : json(503, { error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' });
    const { host, hook } = setup();
    act(() => hook.result.current.onCheckReplies());
    await waitFor(() => expect(hook.result.current.readonly).toBe(true));
    act(() => hook.result.current.onSnooze(1));
    await waitFor(() => expect(host.toast).toHaveBeenCalledWith('Snoozed, back tomorrow'));
    expect(calls).toEqual(['/api/person/per_1/check-replies', '/api/today/snooze']);
  });

  it('after a check answers read-only, the note can still be saved and the POST is sent', async () => {
    reply = (url) => url.endsWith('/note') ? json(200, { personId: 'per_1', notes: 'x' }) : json(503, { error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' });
    const { host, hook } = setup();
    act(() => hook.result.current.onCheckReplies());
    await waitFor(() => expect(hook.result.current.readonly).toBe(true));
    await act(async () => { await hook.result.current.onSaveNote('x'); });
    expect(calls).toEqual(['/api/person/per_1/check-replies', '/api/person/per_1/note']);
    expect(host.reload).toHaveBeenCalledTimes(1);
  });

  it('after a check answers read-only, the checks do nothing more', async () => {
    reply = () => json(503, { error: 'start the MCP to use this', code: 'DASHBOARD_READONLY' });
    const { hook } = setup();
    act(() => hook.result.current.onCheckReplies());
    await waitFor(() => expect(hook.result.current.readonly).toBe(true));
    act(() => { hook.result.current.onCheckReplies(); hook.result.current.onCheckAccepted(); });
    expect(calls).toEqual(['/api/person/per_1/check-replies']);
  });

  it('Sync with LinkedIn reuses the check-replies action, shows the sync summary and refetches', async () => {
    reply = () => json(200, { newReply: false, messageCount: 5, sync: { anchored: true, gap: false, newMessages: 3, externalSends: 1, confirmedSends: 0, removed: 0 } });
    const { host, hook } = setup();
    act(() => hook.result.current.onSyncConversation());
    expect(hook.result.current.busy).toBe('sync');
    await waitFor(() => expect(host.toast).toHaveBeenCalledWith('Synced: 3 new messages, 1 sent outside the app'));
    expect(calls).toEqual(['/api/person/per_1/check-replies']);
    expect(host.reload).toHaveBeenCalledTimes(1);
    expect(host.changed).toHaveBeenCalledTimes(1);
    expect(hook.result.current.busy).toBeNull();
  });

  it('a refused sync is not toasted as success', async () => {
    reply = () => json(200, { newReply: false, messageCount: 5, sync: { refused: true, anchored: true, gap: false, newMessages: 3, externalSends: 0, confirmedSends: 0, removed: 0 } });
    const { host, hook } = setup();
    act(() => hook.result.current.onSyncConversation());
    await waitFor(() => expect(host.toast).toHaveBeenCalledWith('Could not sync with LinkedIn'));
  });
});

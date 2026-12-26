import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (...args: any[]) => void | Promise<void>;

interface Tab { id: number; windowId: number; url: string; active: boolean }
interface State {
  session: Record<string, unknown>;
  tabs: Tab[];
  created: Tab[];
  removed: number[];
  nextTabId: number;
  nextGroupId: number;
  posts: unknown[];
  nativeNames: string[];
  groupCalls: unknown[];
  groupUpdates: unknown[];
  groups: Array<{ id: number; windowId: number; title?: string; tabIds: number[] }>;
  attachCalls: unknown[];
  sendCalls: unknown[];
  ports: FakePort[];
  attachError?: Error;
  sendCommandError?: Error;
}

class FakePort {
  readonly messages: unknown[] = [];
  readonly onMessageListeners = new Set<Listener>();
  readonly onDisconnectListeners = new Set<Listener>();
  postMessage(msg: unknown): void { this.messages.push(msg); }
}

function freshState(): State {
  return {
    session: {}, tabs: [], created: [], removed: [], updated: [], nextTabId: 100, nextGroupId: 1,
    posts: [], nativeNames: [], groupCalls: [], groupUpdates: [], groups: [],
    attachCalls: [], sendCalls: [], ports: [],
  };
}

function fakeChrome(state: State) {
  const startup = new Set<Listener>();
  const installed = new Set<Listener>();
  const removedListeners = new Set<Listener>();
  const detached = new Set<Listener>();
  const debuggerEvents = new Set<Listener>();
  const messageListeners = new Set<Listener>();
  const groupQueries: unknown[] = [];

  const chrome = {
    runtime: {
      id: 'jobhunt-extension-id',
      getManifest: () => ({ version: '1.0.0' }),
      onStartup: { addListener: (fn: Listener) => startup.add(fn) },
      onInstalled: { addListener: (fn: Listener) => installed.add(fn) },
      onMessage: { addListener: (fn: Listener) => messageListeners.add(fn) },
      connectNative: (name: string) => {
        state.nativeNames.push(name);
        const port = new FakePort();
        state.ports.push(port);
        return {
          postMessage: (msg: unknown) => {
            port.postMessage(msg);
            state.posts.push(msg);
          },
          onMessage: { addListener: (fn: Listener) => port.onMessageListeners.add(fn) },
          onDisconnect: { addListener: (fn: Listener) => port.onDisconnectListeners.add(fn) },
        };
      },
    },
    storage: {
      session: {
        get: async (key: string) => ({ [key]: state.session[key] }),
        set: async (values: Record<string, unknown>) => { Object.assign(state.session, values); },
        remove: async (key: string) => { delete state.session[key]; },
      },
    },
    tabs: {
      query: async () => state.tabs.filter((tab) => tab.active).slice(0, 1),
      create: async (opts: { url: string; active: boolean }) => {
        const tab = { id: state.nextTabId++, windowId: 7, url: opts.url, active: opts.active };
        state.tabs.push(tab);
        state.created.push(tab);
        return tab;
      },
      get: async (id: number) => {
        const tab = state.tabs.find((candidate) => candidate.id === id);
        if (tab === undefined) throw new Error('no tab');
        return tab;
      },
      remove: async (id: number) => {
        state.removed.push(id);
        state.tabs = state.tabs.filter((tab) => tab.id !== id);
        await fire(removedListeners, id);
      },
      group: async (opts: { tabIds?: number[] }) => {
        state.groupCalls.push(opts);
        const id = state.nextGroupId++;
        state.groups.push({ id, windowId: 7, tabIds: opts.tabIds ?? [] });
        return id;
      },
      update: async (id: number, info: { url?: string }) => {
        const tab = state.tabs.find((candidate) => candidate.id === id);
        state.updated.push({ id, ...info });
        if (tab !== undefined && info.url !== undefined) tab.url = info.url;
        return tab;
      },
      onRemoved: { addListener: (fn: Listener) => removedListeners.add(fn) },
    },
    tabGroups: {
      query: async (opts: { windowId: number }) => {
        groupQueries.push(opts);
        return state.groups.filter((group) => group.windowId === opts.windowId);
      },
      update: async (id: number, info: { title?: string; color?: string }) => {
        const group = state.groups.find((candidate) => candidate.id === id);
        if (group !== undefined && info.title !== undefined) group.title = info.title;
        state.groupUpdates.push({ id, info });
      },
    },
    debugger: {
      attach: async (target: unknown, version: string) => {
        state.attachCalls.push({ target, version });
        if (state.attachError !== undefined) throw state.attachError;
      },
      sendCommand: async (target: unknown, method: string, params: unknown) => {
        state.sendCalls.push({ target, method, params });
        if (state.sendCommandError !== undefined) throw state.sendCommandError;
        return { result: 'ok' };
      },
      onDetach: { addListener: (fn: Listener) => detached.add(fn) },
      onEvent: { addListener: (fn: Listener) => debuggerEvents.add(fn) },
    },
  };

  return { chrome, startup, installed, detached, debuggerEvents, messageListeners, groupQueries };
}

async function fire(listeners: Set<Listener>, ...args: unknown[]): Promise<void> {
  await Promise.all([...listeners].map((fn) => fn(...args)));
}

async function load(): Promise<void> {
  await import(new URL('../../extension/background.js', import.meta.url).href);
}

function messagePort(state: State, msg: unknown, port = state.ports[0]!): Promise<void> {
  return fire(port.onMessageListeners, msg);
}

function requestStatus(fake: ReturnType<typeof fakeChrome>): Promise<any> {
  return new Promise((resolve) => {
    void fire(fake.messageListeners, { type: 'jobhunt:status' }, {}, resolve);
  });
}

function chunked(id: string, raw: string, parts = 3): unknown[] {
  const bytes = Buffer.from(raw, 'utf8');
  const size = Math.ceil(bytes.length / parts);
  const data = Array.from({ length: parts }, (_, i) => bytes.subarray(i * size, (i + 1) * size).toString('base64'));
  return data.map((piece, seq) => ({ __jobhuntChunk: { id, seq, total: parts, data: piece } }));
}

describe('background extension', () => {
  let state: State;
  let fake: ReturnType<typeof fakeChrome>;

  beforeEach(() => {
    vi.resetModules();
    vi.useRealTimers();
    state = freshState();
    fake = fakeChrome(state);
    vi.stubGlobal('chrome', fake.chrome);
  });
  afterEach(() => {
    vi.useRealTimers();
  });

  it('opens one LinkedIn tab, groups it as jobhunt, attaches the debugger and connects the native host', async () => {
    await load();
    await fire(fake.startup);
    const tab = state.created[0]!;
    expect(state.created).toHaveLength(1);
    expect(tab.url).toBe('https://www.linkedin.com/feed/');
    expect(state.groupCalls).toEqual([{ tabIds: [tab.id] }]);
    expect(state.groupUpdates).toEqual([{ id: 1, info: { title: 'jobhunt', color: 'grey' } }]);
    expect(fake.groupQueries).toEqual([{ windowId: tab.windowId }]);
    expect(state.attachCalls).toEqual([{ target: { tabId: tab.id }, version: '1.3' }]);
    expect(state.nativeNames).toEqual(['com.jobhunt.bridge']);
    expect(state.session['jobhunt.ownedTabId']).toBe(tab.id);
  });

  it('reports a ready status snapshot without secrets or state changes', async () => {
    await load();
    await fire(fake.startup);
    const beforeTabs = state.created.length;
    const response = await requestStatus(fake);

    expect(response).toEqual({
      ok: true,
      status: {
        nativeBridge: 'connecting',
        ownedTab: 'open',
        ownedTabId: state.created[0]!.id,
        debugger: 'attached',
        tabGroup: 'jobhunt',
        lastError: null,
        version: '1.0.0',
        summary: null,
      },
    });
    expect(state.created).toHaveLength(beforeTabs);
    expect(state.sendCalls).toEqual([]);
    expect(JSON.stringify(response)).not.toMatch(/token|allowedHosts|bearer/i);
  });

  it('returns a degraded status snapshot when Chrome status APIs fail', async () => {
    fake.chrome.storage.session.get = async () => { throw new Error('session storage unavailable'); };
    await load();
    const response = await requestStatus(fake);

    expect(response).toEqual({
      ok: true,
      status: {
        nativeBridge: 'connecting',
        ownedTab: 'missing',
        ownedTabId: null,
        debugger: 'detached',
        tabGroup: 'missing',
        lastError: 'session storage unavailable',
        version: '1.0.0',
        summary: null,
      },
    });
  });

  it('caches a summary pushed by the native host and includes it in status', async () => {
    const summary = {
      goals: {
        applied: { value: 2, goal: 5 },
        invites: { value: 5, goal: 5 },
        messages: { value: 0, goal: 0 },
      },
      needsAttention: 1,
      repliesWaiting: 3,
      browserQueue: { holding: 'Claude', waiting: 2 },
    };
    await load();
    await fire(fake.startup);

    await messagePort(state, { type: 'jobhunt:summary', summary });

    expect((await requestStatus(fake)).status.summary).toEqual(summary);
    expect(state.posts).toEqual([]);
    expect(JSON.stringify(summary)).not.toMatch(/token|bearer/i);
  });

  it('ignores a malformed summary push without disturbing the last good one', async () => {
    const summary = {
      goals: { applied: { value: 1, goal: 5 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 5 } },
      needsAttention: 0,
      repliesWaiting: 0,
      browserQueue: { holding: null, waiting: 0 },
    };
    await load();
    await fire(fake.startup);
    await messagePort(state, { type: 'jobhunt:summary', summary });

    await messagePort(state, { type: 'jobhunt:summary', summary: { goals: { applied: 'nope' } } });

    expect((await requestStatus(fake)).status.summary).toEqual(summary);
    expect(state.posts).toEqual([]);
  });

  it('clears the cached summary when the dashboard becomes unavailable', async () => {
    const summary = {
      goals: { applied: { value: 1, goal: 5 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 5 } },
      needsAttention: 0,
      repliesWaiting: 0,
      browserQueue: { holding: null, waiting: 0 },
    };
    await load();
    await fire(fake.startup);
    await messagePort(state, { type: 'jobhunt:summary', summary });
    expect((await requestStatus(fake)).status.summary).toEqual(summary);

    await messagePort(state, { type: 'jobhunt:summary', summary: null });

    expect((await requestStatus(fake)).status.summary).toBeNull();
  });

  it('reports the native bridge connected after a valid summary push without a CDP command', async () => {
    await load();
    await fire(fake.startup);
    expect((await requestStatus(fake)).status).toMatchObject({ nativeBridge: 'connecting' });

    await messagePort(state, {
      type: 'jobhunt:summary',
      summary: {
        goals: { applied: { value: 1, goal: 5 }, invites: { value: 0, goal: 0 }, messages: { value: 0, goal: 5 } },
        needsAttention: 0,
        repliesWaiting: 0,
        browserQueue: { holding: null, waiting: 0 },
      },
    });

    expect(state.sendCalls).toEqual([]);
    expect((await requestStatus(fake)).status).toMatchObject({ nativeBridge: 'connected', lastError: null });
  });

  it('does not report an attached debugger when attach fails for a real reason', async () => {
    state.attachError = new Error('Cannot attach debugger: permission denied');
    await load();
    await fire(fake.startup);
    const response = await requestStatus(fake);

    expect(response.status).toMatchObject({ ownedTab: 'open', debugger: 'detached' });
    expect(response.status.lastError).toContain('permission denied');
  });

  it('accepts an already-attached debugger only after a command probe succeeds', async () => {
    state.attachError = new Error('Another debugger is already attached to the tab with id: 100');
    await load();
    await fire(fake.startup);
    const response = await requestStatus(fake);

    expect(state.sendCalls).toEqual([{ target: { tabId: state.created[0]!.id }, method: 'Runtime.evaluate', params: { expression: '1' } }]);
    expect(response.status).toMatchObject({ debugger: 'attached', lastError: null });
  });

  it('reports a reconnecting native bridge with a sanitized error after disconnect', async () => {
    vi.useFakeTimers();
    await load();
    await fire(fake.startup);
    await fire(state.ports[0]!.onDisconnectListeners);
    const response = await requestStatus(fake);

    expect(response).toMatchObject({
      ok: true,
      status: {
        nativeBridge: 'reconnecting',
        lastError: 'Native host disconnected; retrying…',
      },
    });
    expect(JSON.stringify(response)).not.toMatch(/token|allowedHosts|bearer/i);
  });

  it('restores the persisted tab after a service worker restart without opening another', async () => {
    await load();
    await fire(fake.startup);
    const tab = state.created[0]!;

    vi.resetModules();
    const restarted = fakeChrome(state);
    vi.stubGlobal('chrome', restarted.chrome);
    await load();
    const restartedPort = state.ports[1]!;
    await messagePort(state, { id: 'restored', method: 'Runtime.evaluate', params: { expression: '1' } }, restartedPort);

    expect(state.created).toHaveLength(1);
    expect(state.sendCalls).toEqual([{ target: { tabId: tab.id }, method: 'Runtime.evaluate', params: { expression: '1' } }]);
    expect(restartedPort.messages).toEqual([{ id: 'restored', result: { result: 'ok' } }]);
    expect(state.ports[0]!.messages).toEqual([]);
  });

  it('serializes concurrent initialization and replies to the captured port', async () => {
    await load();
    const port = state.ports[0]!;
    await Promise.all([
      messagePort(state, { id: 'a', method: 'Runtime.evaluate', params: { expression: '1' } }, port),
      messagePort(state, { id: 'b', method: 'Page.navigate', params: { url: 'https://www.linkedin.com/feed/' } }, port),
    ]);
    expect(state.created).toHaveLength(1);
    expect(port.messages.map((msg) => (msg as { id: string }).id)).toEqual(['a', 'b']);
    expect(state.posts.map((msg) => (msg as { id: string }).id)).toEqual(['a', 'b']);
  });

  it('uses the port that received a message after the native port reconnects', async () => {
    vi.useFakeTimers();
    await load();
    const first = state.ports[0]!;
    await fire(first.onDisconnectListeners);
    await vi.advanceTimersByTimeAsync(500);
    const second = state.ports[1]!;
    expect(state.ports).toHaveLength(2);
    await messagePort(state, { id: 'new', method: 'Runtime.evaluate', params: {} }, second);
    expect(second.messages).toEqual([{ id: 'new', result: { result: 'ok' } }]);
    expect(first.messages).toEqual([]);
  });

  it('forwards debugger CDP events through chrome.debugger.onEvent to the native port', async () => {
    await load();
    await fire(fake.debuggerEvents, { tabId: state.created[0]?.id ?? 100 }, 'Page.frameNavigated', { frameId: 'f' });
    expect(state.posts).toEqual([{ method: 'Page.frameNavigated', params: { frameId: 'f' } }]);
  });

  it('reassembles chunked CDP responses and ignores partial chunks', async () => {
    await load();
    const raw = JSON.stringify({ id: 'big', method: 'Runtime.evaluate', params: { expression: 'x'.repeat(10_000) } });
    await messagePort(state, { __jobhuntChunk: { id: 'partial', seq: 0, total: 2, data: 'YQ==' } });
    for (const chunk of chunked('big', raw)) await messagePort(state, chunk);
    const request = JSON.parse(raw) as { id: string; method: string; params: unknown };
    expect(state.sendCalls).toEqual([{ target: { tabId: 100 }, method: request.method, params: request.params }]);
    expect(state.posts).toEqual([{ id: 'big', result: { result: 'ok' } }]);
  });

  it('discards partial chunks when the native port disconnects before reassembly', async () => {
    vi.useFakeTimers();
    await load();
    const first = state.ports[0]!;
    const raw = JSON.stringify({ id: 'cdp-1', method: 'Runtime.evaluate', params: { expression: 'stale' } });
    const parts = chunked('cdp-1', raw, 2);
    await messagePort(state, parts[0], first);

    await fire(first.onDisconnectListeners);
    await vi.advanceTimersByTimeAsync(500);
    const second = state.ports[1]!;
    await messagePort(state, parts[1], second);

    expect(state.sendCalls).toEqual([]);
    expect(second.messages).toEqual([]);
  });

  it('drops a partial chunk when a later piece disagrees about its total', async () => {
    await load();
    const raw = JSON.stringify({ id: 'mixed', method: 'Runtime.evaluate', params: { expression: '1' } });
    const parts = chunked('mixed', raw, 2);
    await messagePort(state, parts[0]);
    await messagePort(state, { __jobhuntChunk: { id: 'mixed', seq: 0, total: 3, data: 'YQ==' } });
    await messagePort(state, parts[1]);

    expect(state.sendCalls).toEqual([]);
  });

  it('bounds retained partial chunks so an old orphan cannot complete later', async () => {
    await load();
    const raw = JSON.stringify({ id: 'orphan-0', method: 'Runtime.evaluate', params: { expression: '1' } });
    const parts = chunked('orphan-0', raw, 2) as Array<{
      __jobhuntChunk: { id: string; seq: number; total: number; data: string };
    }>;
    for (let index = 0; index < 80; index += 1) {
      await messagePort(state, { __jobhuntChunk: { ...parts[0]!.__jobhuntChunk, id: `orphan-${index}` } });
    }
    await messagePort(state, parts[1]);

    expect(state.sendCalls).toEqual([]);
  });

  it('drops partial chunks that age out before the remaining pieces arrive', async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-01-01T00:00:00.000Z'));
    await load();
    const raw = JSON.stringify({ id: 'aged', method: 'Runtime.evaluate', params: { expression: '1' } });
    const parts = chunked('aged', raw, 2);
    await messagePort(state, parts[0]);

    vi.setSystemTime(new Date('2026-01-01T00:02:00.000Z'));
    await messagePort(state, parts[1]);

    expect(state.sendCalls).toEqual([]);
  });

  it('closes and reopens the tab when the user cancels debugger attachment', async () => {
    await load();
    await fire(fake.startup);
    const first = state.created[0]!;
    await fire(fake.detached, { tabId: first.id }, 'canceled_by_user');
    expect(state.removed).toEqual([first.id]);
    expect(state.created).toHaveLength(2);
    expect(state.attachCalls).toHaveLength(2);
    expect(state.session['jobhunt.ownedTabId']).toBe(state.created[1]!.id);
  });

  it('reattaches for detach reasons other than user cancellation', async () => {
    await load();
    await fire(fake.startup);
    const first = state.created[0]!;
    await fire(fake.detached, { tabId: first.id }, 'other_client');
    expect(state.removed).toEqual([]);
    expect(state.created).toHaveLength(1);
    expect(state.attachCalls).toHaveLength(2);
  });

  describe('apply relay', () => {
    const contentSender = { id: 'jobhunt-extension-id', tab: { id: 5 } };

    function askApply(message: unknown, sender: unknown = contentSender): { reply: Promise<any>; returned: Promise<unknown[]> } {
      let resolveReply!: (value: any) => void;
      const reply = new Promise<any>((resolve) => { resolveReply = resolve; });
      const returned = Promise.all([...fake.messageListeners].map((fn) => fn(message, sender, resolveReply)));
      return { reply, returned };
    }

    function applyFrames(): any[] {
      return state.posts.filter((p) => (p as { type?: string }).type === 'jobhunt:apply');
    }

    it('maps an op to a fixed method and path and posts the frame on the native port', async () => {
      await load();
      const { reply, returned } = askApply({ type: 'jobhunt:apply', op: 'context', query: { jobId: 'a b', url: 'https://x.test/p?q=*' } });
      expect(await returned).toEqual([true]);
      const [frame] = applyFrames();
      expect(frame).toMatchObject({ type: 'jobhunt:apply', method: 'GET' });
      expect(typeof frame.id).toBe('string');
      expect(frame.path).toBe('/api/apply/context?jobId=a+b&url=https%3A%2F%2Fx.test%2Fp%3Fq%3D%2A');
      expect(frame).not.toHaveProperty('body');
      await messagePort(state, { type: 'jobhunt:apply-result', id: frame.id, status: 200, body: { profile: null } });
      expect(await reply).toEqual({ ok: true, status: 200, body: { profile: null } });
    });

    it.each([
      ['application', 'POST', '/api/apply/application'],
      ['enqueue', 'POST', '/api/apply/drafts/enqueue'],
      ['drafts', 'GET', '/api/apply/drafts'],
      ['accept', 'POST', '/api/apply/drafts/accept'],
      ['reject', 'POST', '/api/apply/drafts/reject'],
      ['artifact', 'GET', '/api/apply/artifact'],
      ['context', 'GET', '/api/apply/context'],
      ['queue', 'GET', '/api/apply/queue'],
      ['queueDone', 'POST', '/api/apply/queue/done'],
    ])('relays op %s as %s %s', async (op, method, apiPath) => {
      await load();
      const body = method === 'POST' ? { id: 'x' } : undefined;
      askApply({ type: 'jobhunt:apply', op, ...(body ? { body } : {}) });
      const [frame] = applyFrames();
      expect(frame).toMatchObject({ method, path: apiPath, ...(body ? { body } : {}) });
    });

    it('refuses a sender that is not a content script of this extension', async () => {
      await load();
      for (const sender of [{ id: 'jobhunt-extension-id' }, { id: 'other-extension', tab: { id: 1 } }, {}, null]) {
        const { reply, returned } = askApply({ type: 'jobhunt:apply', op: 'context' }, sender);
        expect(await returned).toEqual([false]);
        expect(await reply).toEqual({ ok: false, error: { message: 'forbidden' } });
      }
      expect(applyFrames()).toEqual([]);
    });

    it('refuses unknown ops, raw paths, bad queries and bad bodies without posting anything', async () => {
      await load();
      const bad: Array<[unknown, string]> = [
        [{ type: 'jobhunt:apply', op: 'nope' }, 'unknown op'],
        [{ type: 'jobhunt:apply', op: '__proto__' }, 'unknown op'],
        [{ type: 'jobhunt:apply', op: 'constructor' }, 'unknown op'],
        [{ type: 'jobhunt:apply', path: '/api/apply/context' }, 'unknown op'],
        [{ type: 'jobhunt:apply', op: 'context', query: { n: 1 } }, 'invalid query'],
        [{ type: 'jobhunt:apply', op: 'context', query: 'jobId=1' }, 'invalid query'],
        [{ type: 'jobhunt:apply', op: 'context', query: { big: 'x'.repeat(3_000) } }, 'query too large'],
        [{ type: 'jobhunt:apply', op: 'application', body: [1] }, 'invalid body'],
        [{ type: 'jobhunt:apply', op: 'application', body: 'text' }, 'invalid body'],
        [{ type: 'jobhunt:apply', op: 'application', body: { text: 'x'.repeat(210_000) } }, 'body too large'],
        // The panel never writes the Apply Profile, so there is no relay for it.
        [{ type: 'jobhunt:apply', op: 'profile', body: { fullName: 'x' } }, 'unknown op'],
      ];
      for (const [message, expected] of bad) {
        const { reply, returned } = askApply(message);
        expect(await returned).toEqual([false]);
        expect(await reply).toEqual({ ok: false, error: { message: expected } });
      }
      expect(applyFrames()).toEqual([]);
    });

    it('replies not connected when there is no native port', async () => {
      vi.useFakeTimers();
      await load();
      await fire(state.ports[0]!.onDisconnectListeners);
      const { reply, returned } = askApply({ type: 'jobhunt:apply', op: 'context' });
      expect(await returned).toEqual([false]);
      expect(await reply).toEqual({ ok: false, error: { message: 'native bridge not connected' } });
    });

    it('resolves each concurrent call with its own result by id', async () => {
      await load();
      const first = askApply({ type: 'jobhunt:apply', op: 'context' });
      const second = askApply({ type: 'jobhunt:apply', op: 'drafts' });
      const [a, b] = applyFrames();
      expect(a.id).not.toBe(b.id);
      await messagePort(state, { type: 'jobhunt:apply-result', id: b.id, status: 200, body: [] });
      await messagePort(state, { type: 'jobhunt:apply-result', id: a.id, status: 404, body: { error: 'x' } });
      expect(await second.reply).toEqual({ ok: true, status: 200, body: [] });
      expect(await first.reply).toEqual({ ok: true, status: 404, body: { error: 'x' } });
    });

    it('turns status 0 and host errors into ok:false without leaking a body', async () => {
      await load();
      const down = askApply({ type: 'jobhunt:apply', op: 'context' });
      await messagePort(state, { type: 'jobhunt:apply-result', id: applyFrames()[0].id, status: 0, body: { secret: 's' }, error: 'dashboard unreachable' });
      expect(await down.reply).toEqual({ ok: false, error: { message: 'dashboard unreachable' } });

      const invalid = askApply({ type: 'jobhunt:apply', op: 'drafts' });
      await messagePort(state, { type: 'jobhunt:apply-result', id: applyFrames()[1].id, status: 400, body: null, error: 'invalid path' });
      expect(await invalid.reply).toEqual({ ok: false, error: { message: 'invalid path' } });
      expect((await requestStatus(fake)).status.lastError).toBeNull();
    });

    it('resolves from a chunked result and ignores results nobody is waiting for', async () => {
      await load();
      const call = askApply({ type: 'jobhunt:apply', op: 'artifact', query: { dir: 'd', file: 'resume.pdf' } });
      const id = applyFrames()[0].id as string;
      const body = { base64: 'z'.repeat(50_000) };
      await messagePort(state, { type: 'jobhunt:apply-result', id: 'stranger', status: 200, body: null });
      for (const part of chunked(id, JSON.stringify({ type: 'jobhunt:apply-result', id, status: 200, body }))) await messagePort(state, part);
      expect(await call.reply).toEqual({ ok: true, status: 200, body });
      // An apply result is never treated as a CDP envelope.
      expect(state.sendCalls).toEqual([]);
      expect(state.posts.filter((p) => (p as { error?: unknown }).error !== undefined)).toEqual([]);
    });

    it('fails pending calls when the native port disconnects', async () => {
      vi.useFakeTimers();
      await load();
      const call = askApply({ type: 'jobhunt:apply', op: 'context' });
      await fire(state.ports[0]!.onDisconnectListeners);
      expect(await call.reply).toEqual({ ok: false, error: { message: 'native host disconnected' } });
    });

    it('times out a call after 20 seconds and ignores a late result', async () => {
      vi.useFakeTimers();
      await load();
      const call = askApply({ type: 'jobhunt:apply', op: 'context' });
      const id = applyFrames()[0].id as string;
      await vi.advanceTimersByTimeAsync(20_000);
      expect(await call.reply).toEqual({ ok: false, error: { message: 'timeout' } });
      await messagePort(state, { type: 'jobhunt:apply-result', id, status: 200, body: {} });
    });

    describe('queue-open', () => {
      const ask = (sender: unknown = contentSender, message: unknown = { type: 'jobhunt:queue-open', url: 'https://boards.greenhouse.io/a/jobs/1/confirmation' }) => {
        let resolveReply!: (value: any) => void;
        const reply = new Promise<any>((resolve) => { resolveReply = resolve; });
        const returned = Promise.all([...fake.messageListeners].map((fn) => fn(message, sender, resolveReply)));
        return { reply, returned };
      };
      const answerQueue = async (body: unknown) => {
        await vi.waitFor(() => expect(applyFrames()).toHaveLength(1));
        await messagePort(state, { type: 'jobhunt:apply-result', id: applyFrames()[0].id, status: 200, body });
      };

      it('opens the queue head the service names in the asking tab and never takes an address from the page', async () => {
        await load();
        const call = ask();
        await answerQueue({ count: 2, next: { company: 'Acme', title: 'Dev', applyUrl: 'https://jobs.lever.co/acme/1' } });
        expect(await call.reply).toMatchObject({ ok: true, opened: true, job: { company: 'Acme', title: 'Dev' } });
        expect(state.updated).toEqual([{ id: 5, url: 'https://jobs.lever.co/acme/1' }]);
        expect(applyFrames()[0].path).toBe('/api/apply/queue?url=https%3A%2F%2Fboards.greenhouse.io%2Fa%2Fjobs%2F1%2Fconfirmation');
        expect(applyFrames()[0].method).toBe('GET');
      });

      it('opens nothing for an empty queue or a non-http address', async () => {
        await load();
        const empty = ask();
        await answerQueue({ count: 0, next: null });
        expect(await empty.reply).toMatchObject({ ok: true, opened: false });
        const bad = ask();
        await vi.waitFor(() => expect(applyFrames()).toHaveLength(2));
        await messagePort(state, { type: 'jobhunt:apply-result', id: applyFrames()[1].id, status: 200, body: { count: 1, next: { company: 'X', title: 'Y', applyUrl: 'javascript:alert(1)' } } });
        expect(await bad.reply).toMatchObject({ ok: false });
        expect(state.updated).toEqual([]);
      });

      it('reports a service error instead of an empty queue', async () => {
        await load();
        const call = ask();
        await vi.waitFor(() => expect(applyFrames()).toHaveLength(1));
        await messagePort(state, { type: 'jobhunt:apply-result', id: applyFrames()[0].id, status: 500, body: { error: 'down' } });
        expect(await call.reply).toMatchObject({ ok: false });
        expect(state.updated).toEqual([]);
      });

      it('refuses a sender that is not a content script of this extension', async () => {
        await load();
        for (const sender of [{ id: 'jobhunt-extension-id' }, { id: 'other', tab: { id: 1 } }, {}]) {
          const call = ask(sender);
          expect(await call.reply).toEqual({ ok: false, error: { message: 'forbidden' } });
        }
        expect(applyFrames()).toEqual([]);
        expect(state.updated).toEqual([]);
      });
    });

    it('keeps jobhunt:status working beside the relay', async () => {
      await load();
      askApply({ type: 'jobhunt:apply', op: 'context' });
      const status = await requestStatus(fake);
      expect(status.ok).toBe(true);
      expect(JSON.stringify(status)).not.toMatch(/token|jobhunt:apply/i);
    });
  });

  it('rejects invalid envelopes without sending them to the debugger', async () => {
    await load();
    await messagePort(state, { id: 7, method: 'Runtime.evaluate', params: {} });
    await messagePort(state, { id: 'bad', method: 42, params: {} });
    expect(state.sendCalls).toEqual([]);
    expect(state.posts).toHaveLength(2);
    for (const post of state.posts) {
      expect((post as { error: { message: string } }).error.message).toBeTruthy();
    }
  });
});

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

type Listener = (...args: any[]) => void | Promise<void>;

function fakeChrome() {
  const startup = new Set<Listener>();
  const installed = new Set<Listener>();
  const removed = new Set<Listener>();
  const detached = new Set<Listener>();
  const portMessages = new Set<Listener>();
  const posts: unknown[] = [];
  const nativeNames: string[] = [];
  const created: Array<{ id: number; windowId: number; url: string; active: boolean }> = [];
  const groupCalls: unknown[] = [];
  const groupUpdates: unknown[] = [];
  const attachCalls: unknown[] = [];
  const sendCalls: unknown[] = [];
  let nextTabId = 100;
  let nextGroupId = 1;

  const chrome = {
    runtime: {
      onStartup: { addListener: (fn: Listener) => startup.add(fn) },
      onInstalled: { addListener: (fn: Listener) => installed.add(fn) },
      connectNative: (name: string) => {
        nativeNames.push(name);
        return {
          postMessage: (msg: unknown) => posts.push(msg),
          onMessage: { addListener: (fn: Listener) => portMessages.add(fn) },
          onDisconnect: { addListener: (_fn: Listener) => undefined },
        };
      },
    },
    tabs: {
      query: async () => [],
      create: async (opts: { url: string; active: boolean }) => {
        const tab = { id: nextTabId++, windowId: 1, url: opts.url, active: opts.active };
        created.push(tab);
        return [tab];
      },
      get: async (id: number) => {
        if (!created.some((tab) => tab.id === id)) throw new Error('no tab');
        return { id };
      },
      group: async (opts: unknown) => {
        groupCalls.push(opts);
        return nextGroupId++;
      },
      onRemoved: { addListener: (fn: Listener) => removed.add(fn) },
    },
    tabGroups: {
      query: async () => [],
      update: async (id: number, info: unknown) => groupUpdates.push({ id, info }),
    },
    debugger: {
      attach: async (target: unknown, version: string) => attachCalls.push({ target, version }),
      sendCommand: async (target: unknown, method: string, params: unknown) => {
        sendCalls.push({ target, method, params });
        return { result: 'ok' };
      },
      onDetach: { addListener: (fn: Listener) => detached.add(fn) },
    },
  };

  return {
    chrome, startup, installed, removed, detached, portMessages, posts, nativeNames,
    created, groupCalls, groupUpdates, attachCalls, sendCalls,
  };
}

async function fire(listeners: Set<Listener>, ...args: unknown[]): Promise<void> {
  await Promise.all([...listeners].map((fn) => fn(...args)));
}

describe('background extension', () => {
  let fake: ReturnType<typeof fakeChrome>;

  beforeEach(() => {
    vi.resetModules();
    fake = fakeChrome();
    vi.stubGlobal('chrome', fake.chrome);
  });
  afterEach(() => vi.unstubAllGlobals());

  async function load(): Promise<void> {
    await import(new URL('../../extension/background.js', import.meta.url).href);
    await fire(fake.startup);
  }

  it('opens one LinkedIn tab, groups it as jobhunt, attaches the debugger and connects the native host', async () => {
    await load();
    const tab = fake.created[0]!;
    expect(fake.created).toHaveLength(1);
    expect(tab.url).toBe('https://www.linkedin.com/feed/');
    expect(fake.groupCalls).toEqual([{ tabIds: [tab.id] }]);
    expect(fake.groupUpdates).toEqual([{ id: 1, info: { title: 'jobhunt', color: 'grey' } }]);
    expect(fake.attachCalls).toEqual([{ target: { tabId: tab.id }, version: '1.3' }]);
    expect(fake.nativeNames).toEqual(['com.jobhunt.bridge']);
  });

  it('forwards a native CDP envelope to the debugger and posts the correlated result', async () => {
    await load();
    const tab = fake.created[0]!;
    await fire(fake.portMessages, { id: 'x', method: 'Runtime.evaluate', params: { expression: '1' } });
    expect(fake.sendCalls).toEqual([{ target: { tabId: tab.id }, method: 'Runtime.evaluate', params: { expression: '1' } }]);
    expect(fake.posts).toEqual([{ id: 'x', result: { result: 'ok' } }]);
  });

  it('reopens and reattaches when the owned tab is removed', async () => {
    await load();
    const first = fake.created[0]!;
    await fire(fake.removed, first.id);
    const second = fake.created[1]!;
    expect(second.id).not.toBe(first.id);
    expect(fake.attachCalls).toHaveLength(2);
  });

  it('reattaches when DevTools takes over the debugger', async () => {
    await load();
    const tab = fake.created[0]!;
    await fire(fake.detached, { tabId: tab.id });
    expect(fake.attachCalls).toHaveLength(2);
  });
});

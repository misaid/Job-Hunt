import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activate } from '../../src/runtime/activate.js';
import { buildStandbyDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import { resetRuntimeForTests, runtime } from '../../src/runtime/runtime.js';
import { runServe, type ServeHooks } from '../../src/serve-main.js';
import type { CdpChannel, CdpRequest, CdpResponse } from '../../src/browser/extension/transport.js';
import type { ExtensionBridge } from '../../src/http/extension-route.js';
import { useTempDir } from '../helpers/temp.js';

const tmp = useTempDir();
beforeEach(() => {
  resetRuntimeForTests();
});
afterEach(async () => {
  await runtime.releaseLock();
  resetRuntimeForTests();
});

class ReadyChannel implements CdpChannel {
  private handler: ((msg: CdpResponse) => void) | null = null;
  private url = 'https://www.linkedin.com/feed/';

  onResponse(cb: (msg: CdpResponse) => void): () => void {
    this.handler = cb;
    return () => { this.handler = null; };
  }

  send(msg: CdpRequest): void {
    if (msg.method === 'Page.navigate') this.url = String(msg.params?.url);
    const expression = String(msg.params?.expression ?? '');
    if (msg.method === 'Network.getCookies') {
      Promise.resolve().then(() => this.handler?.({
        id: msg.id,
        result: { cookies: [{ name: 'li_at', value: 'x'.repeat(120), domain: '.linkedin.com', path: '/' }] },
      }));
      return;
    }
    const value = expression.includes('__jobhuntQuery.url()')
      ? this.url
      : expression.includes('document.readyState') || expression.includes('setTimeout')
        ? true
        : undefined;
    Promise.resolve().then(() => this.handler?.({ id: msg.id, result: { result: { value } } }));
  }
}

function stubBridge(): ExtensionBridge {
  return Object.assign(new ReadyChannel(), { listen() {}, close() {} });
}

describe('activate with the extension browser', () => {
  it('builds the browser over the injected CDP bridge', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: tmp.dir }));
    await activate(deps, {
      extensionBridge: stubBridge(),
      startDashboard: async () => ({ url: 'http://127.0.0.1:1/?t=x', close: async () => undefined }),
    });
    await expect(deps.browser.isReady()).resolves.toMatchObject({ ready: true });
    expect(runtime.mode()).toBe('active');
  });
});

describe('serve entrypoint', () => {
  it('creates one bridge and injects it into both activation and the HTTP route', async () => {
    let activateOpts: Parameters<typeof activate>[1] | undefined;
    let httpOpts: Parameters<NonNullable<ServeHooks['startHttp']>>[0] | undefined;
    const release = vi.fn();
    const h: ServeHooks = {
      config: loadConfig({ LINKEDIN_MCP_DATA_DIR: tmp.dir }),
      installSignals: false,
      acquire: async () => ({ status: 'acquired', lock: { release, touch() {}, setBusy() {}, setDashboardUrl() {} } }),
      activate: async (_deps, opts) => { activateOpts = opts; },
      startHttp: async (opts) => {
        httpOpts = opts;
        if (!opts.extensionBridge) throw new Error('missing extension bridge');
        return { url: 'http://127.0.0.1:1/mcp', port: 1, extensionBridge: opts.extensionBridge, close: async () => undefined };
      },
      startScheduler: () => () => undefined,
      drainBrowser: async () => undefined,
      stopDashboard: async () => undefined,
      exit: vi.fn(),
      log: vi.fn(),
    };
    await runServe(h);
    expect(activateOpts?.extensionBridge).toBeDefined();
    expect(httpOpts?.extensionBridge).toBe(activateOpts?.extensionBridge);
    expect(typeof activateOpts?.extensionBridge?.send).toBe('function');
  });
});

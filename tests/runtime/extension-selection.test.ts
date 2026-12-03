import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { activate, browserKind, resetLegacyHeadlessWarning } from '../../src/runtime/activate.js';
import { buildStandbyDeps } from '../../src/deps.js';
import { loadConfig } from '../../src/config.js';
import { resetRuntimeForTests, runtime } from '../../src/runtime/runtime.js';
import { runServe, type ServeHooks } from '../../src/serve-main.js';
import { main as stdioMain } from '../../src/stdio-main.js';
import type { CdpChannel, CdpRequest, CdpResponse } from '../../src/browser/extension/transport.js';
import type { ExtensionBridge } from '../../src/http/extension-route.js';

let dir: string;
let savedBrowser: string | undefined;
beforeEach(() => {
  resetRuntimeForTests();
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-extension-selection-'));
  savedBrowser = process.env.JOBHUNT_BROWSER;
  delete process.env.JOBHUNT_BROWSER;
});
afterEach(async () => {
  await runtime.releaseLock();
  resetRuntimeForTests();
  resetLegacyHeadlessWarning();
  vi.restoreAllMocks();
  if (savedBrowser === undefined) delete process.env.JOBHUNT_BROWSER;
  else process.env.JOBHUNT_BROWSER = savedBrowser;
  fs.rmSync(dir, { recursive: true, force: true });
});

const fakeSession = () => ({ close: vi.fn(async () => undefined), page: {}, context: {} }) as never;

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

describe('browserKind', () => {
  it('defaults serve to the extension bridge and stdio to the deprecated headless fallback', () => {
    expect(browserKind('serve')).toBe('extension');
    expect(browserKind('stdio')).toBe('headless');
  });

  it('selects extension only on the exact lowercase value', () => {
    process.env.JOBHUNT_BROWSER = 'extension';
    expect(browserKind('serve')).toBe('extension');
    expect(browserKind('stdio')).toBe('extension');
    process.env.JOBHUNT_BROWSER = 'Extension';
    expect(browserKind('serve')).toBe('headless');
  });

  it('keeps headless and chromium as explicit deprecated fallbacks and warns once', () => {
    const write = vi.spyOn(process.stderr, 'write').mockImplementation(() => true);
    resetLegacyHeadlessWarning();
    process.env.JOBHUNT_BROWSER = 'headless';
    expect(browserKind('serve')).toBe('headless');
    process.env.JOBHUNT_BROWSER = 'chromium';
    expect(browserKind('serve')).toBe('headless');
    expect(write).toHaveBeenCalledTimes(1);
    expect(write.mock.calls[0]?.[0]).toMatch(/deprecated/i);
  });
});

describe('activate with the extension browser', () => {
  it('uses the injected CDP bridge without launching a Chromium session', async () => {
    process.env.JOBHUNT_BROWSER = 'extension';
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    const launch = vi.fn(async () => fakeSession());
    await activate(deps, {
      launch,
      extensionBridge: stubBridge(),
      startDashboard: async () => ({ url: 'http://127.0.0.1:1/?t=x', close: async () => undefined }),
    });
    expect(launch).not.toHaveBeenCalled();
    expect((deps as { session?: unknown }).session).toBeUndefined();
    await expect(deps.browser.isReady()).resolves.toMatchObject({ ready: true });
    expect(runtime.mode()).toBe('active');
  });

  it('refuses to activate the extension runtime without a bridge', async () => {
    process.env.JOBHUNT_BROWSER = 'extension';
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    await expect(activate(deps, { launch: async () => fakeSession() })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(fs.existsSync(path.join(dir, 'mcp.lock'))).toBe(false);
  });

  it('uses the extension bridge by default when the serve channel is available', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    const launch = vi.fn(async () => fakeSession());
    await activate(deps, {
      launch,
      extensionBridge: stubBridge(),
      startDashboard: async () => ({ url: 'http://127.0.0.1:1/?t=x', close: async () => undefined }),
    });
    expect(launch).not.toHaveBeenCalled();
    await expect(deps.browser.isReady()).resolves.toMatchObject({ ready: true });
  });

  it('keeps the headless browser as the fallback when no bridge is available', async () => {
    const deps = buildStandbyDeps(loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }));
    const session = fakeSession();
    const launch = vi.fn(async () => session);
    await activate(deps, { launch, startDashboard: async () => ({ url: 'http://127.0.0.1:1/?t=x', close: async () => undefined }) });
    expect(launch).toHaveBeenCalledTimes(1);
    expect((deps as { session?: unknown }).session).toBe(session);
  });
});

describe('serve and stdio entrypoints', () => {
  it('creates one bridge and injects it into both activation and the HTTP route', async () => {
    let activateOpts: Parameters<typeof activate>[1] | undefined;
    let httpOpts: Parameters<NonNullable<ServeHooks['startHttp']>>[0] | undefined;
    const release = vi.fn();
    const h: ServeHooks = {
      config: loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }),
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

  it('refuses extension mode in the stdio entrypoint before starting anything', async () => {
    process.env.JOBHUNT_BROWSER = 'extension';
    await expect(stdioMain({ config: loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }) })).rejects.toMatchObject({ code: 'INVALID_INPUT' });
    expect(fs.existsSync(path.join(dir, 'mcp.lock'))).toBe(false);
  });
});

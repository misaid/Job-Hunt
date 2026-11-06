import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { runServe, type ServeHooks } from '../../src/serve-main.js';
import { loadConfig } from '../../src/config.js';
import { resetRuntimeForTests, runtime } from '../../src/runtime/runtime.js';

let dir: string;
beforeEach(() => {
  dir = fs.mkdtempSync(path.join(os.tmpdir(), 'lmcp-serve-'));
  resetRuntimeForTests();
});
afterEach(() => {
  resetRuntimeForTests();
  fs.rmSync(dir, { recursive: true, force: true });
});

function hooks(overrides: Partial<ServeHooks> = {}) {
  const release = vi.fn();
  const calls = {
    release,
    exit: vi.fn(),
    drainBrowser: vi.fn(async () => undefined),
    stopDashboard: vi.fn(async () => undefined),
    activate: vi.fn(async () => undefined),
    stopScheduler: vi.fn(),
    startScheduler: vi.fn(),
    httpClose: vi.fn(async () => undefined),
    log: vi.fn(),
  };
  calls.startScheduler.mockImplementation(() => calls.stopScheduler);
  const h: ServeHooks = {
    config: loadConfig({ LINKEDIN_MCP_DATA_DIR: dir }),
    installSignals: false,
    acquire: async () => ({ status: 'acquired', lock: { release, touch() {}, setBusy() {}, setDashboardUrl() {} } }),
    activate: calls.activate,
    startHttp: async () => ({ url: 'http://127.0.0.1:1/mcp', port: 1, close: calls.httpClose }),
    startScheduler: calls.startScheduler,
    drainBrowser: calls.drainBrowser,
    stopDashboard: calls.stopDashboard,
    exit: calls.exit,
    log: calls.log,
    ...overrides,
  };
  return { h, calls };
}

describe('serve startup failure cleanup', () => {
  it('a taken HTTP port after activate runs the shutdown path and exits 1', async () => {
    const taken = Object.assign(new Error('listen EADDRINUSE: address already in use 127.0.0.1:8788'), { code: 'EADDRINUSE' });
    const { h, calls } = hooks({ startHttp: async () => { throw taken; } });
    await runServe(h);
    expect(calls.activate).toHaveBeenCalledTimes(1);
    expect(calls.startScheduler).not.toHaveBeenCalled();
    expect(calls.drainBrowser).toHaveBeenCalledTimes(1);
    expect(calls.stopDashboard).toHaveBeenCalledTimes(1);
    expect(calls.release).toHaveBeenCalled();
    expect(calls.exit).toHaveBeenCalledWith(1);
    expect(calls.exit).not.toHaveBeenCalledWith(0);
    expect(calls.log.mock.calls.flat().join('\n')).toContain('EADDRINUSE');
  });

  it('a corrupt clients.json before activate still releases the lock and exits 1', async () => {
    fs.writeFileSync(path.join(dir, 'clients.json'), '{not json', { mode: 0o600 });
    const { h, calls } = hooks();
    await runServe(h);
    expect(calls.activate).not.toHaveBeenCalled();
    expect(calls.release).toHaveBeenCalled();
    expect(calls.exit).toHaveBeenCalledWith(1);
  });

  it('a failure after the scheduler and HTTP started stops both', async () => {
    const { h, calls } = hooks({
      startScheduler: () => { throw new Error('scheduler exploded'); },
    });
    await runServe(h);
    expect(calls.httpClose).toHaveBeenCalledTimes(1);
    expect(calls.release).toHaveBeenCalled();
    expect(calls.exit).toHaveBeenCalledWith(1);
  });

  it('a held lock exits 1 without touching the browser', async () => {
    const { h, calls } = hooks({
      acquire: async () => ({ status: 'held', holder: { pid: 99, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: null } }),
    });
    await runServe(h);
    expect(calls.activate).not.toHaveBeenCalled();
    expect(calls.drainBrowser).not.toHaveBeenCalled();
    expect(calls.exit).toHaveBeenCalledWith(1);
  });

  it('a held lock message does not print the holder dashboard token', async () => {
    const { h, calls } = hooks({
      acquire: async () => ({ status: 'held', holder: { pid: 99, startedAt: '', lastActivityAt: '', busy: false, dashboardUrl: 'http://127.0.0.1:8790/?t=secret-token#frag' } }),
    });
    await runServe(h);
    const logged = calls.log.mock.calls.map((c) => String(c[0])).join('\n');
    expect(logged).toContain('http://127.0.0.1:8790/');
    expect(logged).not.toContain('secret-token');
    expect(logged).not.toContain('frag');
  });

  it('a clean start does not exit, and logs the dashboard address without its token', async () => {
    const { h, calls } = hooks({
      activate: async () => { runtime.setDashboardUrl('http://127.0.0.1:8790/?t=never-log-this'); },
    });
    await runServe(h);
    expect(calls.startScheduler).toHaveBeenCalledTimes(1);
    expect(calls.exit).not.toHaveBeenCalled();
    const logged = calls.log.mock.calls.flat().join('\n');
    expect(logged).toContain('dashboard on http://127.0.0.1:8790/');
    expect(logged).not.toContain('never-log-this');
  });
});

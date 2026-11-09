import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { dashboardUrl, openCommand } from '../../src/cli/dashboard-url.js';
import { runCli, commands } from '../../src/cli/main.js';
import { fakeIo } from './helpers.js';

let dir: string;
beforeEach(() => { dir = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-url-')); });
afterEach(() => { fs.rmSync(dir, { recursive: true, force: true }); });

describe('dashboardUrl', () => {
  it('returns null when there is no token file', () => {
    expect(dashboardUrl(dir)).toBeNull();
  });

  it('returns null when the token file is empty or whitespace', () => {
    fs.writeFileSync(path.join(dir, 'dashboard-token'), '  \n');
    expect(dashboardUrl(dir)).toBeNull();
  });

  it('builds the loopback URL with the trimmed token and the default port', () => {
    fs.writeFileSync(path.join(dir, 'dashboard-token'), 'abc123\n');
    expect(dashboardUrl(dir)).toBe('http://127.0.0.1:8787/?t=abc123');
  });

  it('honours an explicit port', () => {
    fs.writeFileSync(path.join(dir, 'dashboard-token'), 'abc123\n');
    expect(dashboardUrl(dir, 9000)).toBe('http://127.0.0.1:9000/?t=abc123');
  });
});

describe('jobhunt open', () => {
  it('is registered', () => {
    expect(commands.open).toBe(openCommand);
  });

  it('prints the URL and launches xdg-open on linux', async () => {
    fs.writeFileSync(path.join(dir, 'dashboard-token'), 'tok\n');
    const io = fakeIo({ platform: 'linux', env: { LINKEDIN_MCP_DATA_DIR: dir } });
    expect(await runCli(['open'], io)).toBe(0);
    expect(io.outLines.join('\n')).toContain('http://127.0.0.1:8787/?t=tok');
    expect(io.calls).toEqual([{ cmd: 'xdg-open', args: ['http://127.0.0.1:8787/?t=tok'] }]);
  });

  it('launches open on macOS and uses the configured dashboard port', async () => {
    fs.writeFileSync(path.join(dir, 'dashboard-token'), 'tok\n');
    const io = fakeIo({ platform: 'darwin', env: { LINKEDIN_MCP_DATA_DIR: dir, LINKEDIN_MCP_DASHBOARD_PORT: '9001' } });
    expect(await runCli(['open'], io)).toBe(0);
    expect(io.calls).toEqual([{ cmd: 'open', args: ['http://127.0.0.1:9001/?t=tok'] }]);
  });

  it('still succeeds when the opener cannot be started', async () => {
    fs.writeFileSync(path.join(dir, 'dashboard-token'), 'tok\n');
    const io = fakeIo({ env: { LINKEDIN_MCP_DATA_DIR: dir }, run: () => { throw new Error('ENOENT'); } });
    expect(await runCli(['open'], io)).toBe(0);
    expect(io.outLines.join('\n')).toContain('?t=tok');
  });

  it('prints a hint and exits 1 when there is no token yet', async () => {
    const io = fakeIo({ env: { LINKEDIN_MCP_DATA_DIR: dir } });
    expect(await runCli(['open'], io)).toBe(1);
    expect(io.errLines.join('\n')).toContain('jobhunt service start');
    expect(io.calls).toEqual([]);
  });

  it('does not launch a browser on platforms without an opener', async () => {
    fs.writeFileSync(path.join(dir, 'dashboard-token'), 'tok\n');
    const io = fakeIo({ platform: 'win32', env: { LINKEDIN_MCP_DATA_DIR: dir } });
    expect(await runCli(['open'], io)).toBe(0);
    expect(io.calls).toEqual([]);
  });

  it('returns 0 after the wait when the opener never finishes', async () => {
    vi.useFakeTimers();
    try {
      fs.writeFileSync(path.join(dir, 'dashboard-token'), 'tok\n');
      const io = fakeIo({ env: { LINKEDIN_MCP_DATA_DIR: dir }, run: () => new Promise(() => {}) });
      let done = false;
      const result = openCommand([], io).then((code) => { done = true; return code; });
      await vi.advanceTimersByTimeAsync(1000);
      expect(done).toBe(false);
      await vi.advanceTimersByTimeAsync(1500);
      expect(await result).toBe(0);
      expect(io.outLines.join('\n')).toContain('?t=tok');
      expect(vi.getTimerCount()).toBe(0);
    } finally {
      vi.useRealTimers();
    }
  });

  it('returns 0 when the opener rejects', async () => {
    fs.writeFileSync(path.join(dir, 'dashboard-token'), 'tok\n');
    const io = fakeIo({ env: { LINKEDIN_MCP_DATA_DIR: dir }, run: () => Promise.reject(new Error('spawn xdg-open ENOENT')) });
    expect(await openCommand([], io)).toBe(0);
  });
});

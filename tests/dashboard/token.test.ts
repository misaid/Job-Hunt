import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, describe, expect, it } from 'vitest';
import { dashboardTokenPath, loadOrCreateDashboardToken } from '../../src/dashboard/token.js';

const dirs: string[] = [];

function tempDir(): string {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dashboard-token-'));
  dirs.push(dir);
  return dir;
}

afterEach(() => {
  for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true });
});

describe('dashboard token', () => {
  it('issues a 48-hex token the first time', () => {
    const token = loadOrCreateDashboardToken(tempDir());
    expect(token).toMatch(/^[a-f0-9]{48}$/);
  });

  it('reuses the token across restarts so a bookmark keeps working', () => {
    const dir = tempDir();
    const first = loadOrCreateDashboardToken(dir);
    const second = loadOrCreateDashboardToken(dir);
    expect(second).toBe(first);
  });

  it('keeps the token file private to the user', () => {
    const dir = tempDir();
    loadOrCreateDashboardToken(dir);
    const mode = fs.statSync(dashboardTokenPath(dir)).mode & 0o777;
    expect(mode).toBe(0o600);
  });

  it('replaces a malformed token rather than trusting it', () => {
    const dir = tempDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dashboardTokenPath(dir), 'hunter2\n');
    const token = loadOrCreateDashboardToken(dir);
    expect(token).toMatch(/^[a-f0-9]{48}$/);
    expect(token).not.toBe('hunter2');
  });

  it('treats an empty file as absent', () => {
    const dir = tempDir();
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(dashboardTokenPath(dir), '\n');
    expect(loadOrCreateDashboardToken(dir)).toMatch(/^[a-f0-9]{48}$/);
  });
});

describe('dashboard token rotation', () => {
  it('issues a new token when asked to rotate, and keeps it afterwards', () => {
    const dir = tempDir();
    const first = loadOrCreateDashboardToken(dir);
    const rotated = loadOrCreateDashboardToken(dir, true);
    expect(rotated).toMatch(/^[a-f0-9]{48}$/);
    expect(rotated).not.toBe(first);
    expect(loadOrCreateDashboardToken(dir)).toBe(rotated);
    expect(fs.statSync(dashboardTokenPath(dir)).mode & 0o777).toBe(0o600);
  });

  it('rotates only when the environment says so', async () => {
    const { shouldRotateToken } = await import('../../src/dashboard/token.js');
    expect(shouldRotateToken({})).toBe(false);
    expect(shouldRotateToken({ LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN: '1' })).toBe(true);
    expect(shouldRotateToken({ LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN: 'true' })).toBe(true);
    expect(shouldRotateToken({ LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN: '0' })).toBe(false);
  });
});

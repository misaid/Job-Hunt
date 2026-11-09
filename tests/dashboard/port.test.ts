import { describe, expect, it } from 'vitest';
import { openCommand } from '../../src/cli/dashboard-url.js';
import { DEFAULT_DASHBOARD_PORT, resolveDashboardPort } from '../../src/dashboard/port.js';
import * as server from '../../src/dashboard/server.js';
import { AppError } from '../../src/errors.js';
import { fakeIo } from '../cli/helpers.js';

describe('resolveDashboardPort (src/dashboard/port.ts)', () => {
  it('defaults to 8787, or to the given fallback, when unset, empty or blank', () => {
    expect(DEFAULT_DASHBOARD_PORT).toBe(8787);
    expect(resolveDashboardPort({})).toBe(8787);
    expect(resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: '  ' })).toBe(8787);
    expect(resolveDashboardPort({}, 0)).toBe(0);
  });

  it('accepts a port in range, trimmed', () => {
    expect(resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: ' 9001 ' })).toBe(9001);
    expect(resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: '1' })).toBe(1);
    expect(resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: '65535' })).toBe(65535);
  });

  it('refuses a non-integer with the server text and an INVALID_INPUT AppError', () => {
    for (const bad of ['seven', '80.5', '1e2x']) {
      try {
        resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: bad });
        expect.unreachable();
      } catch (err) {
        expect(err).toBeInstanceOf(AppError);
        expect((err as AppError).code).toBe('INVALID_INPUT');
        expect((err as AppError).message).toBe(`LINKEDIN_MCP_DASHBOARD_PORT must be a port number, got "${bad}"`);
        expect((err as AppError).remedy).toBe('Use an integer between 1 and 65535, or unset it to use 8787.');
      }
    }
  });

  it('refuses a port out of range with the server text', () => {
    expect(() => resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: '0' })).toThrow('LINKEDIN_MCP_DASHBOARD_PORT must be between 1 and 65535, got 0');
    expect(() => resolveDashboardPort({ LINKEDIN_MCP_DASHBOARD_PORT: '70000' })).toThrow('LINKEDIN_MCP_DASHBOARD_PORT must be between 1 and 65535, got 70000');
  });

  it('is the same function the dashboard server module exports', () => {
    expect(server.resolveDashboardPort).toBe(resolveDashboardPort);
    expect(server.DEFAULT_DASHBOARD_PORT).toBe(DEFAULT_DASHBOARD_PORT);
  });

  it('is what `jobhunt open` validates with', async () => {
    const io = fakeIo({ env: { LINKEDIN_MCP_DATA_DIR: '/nonexistent-jobhunt-test', LINKEDIN_MCP_DASHBOARD_PORT: 'seven' } });
    await expect(openCommand([], io)).rejects.toThrow('LINKEDIN_MCP_DASHBOARD_PORT must be a port number, got "seven"');
  });
});

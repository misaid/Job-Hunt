import { describe, expect, it } from 'vitest';
import { loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  it('defaults the data dir to ~/.local/share/linkedin-mcp', () => {
    const config = loadConfig({} as NodeJS.ProcessEnv);
    expect(config.dataDir.endsWith('/.local/share/linkedin-mcp')).toBe(true);
    expect(config.statePath.endsWith('/state.json')).toBe(true);
    expect(config.artifactsDir.endsWith('/screenshots')).toBe(true);
  });

  it('honours LINKEDIN_MCP_DATA_DIR, ignoring blank values', () => {
    expect(loadConfig({ LINKEDIN_MCP_DATA_DIR: '/tmp/x' } as NodeJS.ProcessEnv).dataDir).toBe('/tmp/x');
    expect(loadConfig({ LINKEDIN_MCP_DATA_DIR: '   ' } as NodeJS.ProcessEnv).dataDir.endsWith('/linkedin-mcp')).toBe(true);
  });

  it('reads serve settings with defaults, trimming comma lists', () => {
    expect(loadConfig({} as NodeJS.ProcessEnv).serve).toEqual({ port: 8788, allowedHosts: [], allowedTailscaleLogins: [] });
    const c = loadConfig({
      LINKEDIN_MCP_HTTP_PORT: '9100',
      LINKEDIN_MCP_ALLOWED_HOSTS: ' box.ts.net, ,other.ts.net ',
      LINKEDIN_MCP_TAILSCALE_LOGINS: 'a@x.com,,b@x.com',
    } as NodeJS.ProcessEnv);
    expect(c.serve).toEqual({ port: 9100, allowedHosts: ['box.ts.net', 'other.ts.net'], allowedTailscaleLogins: ['a@x.com', 'b@x.com'] });
    expect(() => loadConfig({ LINKEDIN_MCP_HTTP_PORT: 'x' } as NodeJS.ProcessEnv)).toThrow(/LINKEDIN_MCP_HTTP_PORT/);
  });
});

import { describe, expect, it } from 'vitest';
import { DEFAULT_BROWSER_WAIT_MS, loadConfig } from '../src/config.js';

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

  it('waits 180 s for the browser by default and LINKEDIN_MCP_BROWSER_WAIT_MS overrides it', () => {
    expect(DEFAULT_BROWSER_WAIT_MS).toBe(180_000);
    expect(loadConfig({} as NodeJS.ProcessEnv).browserWaitMs).toBe(180_000);
    expect(loadConfig({ LINKEDIN_MCP_BROWSER_WAIT_MS: '  ' } as NodeJS.ProcessEnv).browserWaitMs).toBe(180_000);
    expect(loadConfig({ LINKEDIN_MCP_BROWSER_WAIT_MS: '1000' } as NodeJS.ProcessEnv).browserWaitMs).toBe(1000);
    expect(() => loadConfig({ LINKEDIN_MCP_BROWSER_WAIT_MS: 'soon' } as NodeJS.ProcessEnv)).toThrow(/LINKEDIN_MCP_BROWSER_WAIT_MS/);
    expect(() => loadConfig({ LINKEDIN_MCP_BROWSER_WAIT_MS: '-5' } as NodeJS.ProcessEnv)).toThrow(/LINKEDIN_MCP_BROWSER_WAIT_MS/);
  });

  it('puts the job-search folder at ~/.jobhunt unless JOBHUNT_DIR says otherwise', () => {
    expect(loadConfig({} as NodeJS.ProcessEnv).jobhuntDir.endsWith('/.jobhunt')).toBe(true);
    expect(loadConfig({ JOBHUNT_DIR: '  ' } as NodeJS.ProcessEnv).jobhuntDir.endsWith('/.jobhunt')).toBe(true);
    expect(loadConfig({ JOBHUNT_DIR: '/tmp/jh' } as NodeJS.ProcessEnv).jobhuntDir).toBe('/tmp/jh');
    // Distinct from the MCP data dir.
    expect(loadConfig({ LINKEDIN_MCP_DATA_DIR: '/tmp/x' } as NodeJS.ProcessEnv).jobhuntDir).not.toBe('/tmp/x');
  });

  it('requires the humanizer unless JOBHUNT_REQUIRE_HUMANIZER=0', () => {
    expect(loadConfig({} as NodeJS.ProcessEnv).requireHumanizer).toBe(true);
    expect(loadConfig({ JOBHUNT_REQUIRE_HUMANIZER: '1' } as NodeJS.ProcessEnv).requireHumanizer).toBe(true);
    expect(loadConfig({ JOBHUNT_REQUIRE_HUMANIZER: '' } as NodeJS.ProcessEnv).requireHumanizer).toBe(true);
    expect(loadConfig({ JOBHUNT_REQUIRE_HUMANIZER: '0' } as NodeJS.ProcessEnv).requireHumanizer).toBe(false);
    expect(loadConfig({ JOBHUNT_REQUIRE_HUMANIZER: ' 0 ' } as NodeJS.ProcessEnv).requireHumanizer).toBe(false);
    expect(loadConfig({ JOBHUNT_REQUIRE_HUMANIZER: 'false' } as NodeJS.ProcessEnv).requireHumanizer).toBe(false);
    expect(() => loadConfig({ JOBHUNT_REQUIRE_HUMANIZER: 'maybe' } as NodeJS.ProcessEnv)).toThrow(/JOBHUNT_REQUIRE_HUMANIZER/);
  });
});

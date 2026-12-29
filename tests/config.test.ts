import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { adoptLegacyEnv, DEFAULT_BROWSER_WAIT_MS, loadConfig } from '../src/config.js';

describe('loadConfig', () => {
  beforeEach(() => {
    vi.stubEnv('HOME', fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-home-')));
  });
  afterEach(() => vi.unstubAllEnvs());

  it('defaults the data dir to ~/.local/share/job-hunt', () => {
    const config = loadConfig({} as NodeJS.ProcessEnv);
    expect(config.dataDir.endsWith('/.local/share/job-hunt')).toBe(true);
    expect(config.dbPath.endsWith('/state.db')).toBe(true);
    expect(config.artifactsDir.endsWith('/screenshots')).toBe(true);
  });

  it('honours JOBHUNT_DATA_DIR, ignoring blank values', () => {
    expect(loadConfig({ JOBHUNT_DATA_DIR: '/tmp/x' } as NodeJS.ProcessEnv).dataDir).toBe('/tmp/x');
    expect(loadConfig({ JOBHUNT_DATA_DIR: '   ' } as NodeJS.ProcessEnv).dataDir.endsWith('/job-hunt')).toBe(true);
  });

  it('reads serve settings with defaults, trimming comma lists', () => {
    expect(loadConfig({} as NodeJS.ProcessEnv).serve).toEqual({ port: 8788, allowedHosts: [], allowedTailscaleLogins: [] });
    const c = loadConfig({
      JOBHUNT_HTTP_PORT: '9100',
      JOBHUNT_ALLOWED_HOSTS: ' box.ts.net, ,other.ts.net ',
      JOBHUNT_TAILSCALE_LOGINS: 'a@x.com,,b@x.com',
    } as NodeJS.ProcessEnv);
    expect(c.serve).toEqual({ port: 9100, allowedHosts: ['box.ts.net', 'other.ts.net'], allowedTailscaleLogins: ['a@x.com', 'b@x.com'] });
    expect(() => loadConfig({ JOBHUNT_HTTP_PORT: 'x' } as NodeJS.ProcessEnv)).toThrow(/JOBHUNT_HTTP_PORT/);
  });

  it('waits 180 s for the browser by default and JOBHUNT_BROWSER_WAIT_MS overrides it', () => {
    expect(DEFAULT_BROWSER_WAIT_MS).toBe(180_000);
    expect(loadConfig({} as NodeJS.ProcessEnv).browserWaitMs).toBe(180_000);
    expect(loadConfig({ JOBHUNT_BROWSER_WAIT_MS: '  ' } as NodeJS.ProcessEnv).browserWaitMs).toBe(180_000);
    expect(loadConfig({ JOBHUNT_BROWSER_WAIT_MS: '1000' } as NodeJS.ProcessEnv).browserWaitMs).toBe(1000);
    expect(() => loadConfig({ JOBHUNT_BROWSER_WAIT_MS: 'soon' } as NodeJS.ProcessEnv)).toThrow(/JOBHUNT_BROWSER_WAIT_MS/);
    expect(() => loadConfig({ JOBHUNT_BROWSER_WAIT_MS: '-5' } as NodeJS.ProcessEnv)).toThrow(/JOBHUNT_BROWSER_WAIT_MS/);
  });

  it('puts the job-search folder at ~/.jobhunt unless JOBHUNT_DIR says otherwise', () => {
    expect(loadConfig({} as NodeJS.ProcessEnv).jobhuntDir.endsWith('/.jobhunt')).toBe(true);
    expect(loadConfig({ JOBHUNT_DIR: '  ' } as NodeJS.ProcessEnv).jobhuntDir.endsWith('/.jobhunt')).toBe(true);
    expect(loadConfig({ JOBHUNT_DIR: '/tmp/jh' } as NodeJS.ProcessEnv).jobhuntDir).toBe('/tmp/jh');
    expect(loadConfig({ JOBHUNT_DATA_DIR: '/tmp/x' } as NodeJS.ProcessEnv).jobhuntDir).not.toBe('/tmp/x');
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

describe('settings carried over from the old project name', () => {
  afterEach(() => vi.unstubAllEnvs());

  function homeWith(...folders: string[]): string {
    const home = fs.mkdtempSync(path.join(os.tmpdir(), 'jobhunt-home-'));
    for (const name of folders) fs.mkdirSync(path.join(home, '.local', 'share', name), { recursive: true });
    vi.stubEnv('HOME', home);
    return path.join(home, '.local', 'share');
  }

  it('keeps using an existing linkedin-mcp data folder until a job-hunt one exists', () => {
    const share = homeWith('linkedin-mcp');
    expect(loadConfig({} as NodeJS.ProcessEnv).dataDir).toBe(path.join(share, 'linkedin-mcp'));
    fs.mkdirSync(path.join(share, 'job-hunt'));
    expect(loadConfig({} as NodeJS.ProcessEnv).dataDir).toBe(path.join(share, 'job-hunt'));
  });

  it('reads an old variable name only when the new one is unset', () => {
    const env = { LINKEDIN_MCP_DATA_DIR: '/old', LINKEDIN_MCP_HTTP_PORT: '1', JOBHUNT_HTTP_PORT: '2' } as NodeJS.ProcessEnv;
    adoptLegacyEnv(env);
    expect(env.JOBHUNT_DATA_DIR).toBe('/old');
    expect(env.JOBHUNT_HTTP_PORT).toBe('2');
  });
});

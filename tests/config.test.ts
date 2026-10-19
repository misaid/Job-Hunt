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
});

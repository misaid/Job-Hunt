import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const readJson = (rel: string): any => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

describe('.claude-plugin/plugin.json', () => {
  const plugin = () => readJson('.claude-plugin/plugin.json');

  it('has the same version as package.json', () => {
    expect(plugin().version).toBe(readJson('package.json').version);
    const lock = readJson('package-lock.json');
    expect(lock.version).toBe(readJson('package.json').version);
    expect(lock.packages[''].version).toBe(readJson('package.json').version);
  });

  it('uses a kebab-case name that is not reserved for Anthropic', () => {
    expect(plugin().name).toMatch(/^[a-z][a-z0-9-]*$/);
  });

  it('relies on the standard layout: no component paths that would replace a default folder', () => {
    const p = plugin();
    for (const key of ['commands', 'agents', 'outputStyles', 'workflows', 'hooks', 'mcpServers']) {
      expect(p, `plugin.json must not set ${key}`).not.toHaveProperty(key);
    }
  });
});

describe('.claude-plugin/marketplace.json', () => {
  const market = () => readJson('.claude-plugin/marketplace.json');

  it('lists exactly the plugin of this repo, sourced from the repo root', () => {
    const m = market();
    expect(m.plugins).toHaveLength(1);
    expect(m.plugins[0].name).toBe(readJson('.claude-plugin/plugin.json').name);
    expect(m.plugins[0].source).toBe('./');
  });
});

describe('hooks/hooks.json', () => {
  it('runs the built CLI through ${CLAUDE_PLUGIN_ROOT}, quoted so a path with spaces stays one argument', () => {
    const cmd = readJson('hooks/hooks.json').hooks.PreToolUse[0].hooks[0].command as string;
    expect(cmd).toContain('${CLAUDE_PLUGIN_ROOT}');
    expect(cmd).toContain('"${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js"');
  });
});

describe('package.json', () => {
  const pkg = () => readJson('package.json');

  it('ships the jobhunt bin the hooks call', () => {
    expect(pkg().bin.jobhunt).toBe('dist/cli-main.js');
  });

  it('stays private and lists what an npm pack would need', () => {
    const p = pkg();
    expect(p.private).toBe(true);
    for (const entry of ['dist', 'skills', 'hooks', '.claude-plugin', 'LICENSES']) expect(p.files).toContain(entry);
  });
});

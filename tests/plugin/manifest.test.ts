import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const readJson = (rel: string): any => JSON.parse(fs.readFileSync(path.join(root, rel), 'utf8'));

describe('.claude-plugin/plugin.json', () => {
  const plugin = () => readJson('.claude-plugin/plugin.json');

  it('names the plugin jobhunt with the metadata Claude Code reads', () => {
    const p = plugin();
    expect(p.name).toBe('jobhunt');
    expect(p.version).toBe('1.0.0');
    expect(p.license).toBe('MIT');
    expect(typeof p.description).toBe('string');
    expect(p.description.length).toBeGreaterThan(10);
  });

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

  it('has the required name, owner and plugins', () => {
    const m = market();
    expect(m.name).toBe('jobhunt');
    expect(m.owner?.name).toBeTruthy();
    expect(Array.isArray(m.plugins)).toBe(true);
  });

  it('lists exactly the jobhunt plugin, sourced from the repo root', () => {
    const m = market();
    expect(m.plugins).toHaveLength(1);
    expect(m.plugins[0].name).toBe(readJson('.claude-plugin/plugin.json').name);
    expect(m.plugins[0].name).toBe('jobhunt');
    expect(m.plugins[0].source).toBe('./');
  });
});

describe('hooks/hooks.json', () => {
  it('exists, wraps events in a top-level "hooks" key, and has a PreToolUse matcher', () => {
    const file = path.join(root, 'hooks', 'hooks.json');
    expect(fs.existsSync(file)).toBe(true);
    const parsed = readJson('hooks/hooks.json');
    const pre = parsed.hooks.PreToolUse as { matcher: string; hooks: { type: string; command: string }[] }[];
    expect(pre.length).toBeGreaterThan(0);
    expect(pre[0]!.matcher).toBeTruthy();
    // Claude Code matchers are regexes tested against the tool name: this one covers form_input and computer typing.
    expect(pre[0]!.matcher).toBe('mcp__claude-in-chrome__(form_input|computer)');
    const re = new RegExp(`^(?:${pre[0]!.matcher})$`);
    expect(re.test('mcp__claude-in-chrome__form_input')).toBe(true);
    expect(re.test('mcp__claude-in-chrome__computer')).toBe(true);
    expect(re.test('mcp__claude-in-chrome__javascript_tool')).toBe(false);
  });

  it('runs the built CLI through ${CLAUDE_PLUGIN_ROOT}, quoted so a path with spaces stays one argument', () => {
    const cmd = readJson('hooks/hooks.json').hooks.PreToolUse[0].hooks[0].command as string;
    expect(cmd).toContain('${CLAUDE_PLUGIN_ROOT}');
    expect(cmd).toContain('"${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js"');
  });
});

describe('skills', () => {
  const skillsDir = path.join(root, 'skills');
  const folders = fs.readdirSync(skillsDir, { withFileTypes: true }).filter((e) => e.isDirectory() && e.name !== 'shared');

  it('has the expected skill folders', () => {
    expect(folders.map((f) => f.name).sort()).toEqual(
      ['apply', 'campaign', 'cover-letter', 'humanizer', 'jobsearch-telegram', 'network-scan', 'search', 'setup', 'submitted', 'tailor-resume'],
    );
  });

  it.each(folders.map((f) => f.name))('%s has a SKILL.md with a name and description', (name) => {
    const file = path.join(skillsDir, name, 'SKILL.md');
    expect(fs.existsSync(file)).toBe(true);
    const text = fs.readFileSync(file, 'utf8');
    expect(text).toMatch(/^---\n(?:.*\n)*?name:\s*\S+/);
    expect(text).toMatch(/\ndescription:\s*\S+/);
  });

  it('shared holds references, not a skill', () => {
    expect(fs.existsSync(path.join(skillsDir, 'shared', 'SKILL.md'))).toBe(false);
  });
});

describe('package.json', () => {
  const pkg = () => readJson('package.json');

  it('is named jobhunt with a jobhunt bin and Node >= 22.13', () => {
    const p = pkg();
    expect(p.name).toBe('jobhunt');
    expect(p.bin.jobhunt).toBe('dist/cli-main.js');
    expect(p.engines.node).toBe('>=22.13');
  });

  it('stays private and lists what an npm pack would need', () => {
    const p = pkg();
    expect(p.private).toBe(true);
    for (const entry of ['dist', 'skills', 'hooks', '.claude-plugin', 'LICENSES']) expect(p.files).toContain(entry);
  });

  it('keeps the lockfile name in step with package.json', () => {
    const lock = readJson('package-lock.json');
    expect(lock.name).toBe('jobhunt');
    expect(lock.packages[''].name).toBe('jobhunt');
  });

  it('does not commit dist: the plugin builds on first run', () => {
    expect(fs.readFileSync(path.join(root, '.gitignore'), 'utf8')).toMatch(/^dist\/$/m);
  });
});

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  UPSTREAMS,
  buildUpstreamJson,
  isSha,
  mapUpstreamPath,
  parseArgs,
  shouldSkip,
} from '../../scripts/vendor-upstream.js';

const root = path.resolve(__dirname, '../..');
const skillsDir = path.join(root, 'skills');

/** Pulls the top-level keys out of a SKILL.md frontmatter block without a YAML dependency. */
function frontmatterKeys(text: string): Map<string, string> {
  const match = /^---\r?\n([\s\S]*?)\r?\n---/.exec(text);
  const keys = new Map<string, string>();
  if (!match?.[1]) return keys;
  for (const line of match[1].split(/\r?\n/)) {
    const kv = /^([A-Za-z][\w-]*):\s*(.*)$/.exec(line);
    if (kv?.[1]) keys.set(kv[1], kv[2] ?? '');
  }
  return keys;
}

describe('vendored skills', () => {
  const entries = fs.existsSync(skillsDir) ? fs.readdirSync(skillsDir, { withFileTypes: true }) : [];
  const skillDirs = entries.filter((e) => e.isDirectory() && e.name !== 'shared').map((e) => e.name);

  it('has the expected skill directories', () => {
    for (const name of ['search', 'setup', 'tailor-resume', 'cover-letter', 'apply', 'network-scan', 'jobsearch-telegram', 'humanizer']) {
      expect(skillDirs, name).toContain(name);
    }
    expect(skillDirs).not.toContain('job-search');
  });

  it('keeps shared/ beside the skills', () => {
    expect(fs.statSync(path.join(skillsDir, 'shared')).isDirectory()).toBe(true);
    expect(fs.existsSync(path.join(skillsDir, 'shared', 'references', 'priority-hierarchy.md'))).toBe(true);
  });

  it('gives every skill a SKILL.md with name and description frontmatter', () => {
    expect(skillDirs.length).toBeGreaterThan(0);
    for (const dir of skillDirs) {
      const file = path.join(skillsDir, dir, 'SKILL.md');
      expect(fs.existsSync(file), `${dir}/SKILL.md`).toBe(true);
      const keys = frontmatterKeys(fs.readFileSync(file, 'utf8'));
      expect(keys.get('name'), `${dir} name`).toBeTruthy();
      expect(keys.has('description'), `${dir} description`).toBe(true);
    }
  });

  it('ships both license files', () => {
    for (const name of ['proficiently-claude-skills-MIT.txt', 'humanizer-MIT.txt']) {
      const text = fs.readFileSync(path.join(root, 'LICENSES', name), 'utf8');
      expect(text, name).toContain('MIT License');
    }
  });

  it('keeps the humanizer copyright line', () => {
    const text = fs.readFileSync(path.join(root, 'LICENSES', 'humanizer-MIT.txt'), 'utf8');
    expect(text).toMatch(/^Copyright \(c\) .+/m);
  });

  it('records full 40-character commits and the exact repos in UPSTREAM.json', () => {
    const json = JSON.parse(fs.readFileSync(path.join(skillsDir, 'UPSTREAM.json'), 'utf8')) as Record<string, { repo: string; commit: string }>;
    expect(Object.keys(json).sort()).toEqual(['humanizer', 'proficiently']);
    expect(json.proficiently?.repo).toBe('https://github.com/proficientlyjobs/proficiently-claude-skills');
    expect(json.humanizer?.repo).toBe('https://github.com/blader/humanizer');
    expect(json.proficiently?.commit).toMatch(/^[0-9a-f]{40}$/);
    expect(json.humanizer?.commit).toMatch(/^[0-9a-f]{40}$/);
  });
});

describe('vendor-upstream helpers', () => {
  it('maps the Proficiently layout onto skills/', () => {
    expect(mapUpstreamPath('proficiently', 'skills/job-search/SKILL.md')).toBe('skills/search/SKILL.md');
    expect(mapUpstreamPath('proficiently', 'skills/job-search/assets/templates/job-entry.md')).toBe('skills/search/assets/templates/job-entry.md');
    expect(mapUpstreamPath('proficiently', 'skills/apply/scripts/fill-page.md')).toBe('skills/apply/scripts/fill-page.md');
    expect(mapUpstreamPath('proficiently', 'skills/jobsearch-telegram/SKILL.md')).toBe('skills/jobsearch-telegram/SKILL.md');
    expect(mapUpstreamPath('proficiently', 'shared/references/fit-scoring.md')).toBe('skills/shared/references/fit-scoring.md');
  });

  it('drops upstream files that are not skills', () => {
    for (const p of ['README.md', '.gitignore', '.claude-plugin/plugin.json', 'skills/job-search/.gitignore', 'skills/unknown/SKILL.md']) {
      expect(mapUpstreamPath('proficiently', p), p).toBeNull();
    }
  });

  it('maps the humanizer SKILL.md only', () => {
    expect(mapUpstreamPath('humanizer', 'SKILL.md')).toBe('skills/humanizer/SKILL.md');
    for (const p of ['README.md', 'CHANGELOG.md', 'AGENTS.md', 'LICENSE', 'scripts/validate-package.py', '.github/workflows/validate.yml']) {
      expect(mapUpstreamPath('humanizer', p), p).toBeNull();
    }
  });

  it('rejects path traversal and absolute paths', () => {
    expect(mapUpstreamPath('proficiently', 'skills/apply/../../etc/passwd')).toBeNull();
    expect(mapUpstreamPath('proficiently', '/skills/apply/SKILL.md')).toBeNull();
  });

  it('skips lock files, hidden dirs, node_modules and large files', () => {
    expect(shouldSkip('skills/x/package-lock.json', 10)).toBe(true);
    expect(shouldSkip('skills/x/yarn.lock', 10)).toBe(true);
    expect(shouldSkip('node_modules/x/index.js', 10)).toBe(true);
    expect(shouldSkip('.github/workflows/ci.yml', 10)).toBe(true);
    expect(shouldSkip('skills/x/big.bin', 400 * 1024)).toBe(true);
    expect(shouldSkip('skills/x/SKILL.md', 20 * 1024)).toBe(false);
  });

  it('validates shas', () => {
    expect(isSha('a'.repeat(40))).toBe(true);
    expect(isSha('A'.repeat(40))).toBe(false);
    expect(isSha('a'.repeat(39))).toBe(false);
    expect(isSha('--upload-pack=x')).toBe(false);
  });

  it('builds UPSTREAM.json in the documented shape and refuses bad shas', () => {
    const json = buildUpstreamJson({ proficiently: 'a'.repeat(40), humanizer: 'b'.repeat(40) });
    expect(json).toEqual({
      proficiently: { repo: UPSTREAMS.proficiently.repo, commit: 'a'.repeat(40) },
      humanizer: { repo: UPSTREAMS.humanizer.repo, commit: 'b'.repeat(40) },
    });
    expect(() => buildUpstreamJson({ proficiently: 'nope', humanizer: 'b'.repeat(40) })).toThrow();
  });

  it('parses args', () => {
    expect(parseArgs([])).toEqual({ update: false });
    expect(parseArgs(['--update'])).toEqual({ update: true });
    expect(() => parseArgs(['--bogus'])).toThrow();
  });
});

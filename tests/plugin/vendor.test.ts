import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  PROFICIENTLY_SKILLS,
  UPSTREAMS,
  assertLayout,
  buildUpstreamJson,
  diffTrees,
  isSha,
  mapUpstreamPath,
  missingLayoutPaths,
  parseArgs,
  run,
  shouldSkip,
  targetDirs,
  type Fetched,
  type UpstreamName,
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

describe('layout validation', () => {
  const goodProficiently = [...Object.values(PROFICIENTLY_SKILLS).map((d) => `skills/${d}/SKILL.md`), 'skills/shared/references/a.md'];

  it('accepts the expected layouts', () => {
    expect(missingLayoutPaths('proficiently', goodProficiently)).toEqual([]);
    expect(missingLayoutPaths('humanizer', ['skills/humanizer/SKILL.md'])).toEqual([]);
  });

  it('names every missing path', () => {
    const lacking = goodProficiently.filter((p) => p !== 'skills/search/SKILL.md' && !p.startsWith('skills/shared/'));
    expect(missingLayoutPaths('proficiently', lacking)).toEqual(['skills/search/SKILL.md', 'skills/shared/']);
    expect(missingLayoutPaths('humanizer', ['skills/humanizer/README.md'])).toEqual(['skills/humanizer/SKILL.md']);
    expect(() => assertLayout('proficiently', lacking)).toThrow(/skills\/search\/SKILL\.md, skills\/shared\//);
  });
});

describe('run with fake upstreams', () => {
  let repo: string;
  beforeEach(() => { repo = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-vendor-')); });
  afterEach(() => fs.rmSync(repo, { recursive: true, force: true }));

  const sha = (c: string) => c.repeat(40);
  const buf = (s: string) => Buffer.from(s);
  const goodFiles = (name: UpstreamName, body = 'v1'): Map<string, Buffer> => {
    const m = new Map<string, Buffer>();
    if (name === 'humanizer') m.set('skills/humanizer/SKILL.md', buf(body));
    else {
      for (const d of Object.values(PROFICIENTLY_SKILLS)) m.set(`skills/${d}/SKILL.md`, buf(body));
      m.set('skills/shared/references/a.md', buf(body));
    }
    return m;
  };
  const fetched = (name: UpstreamName, commit: string, files: Map<string, Buffer>, previousFiles?: Map<string, Buffer>): Fetched => ({
    commit, files, skipped: [], license: name === 'humanizer' ? buf('MIT License\nCopyright (c) X\n') : null, previousFiles,
  });
  const listAll = (dir: string): string[] => {
    if (!fs.existsSync(dir)) return [];
    return fs.readdirSync(dir, { recursive: true, withFileTypes: true }).filter((e) => e.isFile()).map((e) => path.join(e.parentPath, e.name));
  };
  const quiet = { log: () => {} };
  const noFetch = { ...quiet, fetchUpstream: async (): Promise<Fetched> => { throw new Error('should not fetch'); } };

  it('writes files, licenses and UPSTREAM.json on success', async () => {
    await run([], repo, {
      ...quiet,
      fetchUpstream: async (name) => fetched(name, sha(name === 'humanizer' ? 'b' : 'a'), goodFiles(name)),
    });
    expect(fs.existsSync(path.join(repo, 'skills/search/SKILL.md'))).toBe(true);
    expect(fs.existsSync(path.join(repo, 'skills/humanizer/SKILL.md'))).toBe(true);
    expect(fs.readFileSync(path.join(repo, 'LICENSES/proficiently-claude-skills-MIT.txt'), 'utf8')).toContain('MIT License');
    expect(fs.readFileSync(path.join(repo, 'LICENSES/humanizer-MIT.txt'), 'utf8')).toContain('Copyright (c) X');
    const json = JSON.parse(fs.readFileSync(path.join(repo, 'skills/UPSTREAM.json'), 'utf8')) as Record<string, { commit: string }>;
    expect(json.proficiently?.commit).toBe(sha('a'));
    expect(json.humanizer?.commit).toBe(sha('b'));
  });

  it('writes nothing for either upstream when the second fails validation', async () => {
    await expect(run([], repo, {
      ...quiet,
      fetchUpstream: async (name) => (name === 'humanizer'
        ? fetched(name, sha('b'), new Map([['skills/humanizer/README.md', buf('x')]]))
        : fetched(name, sha('a'), goodFiles(name))),
    })).rejects.toThrow(/humanizer.*skills\/humanizer\/SKILL\.md/);
    expect(listAll(repo)).toEqual([]);
  });

  it('writes nothing when the first upstream fails validation', async () => {
    await expect(run([], repo, {
      ...quiet,
      fetchUpstream: async (name) => fetched(name, sha('a'), name === 'humanizer' ? goodFiles(name) : new Map([['skills/shared/x.md', buf('x')]])),
    })).rejects.toThrow(/skills\/search\/SKILL\.md/);
    expect(listAll(repo)).toEqual([]);
  });

  it('writes nothing when a fetch fails midway', async () => {
    await expect(run([], repo, {
      ...quiet,
      fetchUpstream: async (name) => {
        if (name === 'humanizer') throw new Error('network down');
        return fetched(name, sha('a'), goodFiles(name));
      },
    })).rejects.toThrow('network down');
    expect(listAll(repo)).toEqual([]);
  });

  it('refuses when any target skill directory already exists, without fetching or writing', async () => {
    for (const dir of targetDirs()) {
      fs.rmSync(path.join(repo, 'skills'), { recursive: true, force: true });
      fs.mkdirSync(path.join(repo, dir), { recursive: true });
      fs.writeFileSync(path.join(repo, dir, 'mine.md'), 'keep');
      const before = listAll(repo);
      await expect(run([], repo, noFetch)).rejects.toThrow(new RegExp(`${dir}.*already exist`));
      expect(listAll(repo)).toEqual(before);
      expect(fs.readFileSync(path.join(repo, dir, 'mine.md'), 'utf8')).toBe('keep');
    }
  });

  it('refuses when a license file already exists', async () => {
    fs.mkdirSync(path.join(repo, 'LICENSES'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'LICENSES/humanizer-MIT.txt'), 'mine');
    await expect(run([], repo, noFetch)).rejects.toThrow(/already exist/);
    expect(fs.readFileSync(path.join(repo, 'LICENSES/humanizer-MIT.txt'), 'utf8')).toBe('mine');
  });

  it('refuses when UPSTREAM.json already exists', async () => {
    fs.mkdirSync(path.join(repo, 'skills'), { recursive: true });
    fs.writeFileSync(path.join(repo, 'skills/UPSTREAM.json'), '{}');
    await expect(run([], repo, noFetch)).rejects.toThrow(/UPSTREAM\.json already exists/);
  });

  describe('--update', () => {
    const seed = (): string[] => {
      fs.mkdirSync(path.join(repo, 'skills'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'skills/UPSTREAM.json'), `${JSON.stringify(buildUpstreamJson({ proficiently: sha('a'), humanizer: sha('b') }), null, 2)}\n`);
      fs.mkdirSync(path.join(repo, 'skills/search'), { recursive: true });
      fs.writeFileSync(path.join(repo, 'skills/search/SKILL.md'), 'v1');
      return listAll(repo);
    };

    it('writes only upstream-<name>.patch and leaves skills/ untouched', async () => {
      const before = seed();
      const contentsBefore = before.map((f) => fs.readFileSync(f, 'utf8'));
      await run(['--update'], repo, {
        ...quiet,
        fetchUpstream: async (name, previous) => (name === 'proficiently'
          ? fetched(name, sha('c'), goodFiles(name, 'v2'), previous === sha('a') ? goodFiles(name, 'v1') : undefined)
          : fetched(name, sha('b'), goodFiles(name))),
      });
      expect(fs.readdirSync(repo).sort()).toEqual(['skills', 'upstream-proficiently.patch']);
      expect(listAll(path.join(repo, 'skills')).sort()).toEqual(before.sort());
      expect(before.map((f) => fs.readFileSync(f, 'utf8'))).toEqual(contentsBefore);
      const patch = fs.readFileSync(path.join(repo, 'upstream-proficiently.patch'), 'utf8');
      expect(patch).toContain('diff --git a/skills/search/SKILL.md b/skills/search/SKILL.md');
      expect(patch).toContain('-v1');
      expect(patch).toContain('+v2');
    });

    it('writes no patch when an upstream lost its layout', async () => {
      const before = seed();
      await expect(run(['--update'], repo, {
        ...quiet,
        fetchUpstream: async (name) => fetched(name, sha('c'), new Map(), new Map()),
      })).rejects.toThrow(/expected layout/);
      expect(listAll(repo)).toEqual(before);
    });

    it('writes nothing when already up to date', async () => {
      const before = seed();
      await run(['--update'], repo, {
        ...quiet,
        fetchUpstream: async (name) => fetched(name, sha(name === 'humanizer' ? 'b' : 'a'), goodFiles(name)),
      });
      expect(listAll(repo)).toEqual(before);
    });
  });
});

describe('diffTrees (local only)', () => {
  const b = (s: string) => Buffer.from(s);

  it('produces a root-relative patch covering modify, add and delete', async () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-diff-'));
    try {
      const patch = await diffTrees(
        new Map([['skills/a/SKILL.md', b('one\n')], ['skills/a/old.md', b('gone\n')]]),
        new Map([['skills/a/SKILL.md', b('two\n')], ['skills/a/new.md', b('fresh\n')]]),
        scratch,
      );
      expect(patch).toContain('diff --git a/skills/a/SKILL.md b/skills/a/SKILL.md');
      expect(patch).toContain('deleted file mode');
      expect(patch).toContain('new file mode');
      expect(patch).toContain('-one');
      expect(patch).toContain('+two');
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });

  it('returns an empty patch for identical trees', async () => {
    const scratch = fs.mkdtempSync(path.join(os.tmpdir(), 'jh-diff-'));
    try {
      const t = new Map([['skills/a/SKILL.md', b('same\n')]]);
      expect((await diffTrees(t, new Map(t), scratch)).trim()).toBe('');
    } finally {
      fs.rmSync(scratch, { recursive: true, force: true });
    }
  });
});

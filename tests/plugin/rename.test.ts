import { readAllDocs } from './doc-text.js';
import { describe, expect, it } from 'vitest';
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';

const root = path.resolve(__dirname, '..', '..');
const skillsDir = path.join(root, 'skills');

function walk(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...walk(full));
    else out.push(full);
  }
  return out;
}

/** Every packaged file except the upstream provenance record, which names the upstream repo by design. */
const skillFiles = walk(skillsDir).filter((f) => path.relative(skillsDir, f) !== 'UPSTREAM.json');

/**
 * The setup skill alone must name the old folder and the import command, so the user can be offered the
 * import. Those two exact strings are removed before the rename checks; any other mention still fails.
 */
const LEGACY_IMPORT_MENTIONS = /~\/\.proficiently|jobhunt import-proficiently/g;
const SETUP_SKILL = path.join('setup', 'SKILL.md');

function textForRenameChecks(f: string): string {
  const text = readFileSync(f, 'utf8');
  return path.relative(skillsDir, f) === SETUP_SKILL ? text.replace(LEGACY_IMPORT_MENTIONS, '') : text;
}

function offenders(pattern: RegExp): string[] {
  return skillFiles
    .filter((f) => pattern.test(textForRenameChecks(f)))
    .map((f) => path.relative(root, f));
}

describe('skills renamed to jobhunt', () => {
  it('finds the packaged skills', () => {
    expect(skillFiles.length).toBeGreaterThan(20);
  });

  it('has no .proficiently data folder references', () => {
    expect(offenders(/\.proficiently/)).toEqual([]);
  });

  it('has no proficiently: command namespace references', () => {
    expect(offenders(/proficiently:/)).toEqual([]);
  });

  it('has no proficiently.com marketing links', () => {
    expect(offenders(/proficiently\.com/i)).toEqual([]);
  });

  it('does not name Proficiently as a product anywhere in the skills', () => {
    expect(offenders(/proficiently/i)).toEqual([]);
  });

  it('has no job-search skill references left', () => {
    expect(offenders(/jobhunt:job-search|\/job-search|name: job-search|skills\/job-search/)).toEqual([]);
  });

  it('keeps shared references under skills/shared/', () => {
    const bare = skillFiles
      .filter((f) =>
        /(^|[^/\w.-])shared\/(references|templates)\//m.test(
          readFileSync(f, 'utf8').replace(/skills\/shared\//g, ''),
        ),
      )
      .map((f) => path.relative(root, f));
    expect(bare).toEqual([]);
  });

  it('gives every skill a frontmatter name equal to its directory', () => {
    const dirs = readdirSync(skillsDir).filter(
      (d) => statSync(path.join(skillsDir, d)).isDirectory() && d !== 'shared',
    );
    expect(dirs).toContain('search');
    for (const d of dirs) {
      const text = readFileSync(path.join(skillsDir, d, 'SKILL.md'), 'utf8');
      const fm = /^---\n([\s\S]*?)\n---/.exec(text);
      expect(fm, d).not.toBeNull();
      const name = /^name:\s*(\S+)\s*$/m.exec(fm![1]!);
      expect(name?.[1], d).toBe(d);
    }
  });

  it('documents the jobhunt data directory resolution', () => {
    const text = readFileSync(path.join(skillsDir, 'shared', 'references', 'data-directory.md'), 'utf8');
    expect(text).toContain('~/.jobhunt/');
    expect(text).toContain('JOBHUNT_DIR');
    expect(text).toContain('/jobhunt:setup');
    // Resolution order: JOBHUNT_DIR first, then ~/.jobhunt/ (the same order src/config.ts uses).
    const steps = text.split('\n').filter((l) => /^\d+\. /.test(l));
    const envStep = steps.findIndex((l) => l.includes('JOBHUNT_DIR'));
    const homeStep = steps.findIndex((l) => l.includes('~/.jobhunt/'));
    expect(envStep).toBeGreaterThanOrEqual(0);
    expect(homeStep).toBeGreaterThan(envStep);
    expect(text.indexOf('JOBHUNT_DIR')).toBeLessThan(text.indexOf('~/.jobhunt/'));
    // No current-working-directory step.
    expect(steps.filter((l) => /working directory|cwd|project/i.test(l))).toEqual([]);
    expect(text).toContain('humanized.json');
  });
});

describe('skills path references', () => {
  it('has no cwd or project-directory .jobhunt lookups anywhere in the skills', () => {
    expect(offenders(/(working|current|project) (directory|folder)[^\n]{0,40}\.jobhunt|\.jobhunt[^\n]{0,40}(working|current|project) (directory|folder)/i)).toEqual([]);
  });

  it('every skills/<path> file reference resolves to a real file', () => {
    // No exemptions needed: every reference in the packaged markdown is a concrete path.
    const missing: string[] = [];
    for (const f of skillFiles.filter((x) => x.endsWith('.md'))) {
      const text = readFileSync(f, 'utf8');
      for (const m of text.matchAll(/skills\/[\w./-]+\.(?:md|json|sh|tex)\b/g)) {
        const ref = m[0];
        if (ref.includes('*')) continue;
        try {
          if (!statSync(path.join(root, ref)).isFile()) missing.push(`${path.relative(root, f)}: ${ref}`);
        } catch {
          missing.push(`${path.relative(root, f)}: ${ref}`);
        }
      }
    }
    expect(missing).toEqual([]);
  });
});

describe('credits', () => {
  it('README has a Credits section naming both upstream projects', () => {
    const readme = readAllDocs();
    const m = /^## Credits\n([\s\S]*?)(?=^## |(?![\s\S]))/m.exec(readme);
    expect(m).not.toBeNull();
    const section = m![1]!;
    expect(section).toContain('proficiently-claude-skills');
    expect(section).toContain('humanizer');
    expect(section).toContain('MIT');
    expect(section).toContain('LICENSES/');
  });

  it('LICENSES files still name the upstream projects', () => {
    const p = readFileSync(path.join(root, 'LICENSES', 'proficiently-claude-skills-MIT.txt'), 'utf8');
    const h = readFileSync(path.join(root, 'LICENSES', 'humanizer-MIT.txt'), 'utf8');
    expect(p).toMatch(/proficiently/i);
    expect(h).toMatch(/siqi chen|humanizer/i);
  });
});

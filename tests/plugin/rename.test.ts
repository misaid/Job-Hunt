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

describe('skill layout', () => {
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
});

describe('skills path references', () => {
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

import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';
import { commands } from '../../src/cli/main.js';
import { SERVICE_ENV_ALLOWLIST } from '../../src/cli/service.js';
import { readAllDocs } from './doc-text.js';

const root = path.resolve(__dirname, '../..');
const read = (rel: string): string => fs.readFileSync(path.join(root, rel), 'utf8');

const README = 'README.md';
const CLAUDE_DOC = 'docs/connect/claude.md';
const DOCS = [README, CLAUDE_DOC];

function headings(text: string): string[] {
  const out: string[] = [];
  let fenced = false;
  for (const line of text.split('\n')) {
    if (line.startsWith('```')) fenced = !fenced;
    const m = !fenced ? /^(#{1,6})\s+(.+?)\s*#*$/.exec(line) : null;
    if (m) out.push(m[2]!);
  }
  return out;
}

/** GitHub's heading anchor: lower case, punctuation dropped, spaces to hyphens. */
function slug(heading: string): string {
  return heading.toLowerCase().replace(/[`*_]/g, '').replace(/[^\p{L}\p{N}\s-]/gu, '').trim().replace(/\s/g, '-');
}

/** Text inside fenced blocks and inline code spans, where commands are written. */
function codeText(text: string): string[] {
  const out: string[] = [];
  for (const m of text.matchAll(/```[^\n]*\n([\s\S]*?)```/g)) out.push(m[1]!);
  const withoutFences = text.replace(/```[^\n]*\n[\s\S]*?```/g, '');
  for (const m of withoutFences.matchAll(/`([^`\n]+)`/g)) out.push(m[1]!);
  return out;
}

describe('README and wiki', () => {
  const readme = readAllDocs();

  it('documents every service subcommand the CLI accepts', () => {
    const service = read('src/cli/service.ts');
    const known = /const known = \[([^\]]+)\]/.exec(service)?.[1]?.match(/'([a-z]+)'/g)?.map((s) => s.slice(1, -1)) ?? [];
    expect(known.length).toBeGreaterThan(5);
    for (const sub of known) expect(readme, `jobhunt service ${sub}`).toContain(`jobhunt service ${sub}`);
  });

  it('lists exactly the variables the service unit receives', () => {
    const section = readme.slice(readme.indexOf('**Which variables reach the service.**'));
    const paragraph = section.slice(0, section.indexOf('\n'));
    for (const key of SERVICE_ENV_ALLOWLIST) expect(paragraph).toContain(`\`${key}\``);
  });
});

describe('commands named in the docs', () => {
  const known = new Set([...Object.keys(commands), 'help']);

  it.each(DOCS)('%s only names registered jobhunt subcommands', (rel) => {
    const found = new Set<string>();
    for (const chunk of codeText(read(rel))) {
      for (const m of chunk.matchAll(/(?:^|[\s$(])jobhunt\s+([a-z][a-z-]*)(?![\w:/.@-])/g)) found.add(m[1]!);
    }
    const unknown = [...found].filter((c) => !known.has(c));
    expect(unknown, `${rel} names jobhunt subcommands that are not in the commands table`).toEqual([]);
  });

  it('actually finds subcommands (guards the extraction)', () => {
    const found = new Set<string>();
    for (const chunk of codeText(readAllDocs())) {
      for (const m of chunk.matchAll(/(?:^|[\s$(])jobhunt\s+([a-z][a-z-]*)(?![\w:/.@-])/g)) found.add(m[1]!);
    }
    for (const c of ['service', 'open', 'doctor', 'register', 'bootstrap', 'humanize', 'import-proficiently']) expect(found.has(c), c).toBe(true);
  });

  it('every registered command is documented in the README or wiki', () => {
    const readme = readAllDocs();
    for (const name of Object.keys(commands)) expect(readme, `jobhunt ${name}`).toContain(`jobhunt ${name}`);
  });

  it('every service subcommand named in the docs exists', () => {
    const service = fs.readFileSync(path.join(root, 'src/cli/service.ts'), 'utf8');
    const known = /const known = \[([^\]]+)\]/.exec(service)?.[1]?.match(/'([a-z]+)'/g)?.map((s) => s.slice(1, -1)) ?? [];
    expect(known.length).toBeGreaterThan(5);
    for (const rel of DOCS) {
      for (const chunk of codeText(read(rel))) {
        for (const m of chunk.matchAll(/jobhunt service ([a-z]+)/g)) expect(known, `${rel}: jobhunt service ${m[1]}`).toContain(m[1]);
      }
    }
  });
});

describe('links', () => {
  it.each(DOCS)('%s: relative links and anchors resolve', (rel) => {
    const text = read(rel).replace(/```[\s\S]*?```/g, '');
    const dir = path.dirname(path.join(root, rel));
    const broken: string[] = [];
    for (const m of text.matchAll(/\[[^\]]*\]\(([^)\s]+)\)/g)) {
      const target = m[1]!;
      if (/^[a-z][a-z0-9+.-]*:/i.test(target)) continue;
      const [filePart, anchor] = target.split('#') as [string, string | undefined];
      const resolved = filePart === '' ? path.join(root, rel) : path.resolve(dir, filePart);
      if (!fs.existsSync(resolved)) { broken.push(`${target} (no such file)`); continue; }
      if (anchor !== undefined && resolved.endsWith('.md')) {
        const slugs = headings(fs.readFileSync(resolved, 'utf8')).map(slug);
        if (!slugs.includes(anchor)) broken.push(`${target} (no heading "${anchor}")`);
      }
    }
    expect(broken).toEqual([]);
  });
});

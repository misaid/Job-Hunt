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
const CHECKLIST = 'docs/jobhunt-smoke-checklist.md';
const DOCS = [README, CLAUDE_DOC, CHECKLIST];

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

describe('README and wiki structure', () => {
  // The README is a short overview; the detail lives in docs/wiki, so these checks read both.
  const readme = readAllDocs();
  const titles = headings(readme);
  const has = (title: string): boolean => titles.some((t) => t.toLowerCase() === title.toLowerCase());

  it.each([
    'Quick start',
    'Requirements',
    'Install and first run',
    'The jobhunt flow',
    'The background service',
    'One browser, many agents',
    'Message variants: M, F and N codes',
    'Humanizer',
    'Fixed apply rules',
    'Importing from the Proficiently plugin',
    'Troubleshooting',
    'Updating and maintainers',
    'Credits',
    'Licenses',
  ])('has a "%s" section', (title) => {
    expect(has(title), `missing heading "${title}"; found: ${titles.join(' | ')}`).toBe(true);
  });

  it('puts Quick start first and Requirements before Install', () => {
    const idx = (t: string): number => titles.findIndex((x) => x.toLowerCase() === t.toLowerCase());
    expect(idx('Quick start')).toBeLessThan(idx('Requirements'));
    expect(idx('Requirements')).toBeLessThan(idx('Install and first run'));
    expect(idx('Install and first run')).toBeLessThan(idx('The background service'));
  });

  it('is named jobhunt, not linkedin-mcp', () => {
    expect(read(README).split('\n')[0]).toBe('# jobhunt');
    expect(readme).not.toMatch(/^# LinkedIn Outreach MCP/m);
  });

  it('lists the requirements the install depends on', () => {
    for (const needle of ['Node >= 22.13', 'Claude Code', 'Claude in Chrome', 'Indeed connector', 'pdflatex', 'systemd', 'launchd', 'Windows', 'WSL']) {
      expect(readme, `Requirements should mention ${needle}`).toContain(needle);
    }
  });

  it('documents every service subcommand and the related commands', () => {
    for (const sub of ['install', 'start', 'stop', 'restart', 'status', 'uninstall', 'logs']) {
      expect(readme, `jobhunt service ${sub}`).toContain(`jobhunt service ${sub}`);
    }
    for (const cmd of ['jobhunt open', 'jobhunt doctor', 'jobhunt login', 'jobhunt register', 'jobhunt bootstrap', 'jobhunt import-proficiently']) {
      expect(readme, cmd).toContain(cmd);
    }
    expect(readme).toContain('loginctl enable-linger $USER');
    expect(readme).toContain('node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js"');
    expect(readme).toContain('`/jobhunt:setup`');
    expect(readme).toContain('~/.jobhunt');
    expect(readme).toContain('JOBHUNT_DIR');
    expect(readme).toContain('~/.local/share/linkedin-mcp');
    expect(readme).toContain('8787');
    expect(readme).toContain('8788');
  });

  it('describes the plugin-update procedure and the login stop/start sequence', () => {
    expect(readme).toMatch(/jobhunt service install[\s\S]{0,80}jobhunt service status/);
    expect(readme).toContain('path matches: no');
    expect(readme).toMatch(/jobhunt service stop\njobhunt login\njobhunt service start/);
  });

  it('lists exactly the variables the service unit receives and drops the drop-in workaround', () => {
    const section = readme.slice(readme.indexOf('**Which variables reach the service.**'));
    const paragraph = section.slice(0, section.indexOf('\n'));
    for (const key of SERVICE_ENV_ALLOWLIST) expect(paragraph).toContain(`\`${key}\``);
    expect(paragraph).toMatch(/LINKEDIN_MCP_ROTATE_DASHBOARD_TOKEN`? never is/);
    expect(paragraph).toContain('jobhunt service install` again');
    expect(readme).not.toMatch(/drop-in/i);
    expect(readme).not.toContain('systemctl --user edit');
  });

  it('documents the browser wait, the queue and the humanizer switches', () => {
    expect(readme).toContain('LINKEDIN_MCP_BROWSER_WAIT_MS');
    expect(readme).toContain('180');
    expect(readme).toContain('browserQueue');
    expect(readme).toContain('JOBHUNT_REQUIRE_HUMANIZER');
    expect(readme).toContain('HUMANIZER_REQUIRED');
    expect(readme).toContain('humanized.json');
    expect(readme).toContain('skippedByUser');
    expect(readme).toContain('--skipped-by-user');
    expect(readme).toContain('form-gate');
  });

  it('explains the variant code prefixes', () => {
    for (const code of ['M1', 'F1', 'N1']) expect(readme).toContain(code);
    expect(readme).toMatch(/never changed or reused/i);
  });

  it('lists every known humanizer gap', () => {
    const gaps = [
      /text typed through `javascript_tool` \(and any browser route other than form_input and computer typing\) is not inspected/i,
      /Read thread and draft/,
      /prepareMessage with the humanizer gate skipped/,
      /20 or more words/,
      /scheduled routines bypass the gate/i,
      /fills\.tex/,
      /`record_humanized` is open to any connected client/,
    ];
    for (const gap of gaps) expect(readme, `known gap ${gap}`).toMatch(gap);
  });

  it('warns maintainers to rebuild before the plugin tests, and says so in gates.test.ts', () => {
    const sentence = 'rebuild (`npm run build`) after editing src/ before running the plugin tests';
    expect(readme).toContain(sentence);
    expect(read('tests/plugin/gates.test.ts').slice(0, 1200)).toContain(sentence);
  });

  it('states the fixed apply rules', () => {
    expect(readme).toMatch(/never clicks Submit/i);
    expect(readme).toMatch(/never ticks a privacy/i);
    expect(readme).toMatch(/parallel/i);
    expect(readme).toMatch(/parked/i);
    expect(readme).toMatch(/tabs it opened itself/i);
  });

  it('keeps the existing tool reference, dashboard docs and credits', () => {
    for (const needle of ['search_people', 'prepare_message', 'mcp_status', 'LINKEDIN_MCP_DASHBOARD_PORT', 'dashboard-token', 'proficiently-claude-skills', 'blader/humanizer', 'UPSTREAM.json', 'proficiently-claude-skills-MIT.txt', 'import-proficiently']) {
      expect(readme, needle).toContain(needle);
    }
  });

  it('mentions upstream licensing and the maintainer notes', () => {
    expect(readme).toMatch(/no LICENSE file|without a LICENSE file/i);
    expect(readme).toContain('.claude-plugin/plugin.json');
    expect(readme).toContain('npm run vendor:upstream -- --update');
  });

  it('has no stale guidance', () => {
    // ~/.proficiently appears only as the import source.
    for (const line of readme.split('\n').filter((l) => l.includes('.proficiently'))) {
      expect(line, `stale ~/.proficiently line: ${line}`).toMatch(/import|Proficiently|old/i);
    }
    expect(readme).not.toMatch(/npm run dashboard\s+# http/);
    expect(readme).not.toMatch(/^`npm run serve` turns the MCP/m);
  });
});

describe('connect docs', () => {
  const doc = read(CLAUDE_DOC);

  it('documents the local service path with jobhunt register', () => {
    expect(doc).toContain('jobhunt register');
    expect(doc).toContain('http://127.0.0.1:8788/mcp');
    expect(doc).toContain('claude mcp add --transport http --scope user jobhunt');
    expect(doc).toContain('Authorization: Bearer');
    expect(doc).toContain('****');
    expect(doc).toContain('clients.json');
    expect(doc).toContain('tailscale');
  });
});

describe('smoke checklist', () => {
  const file = path.join(root, CHECKLIST);

  it('exists with checkbox items that each have steps and an expected result', () => {
    expect(fs.existsSync(file)).toBe(true);
    const text = read(CHECKLIST);
    const items = text.match(/^- \[ \] \*\*/gm) ?? [];
    expect(items.length).toBeGreaterThanOrEqual(18);
    expect(text.match(/^\s+Steps:/gm)?.length).toBe(items.length);
    expect(text.match(/^\s+Expected:/gm)?.length).toBe(items.length);
  });

  it.each([
    ['marketplace install', /marketplace add misaid\/linkedin-mcp/],
    ['search for jobs', /search for IT support jobs/],
    ['apply-now and campaign-first', /apply now[\s\S]*campaign first/i],
    ['Board column', /\*\*Campaign started\*\*/],
    ['submitted twice', /submitted" twice/i],
    ['reboot', /reboot the machine/],
    ['kill the service', /kill -9/],
    ['two sessions at once', /Two sessions ask for LinkedIn at once/],
    ['queue visible', /browserQueue/],
    ['prepare_message refused', /HUMANIZER_REQUIRED/],
    ['form hook 25 words', /25-word/],
    ['compile refused', /refusing to compile/],
    ['jobhunt open exits promptly', /`jobhunt open` exits promptly/],
    ['status after simulated update', /path matches: no/],
    ['login stop/start', /jobhunt service stop[\s\S]*jobhunt login[\s\S]*jobhunt service start/],
    ['systemd-analyze', /systemd-analyze --user verify/],
    ['plutil', /plutil -lint/],
    ['form_input argument names', /mcp__claude-in-chrome__form_input/],
    ['headless Linux', /Headless Linux/],
  ])('covers %s', (_name, pattern) => {
    expect(read(CHECKLIST)).toMatch(pattern);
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
    for (const c of ['service', 'open', 'doctor', 'login', 'register', 'bootstrap', 'humanize', 'import-proficiently']) expect(found.has(c), c).toBe(true);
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

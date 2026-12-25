import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const skillPath = (name: string): string => path.join(root, 'skills', name, 'SKILL.md');
const skill = (name: string): string => fs.readFileSync(skillPath(name), 'utf8');
const FLOW = ['search', 'campaign', 'apply', 'submitted', 'setup', 'network-scan', 'tailor-resume', 'cover-letter'] as const;

describe('tool names cited in the flow skills exist', () => {
  // Registered MCP tool names, read from the source text: registerTool(server, deps, 'name', ...).
  const registered = new Set<string>();
  for (const dir of ['src/tools', 'src/mcp']) {
    for (const file of fs.readdirSync(path.join(root, dir))) {
      if (!file.endsWith('.ts')) continue;
      const src = fs.readFileSync(path.join(root, dir, file), 'utf8');
      for (const m of src.matchAll(/registerTool\(\s*server,\s*deps,\s*'([a-z_]+)'/g)) registered.add(m[1]!);
    }
  }
  // Claude in Chrome tools (mcp__claude-in-chrome__*) are not ours; Indeed connector tools are cited with their full prefix.
  const chrome = new Set([
    'tabs_context_mcp', 'tabs_create_mcp', 'tabs_close_mcp', 'navigate', 'read_page', 'find', 'form_input',
    'javascript_tool', 'get_page_text', 'computer', 'upload_image',
  ]);
  // Not tools: a Board stage, a workplaceType value and the Greenhouse iframe id.
  // careers_url, last_checked, last_found_roles and not_found are fields of network-scan's company cache.
  const notTools = new Set(['campaign_started', 'on_site', 'grnhse_iframe', 'careers_url', 'last_checked', 'last_found_roles', 'not_found']);

  it('found the registered tool list', () => {
    for (const name of ['save_discovered_job', 'score_job_fit', 'record_submission', 'record_humanized', 'create_campaign_from_job', 'auth_status']) {
      expect(registered.has(name), name).toBe(true);
    }
    expect(registered.size).toBeGreaterThan(40);
  });

  it.each(FLOW)('%s cites only real tools', (name) => {
    const text = skill(name);
    const cited = [...text.matchAll(/`([a-z]+(?:_[a-z]+)+)`/g)].map((m) => m[1]!);
    const unknown = cited.filter((id) => !registered.has(id) && !chrome.has(id) && !notTools.has(id));
    expect(unknown).toEqual([]);
  });

  it('the Indeed connector tools are cited with their real prefix', () => {
    const text = skill('search');
    for (const m of text.matchAll(/mcp__claude_ai_Indeed__([a-z_]+)/g)) {
      expect(['search_jobs', 'get_job_details', 'get_company_data', 'get_resume']).toContain(m[1]);
    }
  });

  it('the connection caps the skills state match the configured defaults', () => {
    expect(fs.readFileSync(path.join(root, 'src/config.ts'), 'utf8')).toMatch(/invitesPerDay: 10[\s\S]*invitesPerWeek: 40/);
    for (const name of ['campaign', 'submitted']) {
      expect(skill(name), name).toMatch(/10 a day/);
      expect(skill(name), name).toMatch(/40 a week/);
    }
  });
});

describe('own tabs only: no skill works in an existing tab', () => {
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = walk(path.join(root, 'skills')).filter((f) => f.endsWith('.md'));

  it('no skill file mentions the active tab or an "apply current" mode', () => {
    expect(skill('apply')).not.toMatch(/apply current|"current"|argument-hint:.*current/);
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/active browser tab|active tab|current browser tab|already open in the active/i);
    }
  });
});

describe('shared files the skills point to', () => {
  it.each(['tailor-resume', 'cover-letter'])('%s uses the shared humanizer gate and compile script', (name) => {
    expect(skill(name)).toContain('skills/shared/references/humanizer-gate.md');
    expect(fs.existsSync(path.join(root, 'skills', 'shared', 'scripts', 'compile-latex.sh'))).toBe(true);
    expect(fs.readFileSync(path.join(root, 'skills', 'shared', 'references', 'humanizer-gate.md'), 'utf8')).toContain('skills/shared/scripts/compile-latex.sh');
  });

  it.each(['apply', 'cover-letter', 'network-scan', 'search', 'setup', 'tailor-resume'])('%s points to the shared permissions file instead of repeating it', (name) => {
    expect(skill(name)).toContain('skills/shared/references/permissions.md');
    expect(skill(name)).not.toContain('"permissions"');
    expect(fs.readFileSync(path.join(root, 'skills', 'shared', 'references', 'permissions.md'), 'utf8')).toContain('"permissions"');
  });
});

describe('job description gate', () => {
  it.each(['search', 'tailor-resume', 'cover-letter', 'apply', 'apply-queue'])('%s references the shared gate, and the gate file exists', (name) => {
    expect(skill(name)).toContain('job-description-gate.md');
    expect(fs.existsSync(path.join(root, 'skills', 'shared', 'references', 'job-description-gate.md'))).toBe(true);
  });
});

describe('nothing under skills/ tells the agent to click Submit', () => {
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = walk(path.join(root, 'skills')).filter((f) => f.endsWith('.md'));

  /** Each match of "click Submit" with the sentence around it, markdown emphasis and list markers removed. */
  function clickSubmitSentences(text: string): string[] {
    const found: string[] = [];
    for (const line of text.split('\n')) {
      if (!/click\s+(the\s+)?submit/i.test(line)) continue;
      const plain = line.replace(/\*+/g, '').replace(/^\s*(?:[-*]|\d+\.)\s+/, '');
      for (const sentence of plain.split(/(?<=[.!?:])\s+/)) {
        if (/click\s+(the\s+)?submit/i.test(sentence)) found.push(sentence.trim());
      }
    }
    return found;
  }

  it('the helper accepts only "Never ..." sentences', () => {
    expect(clickSubmitSentences('- **Never click Submit.** Fill up to the review page.')).toEqual(['Never click Submit.']);
    expect(clickSubmitSentences('3. **Stop.** Do not click Submit, Send.')).toEqual(['Do not click Submit, Send.']);
    expect(clickSubmitSentences('When approval arrives, click Submit, then log it.')).toEqual(['When approval arrives, click Submit, then log it.']);
  });

  it('only a sentence that begins with Never may mention clicking Submit', () => {
    expect(files.length).toBeGreaterThan(5);
    for (const f of files) {
      for (const sentence of clickSubmitSentences(fs.readFileSync(f, 'utf8'))) {
        expect(sentence, `${path.relative(root, f)}: "${sentence}"`).toMatch(/^never\b/i);
      }
    }
  });
});

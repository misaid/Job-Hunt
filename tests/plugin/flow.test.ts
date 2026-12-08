import { readAllDocs } from './doc-text.js';
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it } from 'vitest';

const root = path.resolve(__dirname, '../..');
const skillPath = (name: string): string => path.join(root, 'skills', name, 'SKILL.md');
const skill = (name: string): string => fs.readFileSync(skillPath(name), 'utf8');
const FLOW = ['search', 'campaign', 'apply', 'submitted', 'setup'] as const;

function frontmatter(text: string): Record<string, string> {
  const match = /^---\n([\s\S]*?)\n---\n/.exec(text);
  if (!match) throw new Error('no frontmatter');
  const out: Record<string, string> = {};
  for (const line of match[1]!.split('\n')) {
    const m = /^([a-z-]+):\s*(.*)$/.exec(line);
    if (m) out[m[1]!] = m[2]!.replace(/^["']|["']$/g, '');
  }
  return out;
}

/** The slice of `text` from the first heading line containing `heading` up to the next heading of the same level. */
function section(text: string, heading: string): string {
  const lines = text.split('\n');
  const start = lines.findIndex((l) => /^#{1,4} /.test(l) && l.includes(heading));
  if (start < 0) throw new Error(`no heading containing "${heading}"`);
  const level = /^(#+)/.exec(lines[start]!)![1]!.length;
  let end = lines.length;
  for (let i = start + 1; i < lines.length; i++) {
    const m = /^(#+) /.exec(lines[i]!);
    if (m && m[1]!.length <= level) { end = i; break; }
  }
  return lines.slice(start, end).join('\n');
}

function inOrder(text: string, phrases: string[]): void {
  let from = 0;
  for (const phrase of phrases) {
    const at = text.indexOf(phrase, from);
    expect(at, `"${phrase}" should appear (in order) after position ${from}`).toBeGreaterThanOrEqual(0);
    from = at + phrase.length;
  }
}

describe('frontmatter', () => {
  it.each(['campaign', 'submitted'])('%s is a new skill whose name equals its folder and has a description', (name) => {
    const fm = frontmatter(skill(name));
    expect(fm.name).toBe(name);
    expect(fm.description.length).toBeGreaterThan(20);
  });

  it.each(FLOW)('%s keeps a name equal to its folder and a description', (name) => {
    const fm = frontmatter(skill(name));
    expect(fm.name).toBe(name);
    expect(fm.description.length).toBeGreaterThan(20);
  });

  it('routes plain search requests to search', () => {
    const d = frontmatter(skill('search')).description;
    expect(d).toMatch(/search for .* jobs/i);
    expect(d).toMatch(/Edmonton and Calgary/);
  });

  it('routes "start a campaign for this job" to campaign', () => {
    expect(frontmatter(skill('campaign')).description).toMatch(/start a campaign for this job/i);
  });

  it('routes "I submitted ..." and "it\'s submitted" to submitted', () => {
    const d = frontmatter(skill('submitted')).description;
    expect(d).toMatch(/I submitted the application for/i);
    expect(d).toMatch(/it's submitted/i);
  });

  it('no other skill description claims the search or submitted phrases', () => {
    for (const other of ['apply', 'setup', 'tailor-resume', 'cover-letter', 'network-scan']) {
      const d = frontmatter(skill(other)).description;
      expect(d, other).not.toMatch(/search for .* jobs/i);
      expect(d, other).not.toMatch(/submitted/i);
    }
  });
});

describe('search', () => {
  const text = skill('search');

  it('accepts several titles and several locations in one request', () => {
    expect(text).toMatch(/several job titles and several locations/i);
    expect(text).toMatch(/every title \/ location pairing|each title and location pairing/i);
  });

  it('has a source table naming the tool for each source', () => {
    const table = section(text, 'Sources');
    expect(table).toMatch(/Indeed connector/);
    expect(table).toMatch(/mcp__claude_ai_Indeed__search_jobs/);
    expect(table).toMatch(/Jobs for you/);
    expect(table).toMatch(/hiring\.cafe/);
    expect(table).toMatch(/Claude in Chrome/);
    expect(table).toMatch(/`search_jobs`/);
    expect(table).toMatch(/owned Chrome tab/i);
    expect(table).toMatch(/deprecated headless fallback/i);
    expect(table).toMatch(/your own Chrome|user's own Chrome/);
    expect(table).toMatch(/read-only/i);
    expect(table).toMatch(/own tab/i);
  });

  it('runs only available sources and lists every skipped one with its reason, never blocking', () => {
    expect(text).toMatch(/only the sources that are available/i);
    expect(text).toMatch(/every skipped source/i);
    expect(text).toMatch(/Skipped hiring\.cafe: Claude in Chrome is not connected/);
    expect(text).toMatch(/never (block|stop) on a missing source/i);
  });

  it('saves with save_discovered_job, drops history, scores with score_job_fit and the description', () => {
    expect(text).toContain('save_discovered_job');
    expect(text).toContain('job-history.md');
    expect(text).toContain('score_job_fit');
    expect(text).toMatch(/description` when (it is )?known|pass(ing)? the description/i);
    inOrder(text, ['save_discovered_job', 'score_job_fit']);
  });

  it('ranks by score and preference order and shows source and score on each row', () => {
    expect(text).toMatch(/preference order/i);
    expect(text).toMatch(/fit\.total/);
    expect(text).toMatch(/\| Source \| Score \|/);
  });

  it('then asks apply now, campaign first or skip for each job or batch', () => {
    expect(text).toMatch(/apply now/i);
    expect(text).toMatch(/campaign first/i);
    expect(text).toMatch(/skip/i);
    expect(text).toMatch(/per job \(or per batch\)|for each job or batch/i);
    expect(text).toMatch(/\/jobhunt:campaign/);
    expect(text).toMatch(/\/jobhunt:apply/);
  });

  it('keeps the upstream context-safety rule for listing pages', () => {
    expect(text).toMatch(/get_page_text/);
    expect(text).toMatch(/javascript_tool/);
  });
});

describe('campaign', () => {
  const text = skill('campaign');

  it('creates the campaign with create_campaign_from_job and passes jobDescription for non-LinkedIn sources', () => {
    expect(text).toContain('create_campaign_from_job');
    expect(text).toMatch(/jobDescription/);
    expect(text).toMatch(/non-LinkedIn/);
  });

  it('moves the job to the campaign_started Board stage without counting it as applied', () => {
    expect(text).toContain('campaign_started');
    expect(text).toMatch(/Campaign started/);
    expect(text).toMatch(/not counted as applied|not applied/i);
  });

  it('sends connection requests WITHOUT a note, within the 10 a day and 40 a week caps', () => {
    expect(text).toMatch(/WITHOUT a note/);
    expect(text).toMatch(/10 a day/);
    expect(text).toMatch(/40 a week/);
    expect(text).toContain('prepare_connection_requests');
    expect(text).toContain('send_connection_request');
    inOrder(text, ['prepare_connection_requests', 'send_connection_request']);
  });

  it('reports first-degree connections', () => {
    expect(text).toMatch(/first-degree/i);
  });

  it('drafts messages only after the full humanizer and record_humanized, and sends only on approval', () => {
    const msg = section(text, 'Messages');
    inOrder(msg, ['get_outreach_context', 'humanizer', 'record_humanized', 'prepare_message', 'send_message']);
    expect(msg).toMatch(/full humanizer/i);
    expect(msg).toMatch(/all 25 patterns/i);
    expect(msg).toMatch(/only after the user approves/i);
    expect(msg).toContain('prepare_follow_up');
  });

  it('explains variant codes and that they are never reused', () => {
    expect(text).toMatch(/M<n>/);
    expect(text).toMatch(/F<n>/);
    expect(text).toMatch(/N<n>/);
    expect(text).toMatch(/never reused/);
    expect(text).toContain('list_variants');
  });

  it('checks the LinkedIn session first', () => {
    inOrder(text, ['auth_status', 'create_campaign_from_job']);
  });
});

describe('apply', () => {
  const text = skill('apply');
  const rules = section(text, 'Fixed rules');

  it('puts the fixed rules block before the workflow', () => {
    expect(text.indexOf('## Fixed rules')).toBeGreaterThan(-1);
    expect(text.indexOf('## Fixed rules')).toBeLessThan(text.indexOf('## Workflow'));
  });

  it('rule 1: never clicks submit', () => {
    expect(rules).toMatch(/Never click Submit/i);
    expect(rules).toMatch(/the user submits/i);
  });

  it('rule 2: never ticks privacy or consent boxes', () => {
    expect(rules).toMatch(/Never tick (a )?privacy or consent box/i);
    expect(rules).toMatch(/leave (them|it) for the user/i);
  });

  it('rule 3: applications run in parallel', () => {
    expect(rules).toMatch(/parallel/i);
  });

  it('rule 4: a blocked job is parked and revisited after the others reach review', () => {
    expect(rules).toMatch(/parked/i);
    expect(rules).toMatch(/revisit(ed)? (it )?after the others reach (their )?review/i);
  });

  it('rule 5: own tabs only', () => {
    expect(rules).toMatch(/own tabs? only|only in tabs? you opened/i);
  });

  it('rule 6: humanize resume edits, cover letter body and all open-ended answers once each, never facts or placeholders', () => {
    expect(rules).toMatch(/resume edits/i);
    expect(rules).toMatch(/cover letter body/i);
    expect(rules).toMatch(/open-ended answers/i);
    expect(rules).toMatch(/once each/i);
    expect(rules).toMatch(/never (the )?facts or placeholders/i);
  });

  it('batches all open-ended answers into ONE humanizer pass and ONE record_humanized call before filling', () => {
    expect(text).toMatch(/ONE humanizer pass/);
    expect(text).toMatch(/ONE `record_humanized` call/);
    expect(text).toMatch(/20 or more words/);
    expect(text).toContain('record_humanized');
    const records = text.indexOf('ONE `record_humanized` call');
    expect(records).toBeLessThan(text.indexOf('### Step 7'));
  });

  it('no longer tells the agent to accept consent, check the privacy box or submit', () => {
    expect(text).not.toMatch(/Arbitration\/terms agreements → Accept/);
    expect(text).not.toMatch(/AI transcription consent → Accept/);
    expect(text).not.toMatch(/Ask the user for explicit confirmation before submitting/);
    expect(text).not.toMatch(/Do NOT click Submit\/Send until the user confirms/);
    const fillPage = fs.readFileSync(path.join(root, 'skills', 'apply', 'scripts', 'fill-page.md'), 'utf8');
    expect(fillPage).not.toMatch(/check it via `form_input`/);
    expect(fillPage).toMatch(/Never tick/i);
  });

  it('fills in the user\'s own Chrome up to the review page and hands over to submitted', () => {
    expect(text).toMatch(/review page/i);
    expect(text).toMatch(/\/jobhunt:submitted/);
    expect(text).toMatch(/Claude in Chrome/);
  });

  it('keeps the upstream ATS steps', () => {
    for (const ats of ['Lever', 'Greenhouse', 'Workday']) expect(text).toContain(ats);
    expect(text).toContain('Field Matching Reference');
  });
});

describe('submitted', () => {
  const text = skill('submitted');

  it('calls record_submission and only mentions add_applied_job to forbid it', () => {
    expect(text).toContain('record_submission');
    const mentions = text.match(/add_applied_job/g) ?? [];
    const forbidden = text.match(/Never use `add_applied_job`/g) ?? [];
    expect(mentions.length).toBe(forbidden.length);
  });

  it('says nothing was duplicated when alreadyRecorded is true', () => {
    expect(text).toContain('alreadyRecorded');
    expect(text).toMatch(/nothing was duplicated/i);
    expect(text).toMatch(/no second round/i);
  });

  it('for jobs with no campaign, starts the campaign explicitly and sends connection requests within caps', () => {
    expect(text).toMatch(/had no campaign/i);
    expect(text).toMatch(/does not create a campaign|no campaign/i);
    expect(text).toMatch(/create_campaign_from_job|add_campaign_for_job/);
    expect(text).toContain('search_people');
    expect(text).toContain('prepare_connection_requests');
    expect(text).toMatch(/WITHOUT a note/);
    expect(text).toMatch(/10 a day/);
    expect(text).toMatch(/40 a week/);
    expect(text).toMatch(/first-degree/i);
  });

  it('for campaign_started jobs only moves to Applied, with no second round', () => {
    expect(text).toContain('campaign_started');
    expect(text).toMatch(/does not send a second round|no second round/i);
  });

  it('leaves messages as drafts for approval', () => {
    expect(text).toMatch(/drafts/i);
    expect(text).toMatch(/only after the user approves/i);
    expect(text).toContain('record_humanized');
  });

  it('logs the job folder and job-history.md', () => {
    expect(text).toContain('applied.md');
    expect(text).toContain('job-history.md');
  });
});

describe('setup', () => {
  const text = skill('setup');

  it('runs inline when the data folder is missing', () => {
    expect(text).toMatch(/~\/\.jobhunt/);
    expect(text).toMatch(/inline/i);
  });

  it('asks for the resume variants folder and optional base cover letter and registers them as sources', () => {
    expect(text).toMatch(/folder of resume variants/i);
    expect(text).toMatch(/base cover letter/i);
    expect(text).toMatch(/jobhunt humanize register-source/);
    expect(text).toMatch(/optional/i);
    expect(text).toMatch(/pdflatex/);
  });

  it('covers the interview, preferences, answer bank and save_my_profile', () => {
    expect(text).toMatch(/interview/i);
    expect(text).toMatch(/preferences/i);
    expect(text).toMatch(/answer bank/i);
    expect(text).toContain('application-data.md');
    expect(text).toContain('save_my_profile');
  });

  it('runs doctor and reports gaps (Indeed connector, LinkedIn session, Claude in Chrome) without stopping', () => {
    expect(text).toContain('jobhunt doctor');
    expect(text).toMatch(/Indeed connector/);
    expect(text).toContain('auth_status');
    expect(text).toMatch(/Claude in Chrome/);
    expect(text).toMatch(/without stopping|never stop/i);
  });

  it('lists the CLI commands in order: bootstrap, login, service install, register, open', () => {
    const steps = section(text, 'Install the service');
    inOrder(steps, [
      'jobhunt bootstrap',
      'jobhunt login',
      'jobhunt service install',
      'jobhunt register',
      'jobhunt open',
    ]);
  });

  it('builds on first run and invokes the CLI by its full form', () => {
    expect(text).toContain('cd "${CLAUDE_PLUGIN_ROOT}" && npm ci && npm run build && node dist/cli-main.js bootstrap');
    expect(text).toContain('node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js" <command>');
    expect(text).toMatch(/may not be on `?PATH`?/i);
  });

  it('decides about the service from jobhunt service status, not from reusedExisting alone', () => {
    expect(text).toContain('jobhunt service status');
    expect(text).toMatch(/not from `?reusedExisting`? alone|not on `?reusedExisting`? alone/i);
    expect(text).toMatch(/dashboard address/i);
  });

  it('handles plugin-update path drift', () => {
    expect(text).toMatch(/path mismatch|path matches: no/i);
    expect(text).toMatch(/rerun the build and `?jobhunt service install`?/i);
  });

  it('offers jobhunt import-proficiently when ~/.proficiently exists', () => {
    expect(text).toContain('jobhunt import-proficiently');
    expect(text).toContain('~/.proficiently');
  });

  it('points at the right humanizer rule: fills only, never body prose', () => {
    expect(text).toMatch(/never (register|run `?register-source`? on) .*(prose|text you wrote)|never for text you wrote/i);
  });
});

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
  const notTools = new Set(['campaign_started', 'on_site', 'grnhse_iframe']);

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

  it('cited result fields and parameters exist in the source', () => {
    const jobs = fs.readFileSync(path.join(root, 'src/tools/jobs.ts'), 'utf8');
    const repo = fs.readFileSync(path.join(root, 'src/store/repository.ts'), 'utf8');
    expect(jobs).toMatch(/jobDescription/);
    expect(repo).toMatch(/alreadyRecorded/);
    expect(fs.readFileSync(path.join(root, 'src/config.ts'), 'utf8')).toMatch(/invitesPerDay: 10[\s\S]*invitesPerWeek: 40/);
    expect(skill('submitted')).toContain('alreadyRecorded');
    expect(skill('campaign')).toContain('jobDescription');
  });
});

describe('login recovery path', () => {
  const cli = 'node "${CLAUDE_PLUGIN_ROOT}/dist/cli-main.js"';

  it.each(['setup', 'search', 'campaign', 'submitted'])('%s gives service stop -> login -> service start in the full CLI form', (name) => {
    const text = skill(name);
    inOrder(text, [`${cli} service stop`, `${cli} login`, `${cli} service start`]);
  });

  it('every skill that tells the user to log in mentions that the service must be stopped', () => {
    for (const name of FLOW) {
      const text = skill(name);
      if (!/\blogin\b/.test(text)) continue;
      expect(text, name).toContain('service stop');
      expect(text, name).toContain('service start');
    }
  });

  it('setup says service status exits 1 when not installed and that this is not a failure', () => {
    expect(skill('setup')).toMatch(/`jobhunt service status` exits 1 when the service is not installed/);
    expect(skill('setup')).toMatch(/not a failure/);
  });

  it('setup logs in before installing the service on a first run', () => {
    const step = section(skill('setup'), 'Install the service');
    expect(step).toMatch(/MCP_RUNNING/);
    expect(step).toMatch(/That is why login comes before the service install/);
  });
});

describe('own tabs only: no mode works in an existing tab', () => {
  const walk = (dir: string): string[] =>
    fs.readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? walk(path.join(dir, e.name)) : [path.join(dir, e.name)]));
  const files = walk(path.join(root, 'skills')).filter((f) => f.endsWith('.md'));

  it('apply has no "current" mode and no active-tab wording anywhere under skills/', () => {
    expect(skill('apply')).not.toMatch(/apply current|"current"|argument-hint:.*current/);
    for (const f of files) {
      const text = fs.readFileSync(f, 'utf8');
      expect(text, f).not.toMatch(/active browser tab|active tab|current browser tab|already open in the active/i);
    }
  });

  it('apply asks for a URL and always opens its own tab', () => {
    expect(skill('apply')).toMatch(/ask the user to paste the job URL/i);
    expect(skill('apply')).toMatch(/never work in a tab the user already has open/i);
  });

  it('fill-page works only in the tab it is given, never creating or borrowing one', () => {
    const fill = fs.readFileSync(path.join(root, 'skills', 'apply', 'scripts', 'fill-page.md'), 'utf8');
    expect(fill).toMatch(/You already have a tab ID/);
    expect(fill).toMatch(/do not create a new tab/);
  });

  it('fill-page tells the agent not to retype an answer the humanizer hook refused', () => {
    const fill = fs.readFileSync(path.join(root, 'skills', 'apply', 'scripts', 'fill-page.md'), 'utf8');
    expect(fill).toContain('If the humanizer hook refuses an answer, do not retype it with another tool: put it in `fields_failed` and stop; the main skill humanizes and records it, then you are called again.');
  });

  it('fill-page keeps unrecorded long answers from being typed by any tool', () => {
    const fill = fs.readFileSync(path.join(root, 'skills', 'apply', 'scripts', 'fill-page.md'), 'utf8');
    expect(fill).toMatch(/never typed by any tool/);
  });
});

describe('job description hard gate', () => {
  const gate = fs.readFileSync(path.join(root, 'skills', 'shared', 'references', 'job-description-gate.md'), 'utf8');

  it('the shared gate saves the posting, re-checks it and stops when it is still empty', () => {
    expect(gate).toContain('save_job_description');
    expect(gate).toContain('get_job');
    expect(gate).toMatch(/I won't tailor or draft without it/);
    inOrder(gate, ['get_job', 'save_job_description', 'get_job']);
  });

  it.each(['search', 'tailor-resume', 'cover-letter', 'apply', 'apply-queue'])('%s runs the gate before it tailors, drafts or applies', (name) => {
    expect(skill(name)).toContain('job-description-gate.md');
  });
});

describe('locations and queued drafts', () => {
  it('tailor-resume, cover-letter and the data directory name the variant and base letter locations', () => {
    expect(skill('tailor-resume')).toContain('DATA_DIR/resume/variants/');
    expect(skill('tailor-resume')).toContain('variants.md');
    expect(skill('cover-letter')).toContain('DATA_DIR/cover-letter/base-letter.tex');
    const dir = fs.readFileSync(path.join(root, 'skills', 'shared', 'references', 'data-directory.md'), 'utf8');
    expect(dir).toContain('variants/');
    expect(dir).toContain('base-letter.tex');
    expect(dir).not.toContain('Your resume PDF/DOCX');
    const pre = fs.readFileSync(path.join(root, 'skills', 'shared', 'references', 'prerequisites.md'), 'utf8');
    expect(pre).toContain('DATA_DIR/resume/variants/*');
  });

  it('submitted checks list_approvals before drafting and handles a skipped job', () => {
    const text = skill('submitted');
    expect(text).toContain('list_approvals');
    expect(text).toMatch(/pending/);
    expect(text).toMatch(/`skipped`/);
    expect(text).toMatch(/ask whether to reopen it/);
    inOrder(text, ['list_approvals', 'prepare_message']);
  });

  it('campaign says people are held back by the default of five per job and can be sent later', () => {
    const text = skill('campaign');
    expect(text).toMatch(/held back by the default of five per job/);
    expect(text).toMatch(/can ask for more/);
    expect(text).toMatch(/later pass can send the rest/);
  });

  it('the flow docs list Campaign before Apply', () => {
    const readme = readAllDocs();
    const flow = readme.slice(readme.indexOf('# The jobhunt flow'));
    expect(flow.indexOf('**Campaign**')).toBeGreaterThan(-1);
    expect(flow.indexOf('**Campaign**')).toBeLessThan(flow.indexOf('**Apply**'));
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

describe('data-directory reference', () => {
  it('has no Cowork-style ephemeral session warning: the data folder is always JOBHUNT_DIR or ~/.jobhunt', () => {
    const dir = fs.readFileSync(path.join(root, 'skills', 'shared', 'references', 'data-directory.md'), 'utf8');
    expect(dir).not.toMatch(/Ephemeral Session|Work in a folder|\/sessions\//);
    expect(dir).toContain('## DATA_DIR Tree');
  });
});

/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { CONTENT_SRC, ENGINE_SRC, QUEUE_SRC, stubFileApis } from './engine-helpers.js';
import { useFastClock } from '../helpers/fast-clock.js';

const FORM = `<!doctype html><html><head><title>Senior Dev - Acme Corp</title><meta property="og:site_name" content="Acme Corp"></head><body>
<form id="app">
  <div class="field"><label for="first_name">First Name</label><input id="first_name" type="text"></div>
  <div class="field"><label for="email">Email</label><input id="email" type="email"></div>
  <div class="field"><label for="resume">Resume/CV</label><input id="resume" type="file"></div>
  <div class="field"><label for="gender">Gender</label><select id="gender"><option value="">Select</option><option>Female</option></select></div>
  <button type="submit" id="submit">Submit Application</button>
</form></body></html>`;

const CONTEXT = {
  profile: { id: 'default', firstName: 'Adaline', email: 'adaline@example.test', sponsorship: 'No' },
  artifacts: { status: 'matched', confidence: 'exact', reason: 'ok', dir: 'acme-2026-12-01', resumeFile: 'resume.pdf', coverLetterFile: 'cover-letter.pdf' },
};

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

function mount(opts: { send?: (msg: any) => any; chrome?: any } = {}) {
  const dom = new JSDOM(FORM, { runScripts: 'outside-only', url: 'https://boards.greenhouse.io/acme/jobs/1' });
  const win = dom.window as any;
  stubFileApis(win);
  const send = vi.fn(opts.send ?? (async (msg: any) => {
    if (msg.op === 'context') return { ok: true, status: 200, body: CONTEXT };
    if (msg.op === 'artifact') return { ok: true, status: 200, body: { fileName: msg.query.file, mime: 'application/pdf', base64: Buffer.from('%PDF-1.4').toString('base64'), bytes: 8 } };
    return { ok: false, error: { message: 'unexpected' } };
  }));
  win.chrome = opts.chrome ?? { runtime: { id: 'ext-id', sendMessage: send } };
  win.__JOBHUNT_TEST__ = true;
  win.eval(ENGINE_SRC);
  win.eval(CONTENT_SRC);
  return { win, doc: win.document as Document, send };
}

/** The panel lives in a closed shadow root; tests reach it only through the harness-only hook. */
const rootOf = (doc: Document): ShadowRoot => {
  if (!doc.getElementById('jobhunt-apply-panel')) throw new Error('panel not mounted');
  return (doc.defaultView as any).__jobhuntApplyTest.root as ShadowRoot;
};
/** A user action: a trusted-like event delivered through the panel's guard. */
const press = (win: any, el: Element) => win.__jobhuntApplyTest.fire(el, 'click');
const typeInto = (win: any, el: Element) => win.__jobhuntApplyTest.fire(el, 'input');
/** A page script's action: a real but untrusted DOM event. */
const forge = (win: any, el: Element) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
const button = (doc: Document, text: string) => Array.from(rootOf(doc).querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
const panelText = (doc: Document) => rootOf(doc).textContent ?? '';

describe('apply panel (content.js)', () => {
  it('mounts once, says it never auto-submits, and asks the service for context', async () => {
    const { win, doc, send } = mount();
    await flush();
    expect(panelText(doc)).toContain('Never auto-submits');
    expect(panelText(doc)).toContain('4 fields, 3 mapped');
    expect(send).toHaveBeenCalledWith({ type: 'jobhunt:apply', op: 'context', query: { url: 'https://boards.greenhouse.io/acme/jobs/1', company: 'Acme Corp' } });
    expect(panelText(doc)).toContain('acme-2026-12-01');
    expect(panelText(doc)).toContain('resume.pdf, cover-letter.pdf');
    expect(button(doc, 'Fill mapped fields').disabled).toBe(false);
    win.eval(CONTENT_SRC);
    expect(doc.querySelectorAll('#jobhunt-apply-panel')).toHaveLength(1);
    expect(Object.keys(win).filter((k) => /profile|artifacts/i.test(k))).toEqual([]);
  });

  it('keeps Fill disabled and says so when the service is unreachable', async () => {
    const { doc } = mount({ send: async () => ({ ok: false, error: { message: 'native bridge not connected' } }) });
    await flush();
    expect(panelText(doc)).toContain('Jobhunt service not reachable');
    expect(button(doc, 'Fill mapped fields').disabled).toBe(true);
  });

  it('survives a missing or throwing extension context', async () => {
    const throwing = { runtime: { id: 'x', sendMessage: () => { throw new Error('Extension context invalidated.'); } } };
    const a = mount({ chrome: throwing });
    await flush();
    expect(panelText(a.doc)).toContain('Jobhunt service not reachable');
    const b = mount({ chrome: { runtime: {} } });
    await flush();
    expect(panelText(b.doc)).toContain('Jobhunt service not reachable');
    const c = mount({ chrome: { runtime: { id: 'x', sendMessage: () => Promise.reject(new Error('gone')) } } });
    await flush();
    expect(panelText(c.doc)).toContain('Jobhunt service not reachable');
  });

  it('treats a dashboard error status as unreachable', async () => {
    const { doc } = mount({ send: async () => ({ ok: true, status: 500, body: { error: 'boom' } }) });
    await flush();
    expect(button(doc, 'Fill mapped fields').disabled).toBe(true);
  });

  it('fills mapped fields on demand, reports counts, and never touches the submit button or EEO', async () => {
    const { win, doc } = mount();
    await flush();
    const clicks = vi.fn();
    doc.getElementById('app')!.addEventListener('click', clicks);
    const submits = vi.fn();
    doc.addEventListener('submit', submits, true);
    press(win, button(doc, 'Fill mapped fields'));
    await flush();
    expect((doc.getElementById('first_name') as HTMLInputElement).value).toBe('Adaline');
    expect((doc.getElementById('email') as HTMLInputElement).value).toBe('adaline@example.test');
    expect((doc.getElementById('gender') as HTMLSelectElement).value).toBe('');
    expect(panelText(doc)).toContain('Filled 2, flagged 1, skipped 1.');
    expect(panelText(doc)).toContain('left for you');
    expect(clicks).not.toHaveBeenCalled();
    expect(submits).not.toHaveBeenCalled();
  });

  it('shows knock-out questions as quiet review rows with a status tag and a click-to-open reason', async () => {
    const dom = new JSDOM(FORM.replace('<button type="submit"', '<div class="field"><label for="spons">Will you now or in the future require sponsorship?</label><input id="spons" type="text"></div><div class="field"><label for="nowhere">Are you legally authorized to work in Germany?</label><input id="nowhere" type="text"></div><button type="submit"'), { runScripts: 'outside-only', url: 'https://boards.greenhouse.io/acme/jobs/1' });
    const win = dom.window as any;
    stubFileApis(win);
    win.chrome = { runtime: { id: 'ext-id', sendMessage: async (msg: any) => (msg.op === 'context' ? { ok: true, status: 200, body: CONTEXT } : { ok: false, error: { message: 'x' } }) } };
    win.__JOBHUNT_TEST__ = true;
    win.eval(ENGINE_SRC);
    win.eval(CONTENT_SRC);
    const doc = win.document as Document;
    await flush();
    press(win, button(doc, 'Fill mapped fields'));
    await flush();
    const rows = Array.from(rootOf(doc).querySelectorAll('.jh-flag'));
    expect(rows.length).toBeGreaterThan(0);
    const sponsorship = rows.find((r) => /sponsorship/i.test(r.textContent ?? ''))!;
    expect(sponsorship.querySelector('.jh-flag-kind')!.textContent).toBe('Sponsorship');
    expect(sponsorship.querySelector('.jh-flag-q')!.textContent).toBe('Will you now or in the future require sponsorship?');
    expect(sponsorship.querySelector('.jh-flag-tag')!.textContent).toBe('Profile: No');
    expect(rootOf(doc).textContent).not.toMatch(/KNOCK-OUT|⚠/);
    const why = sponsorship.querySelector('.jh-flag-why') as HTMLElement;
    expect(why.hidden).toBe(true);
    press(win, sponsorship);
    expect(why.hidden).toBe(false);
    expect(sponsorship.getAttribute('aria-expanded')).toBe('true');
  });

  it('attaches the matched resume through the artifact op and nothing when the match is ambiguous', async () => {
    const { win, doc, send } = mount();
    await flush();
    press(win, button(doc, 'Attach resume'));
    await flush();
    expect(send).toHaveBeenCalledWith({ type: 'jobhunt:apply', op: 'artifact', query: { dir: 'acme-2026-12-01', file: 'resume.pdf' } });
    expect((doc.getElementById('resume') as any).files).toHaveLength(1);
    expect(panelText(doc)).toContain('Attached resume.pdf.');

    const amb = mount({ send: async (m: any) => (m.op === 'context'
      ? { ok: true, status: 200, body: { profile: CONTEXT.profile, artifacts: { status: 'ambiguous', confidence: 'none', reason: 'two folders match', candidates: [] } } }
      : { ok: false, error: { message: 'no' } }) });
    await flush();
    expect(panelText(amb.doc)).toContain('two folders match');
    expect(button(amb.doc, 'Attach resume').hidden).toBe(true);
    expect((amb.doc.getElementById('resume') as any).files).toHaveLength(0);
  });

  it('puts the matched resume in the empty resume box when Fill runs, without a separate click', async () => {
    const { win, doc } = mount();
    await flush();
    press(win, button(doc, 'Fill mapped fields'));
    await flush();
    expect((doc.getElementById('resume') as any).files).toHaveLength(1);
    expect(panelText(doc)).toContain('Attached resume.pdf.');
  });
});


const APPLY_FORM = `<!doctype html><html><head><title>Senior Dev - Acme Corp</title><meta property="og:site_name" content="Acme Corp"></head><body>
<form id="app">
  <div class="field"><label for="first_name">First Name</label><input id="first_name" type="text"></div>
  <div class="field"><label for="email">Email</label><input id="email" type="email"></div>
  <div class="field"><label for="resume">Resume/CV</label><input id="resume" type="file"></div>
  <div class="field"><label for="cover">Cover Letter</label><textarea id="cover"></textarea></div>
  <div class="field"><label for="why">Why do you want to work here?</label><textarea id="why" maxlength="500"></textarea></div>
  <div class="field"><label for="color">Favourite colour</label><input id="color" type="text"></div>
  <button type="submit" id="submit">Submit Application</button>
</form></body></html>`;

const COVER_TEXT = 'Dear Acme team,\nI would like to join you.\n';
const WHY_LABEL = 'Why do you want to work here?';
const URL_NO_QUERY = 'https://boards.greenhouse.io/acme/jobs/1';

interface Script {
  artifacts?: any;
  job?: any;
  application?: any;
  drafts?: () => any[];
  contextFor?: (msg: any) => any;
  accept?: (msg: any) => any;
  enqueue?: (msg: any) => any;
  reject?: (msg: any) => any;
  prefill?: Record<string, string>;
  resumeData?: any;
  extraHtml?: string;
  queue?: (msg: any) => any;
  queueDone?: (msg: any) => any;
  queueOpen?: (msg: any) => any;
  storage?: Record<string, any>;
  html?: string;
}

function matchedArtifacts(extra: Record<string, unknown> = {}) {
  return { status: 'matched', confidence: 'exact', reason: 'ok', dir: 'acme-2026-12-01', resumeFile: 'resume.pdf', coverLetterFile: 'cover-letter.pdf', ...extra };
}

function mountApply(script: Script = {}) {
  const dom = new JSDOM(script.html ?? (script.extraHtml ? APPLY_FORM.replace('</form>', `${script.extraHtml}</form>`) : APPLY_FORM), { runScripts: 'outside-only', url: `${URL_NO_QUERY}?gh_src=abc` });
  const win = dom.window as any;
  stubFileApis(win);
  // Route the page timers through the test's clock.
  win.setTimeout = (fn: () => void, ms?: number) => globalThis.setTimeout(fn, ms);
  win.clearTimeout = (id: any) => globalThis.clearTimeout(id);
  const sent: any[] = [];
  const reply = (body: unknown, status = 200) => ({ ok: true, status, body });
  const send = vi.fn(async (msg: any) => {
    sent.push(JSON.parse(JSON.stringify(msg)));
    if (msg.type === 'jobhunt:queue-open') return script.queueOpen ? script.queueOpen(msg) : { ok: true, opened: true, job: { company: 'Next', title: 'Role' }, count: 1 };
    switch (msg.op) {
      case 'queue': return script.queue ? script.queue(msg) : reply({ count: 0, current: null, next: null });
      case 'queueDone': return script.queueDone ? script.queueDone(msg) : reply({ count: 0, next: null, job: null });
      case 'context':
        return script.contextFor ? script.contextFor(msg) : reply({
          profile: CONTEXT.profile,
          artifacts: script.artifacts ?? matchedArtifacts(),
          job: script.job ?? null,
          application: script.application ?? null,
          resumeData: script.resumeData ?? null,
        });
      case 'application': return reply({ id: 'app_1', ...msg.body, status: msg.body.status ?? 'drafting' });
      case 'enqueue': if (script.enqueue) return script.enqueue(msg); return reply({ queued: msg.body.fields.map((f: any) => ({ id: `d_${f.id}`, fieldId: f.id })), skipped: [] });
      case 'drafts': return reply(script.drafts ? script.drafts() : []);
      case 'accept': return script.accept ? script.accept(msg) : reply({ id: msg.body.id, status: 'accepted', draft: msg.body.text, fieldId: 'jh-4', fieldLabel: WHY_LABEL, fieldType: 'textarea', updatedAt: 'now' });
      case 'reject': return script.reject ? script.reject(msg) : reply({ id: msg.body.id, status: 'cancelled', fieldId: 'jh-4', fieldLabel: WHY_LABEL, fieldType: 'textarea', updatedAt: 'now' });
      case 'artifact': return reply({ fileName: msg.query.file, mime: 'application/pdf', base64: Buffer.from('%PDF-1.4').toString('base64'), bytes: 8 });
      default: return { ok: false, error: { message: 'unexpected' } };
    }
  });
  const store: Record<string, any> = { ...(script.storage ?? {}) };
  const storage = {
    get: (key: string, cb: (got: any) => void) => cb(key in store ? { [key]: store[key] } : {}),
    set: (items: Record<string, any>) => { Object.assign(store, items); },
    remove: (key: string) => { delete store[key]; },
  };
  win.chrome = { runtime: { id: 'ext-id', sendMessage: send }, storage: { local: storage } };
  win.__JOBHUNT_TEST__ = true;
  const doc = win.document as Document;
  // Anything that reaches a page element other than through the panel is a violation.
  const pageClicks: Element[] = [];
  doc.addEventListener('click', (e) => {
    if (!(e.target as Element).closest('#jobhunt-apply-panel')) pageClicks.push(e.target as Element);
  }, true);
  const nativeClick = vi.fn();
  win.HTMLElement.prototype.click = nativeClick;
  for (const [id, value] of Object.entries(script.prefill ?? {})) (doc.getElementById(id) as HTMLTextAreaElement).value = value;
  win.eval(ENGINE_SRC);
  win.eval(QUEUE_SRC);
  win.eval(CONTENT_SRC);
  const ops = (op: string) => sent.filter((m) => m.op === op);
  return { win, doc, send, sent, ops, pageClicks, nativeClick, store };
}

const val = (doc: Document, id: string) => (doc.getElementById(id) as HTMLTextAreaElement).value;
const cardArea = (doc: Document) => rootOf(doc).querySelector('.jh-draft') as HTMLTextAreaElement;

async function tick(ms = 0): Promise<void> {
  await vi.advanceTimersByTimeAsync(ms);
  for (let i = 0; i < 5; i++) await vi.advanceTimersByTimeAsync(0);
}

function reviewDraft(extra: Record<string, unknown> = {}) {
  return { id: 'd1', fieldId: 'jh-4', fieldLabel: WHY_LABEL, fieldType: 'textarea', maxLength: 500, status: 'needs_review', draft: 'Because the mission fits.', humanized: true, needsReview: true, updatedAt: 'now', ...extra };
}

describe('apply panel application record and draft queue', () => {
  it('saves the application once with the matched files and never marks anything submitted', async () => {
    const { win, doc, ops, sent, pageClicks, nativeClick } = mountApply();
    await flush();
    expect(panelText(doc)).toContain('Never auto-submits');
    expect(ops('application')).toHaveLength(1);
    expect(ops('application')[0]).toEqual({
      type: 'jobhunt:apply',
      op: 'application',
      body: {
        company: 'Acme Corp',
        roleTitle: 'Senior Dev - Acme Corp',
        url: URL_NO_QUERY,
        status: 'drafting',
        resumePath: 'acme-2026-12-01/resume.pdf',
        coverLetterPath: 'acme-2026-12-01/cover-letter.pdf',
      },
    });

    press(win, button(doc, 'Rescan'));
    await flush();
    expect(ops('application')).toHaveLength(1);

    press(win, button(doc, 'Fill mapped fields'));
    await flush();
    expect(ops('application')).toHaveLength(2);
    const update = ops('application')[1].body;
    expect(update).toMatchObject({ id: 'app_1', status: 'ready_to_review', company: 'Acme Corp', url: URL_NO_QUERY });
    expect(Array.isArray(update.knockoutWarnings)).toBe(true);

    expect(JSON.stringify(sent)).not.toContain('submitted_manual');
    expect(JSON.stringify(sent)).not.toContain('"submitted"');
    expect(pageClicks).toEqual([]);
    expect(nativeClick).not.toHaveBeenCalled();
  });

  it('uses the context job for company, title and job id, and keeps an existing record', async () => {
    const { ops } = mountApply({
      job: { id: 'job_7', title: 'Platform Engineer', company: 'Acme Inc', url: URL_NO_QUERY, hasDescription: true },
      application: { id: 'app_9', status: 'submitted_manual' },
    });
    await flush();
    const body = ops('application')[0].body;
    expect(body).toMatchObject({ id: 'app_9', jobId: 'job_7', company: 'Acme Inc', roleTitle: 'Platform Engineer' });
    expect(body.status).toBeUndefined();
    expect(ops('enqueue')[0].body).toMatchObject({ applicationId: 'app_9', jobId: 'job_7', company: 'Acme Inc', roleTitle: 'Platform Engineer' });
  });

  it('queues only the empty written answers, with no profile data, once per page load', async () => {
    const { win, doc, ops } = mountApply();
    await flush();
    expect(ops('enqueue')).toHaveLength(1);
    const req = ops('enqueue')[0].body;
    expect(Object.keys(req).sort()).toEqual(['applicationId', 'company', 'fields', 'roleTitle', 'url']);
    expect(req.applicationId).toBe('app_1');
    expect(req.url).toBe(URL_NO_QUERY);
    expect(req.fields).toEqual([
      { id: 'jh-3', label: 'Cover Letter', type: 'textarea', required: false },
      { id: 'jh-4', label: WHY_LABEL, type: 'textarea', required: false, maxLength: 500 },
    ]);
    const wire = JSON.stringify(req);
    expect(wire).not.toMatch(/Adaline|adaline@example|sponsorship|firstName/i);
    expect(panelText(doc)).toContain('Queued 2 written answers for Claude Code. Ask Claude Code to draft the apply queue.');
    press(win, button(doc, 'Rescan'));
    await flush();
    expect(ops('enqueue')).toHaveLength(1);
  });

  it('does not queue a field the person already filled', async () => {
    const { ops } = mountApply({ prefill: { why: 'already written' } });
    await flush();
    expect(ops('enqueue')[0].body.fields.map((f: any) => f.id)).toEqual(['jh-3']);
  });

  it('does not queue the cover letter box when an existing letter is available, and pastes exactly that text on click', async () => {
    const { win, doc, ops, pageClicks, nativeClick } = mountApply({ artifacts: matchedArtifacts({ coverLetterText: COVER_TEXT }) });
    await flush();
    expect(ops('enqueue')[0].body.fields.map((f: any) => f.id)).toEqual(['jh-4']);
    expect(panelText(doc)).toContain('Queued 1 written answer for Claude Code.');
    expect(val(doc, 'cover')).toBe('');
    press(win, button(doc, 'Paste existing cover letter'));
    await flush();
    expect(val(doc, 'cover')).toBe(COVER_TEXT);
    expect(panelText(doc)).toContain('existing cover letter, review it');
    expect(val(doc, 'why')).toBe('');
    expect(pageClicks).toEqual([]);
    expect(nativeClick).not.toHaveBeenCalled();
  });

  it('hides the paste button without an existing letter text', async () => {
    const { doc } = mountApply();
    await flush();
    expect(button(doc, 'Paste existing cover letter').parentElement!.hidden).toBe(true);
  });

  it('shows a save-the-posting hint when the matched job has no description, and none when it has one', async () => {
    const missing = mountApply({ job: { id: 'job_7', title: 'Platform Engineer', company: 'Acme Inc', url: URL_NO_QUERY, hasDescription: false } });
    await flush();
    expect(panelText(missing.doc)).toContain('No job description saved for this job');
    expect(panelText(missing.doc)).toContain('save_job_description');

    const unknown = mountApply({ job: null });
    await flush();
    expect(panelText(unknown.doc)).toContain('No saved job matches this page');
    expect(panelText(unknown.doc)).not.toContain('No job description saved');

    const saved = mountApply({ job: { id: 'job_7', title: 'Platform Engineer', company: 'Acme Inc', url: URL_NO_QUERY, hasDescription: true } });
    await flush();
    expect(panelText(saved.doc)).not.toContain('No job description saved');
  });

  it('shows the hint and does not claim anything was queued when the server refuses for a missing description', async () => {
    const { doc } = mountApply({
      job: { id: 'job_7', title: 'Platform Engineer', company: 'Acme Inc', url: URL_NO_QUERY, hasDescription: true },
      enqueue: () => ({ ok: true, status: 409, body: { error: 'No job description saved for this job, so no written answers were queued.', code: 'JOB_DESCRIPTION_MISSING' } }),
    });
    await flush();
    expect(panelText(doc)).toContain('No job description saved for this job');
    expect(panelText(doc)).not.toContain('Queued');
  });

  it('does nothing with the queue when the service is unreachable', async () => {
    const { ops } = mountApply({ contextFor: () => ({ ok: false, error: { message: 'native bridge not connected' } }) });
    await flush();
    expect(ops('application')).toHaveLength(0);
    expect(ops('enqueue')).toHaveLength(0);
  });
});

describe('apply panel draft polling and review', () => {
  it('polls every 5 seconds while drafts are queued, stops after 10 minutes, and keeps a manual refresh', async () => {
    vi.useFakeTimers();
    try {
      const { win, doc, ops } = mountApply({ drafts: () => [reviewDraft({ status: 'queued', draft: undefined, needsReview: undefined })] });
      await tick();
      expect(ops('drafts')).toHaveLength(1);
      expect(ops('drafts')[0].query).toEqual({ applicationId: 'app_1' });
      await tick(4900);
      expect(ops('drafts')).toHaveLength(1);
      await tick(200);
      expect(ops('drafts')).toHaveLength(2);
      await tick(10 * 60 * 1000 + 60_000);
      const after = ops('drafts').length;
      expect(after).toBe(121);
      expect(panelText(doc)).toContain('Stopped checking after 10 minutes');
      await tick(5 * 60 * 1000);
      expect(ops('drafts')).toHaveLength(after);
      press(win, button(doc, 'Refresh drafts'));
      await tick();
      expect(ops('drafts')).toHaveLength(after + 1);
      await tick(60_000);
      expect(ops('drafts')).toHaveLength(after + 1);
    } finally {
      vi.useRealTimers();
    }
  });

  it('stops polling once nothing is queued or drafting', async () => {
    vi.useFakeTimers();
    try {
      let status = 'drafting';
      const { doc, ops } = mountApply({ drafts: () => [reviewDraft({ status, draft: status === 'needs_review' ? 'Done.' : undefined })] });
      await tick();
      status = 'needs_review';
      await tick(5100);
      const n = ops('drafts').length;
      expect(panelText(doc)).toContain('REVIEW REQUIRED');
      await tick(60_000);
      expect(ops('drafts')).toHaveLength(n);
    } finally {
      vi.useRealTimers();
    }
  });

  it('shows REVIEW REQUIRED, never inserts on its own, and inserts only on a click', async () => {
    const { win, doc, pageClicks, nativeClick } = mountApply({ drafts: () => [reviewDraft()] });
    await flush();
    const card = rootOf(doc).querySelector('.jh-card')!;
    expect(card.textContent).toContain(WHY_LABEL);
    expect(card.textContent).toContain('REVIEW REQUIRED');
    expect(card.textContent).toContain('needs review');
    expect(cardArea(doc).value).toBe('Because the mission fits.');
    expect(cardArea(doc).maxLength).toBe(500);
    expect(card.textContent).toContain('25 / 500 characters');
    expect(val(doc, 'why')).toBe('');

    cardArea(doc).value = 'Because the mission fits me well.';
    typeInto(win, cardArea(doc));
    expect(card.textContent).toContain('33 / 500 characters');
    press(win, button(doc, 'Insert into form'));
    await flush();
    expect(val(doc, 'why')).toBe('Because the mission fits me well.');
    expect(card.textContent).toContain('REVIEW REQUIRED');
    expect(rootOf(doc).querySelector('.jh-fields')!.textContent).toContain('REVIEW REQUIRED');
    expect(pageClicks).toEqual([]);
    expect(nativeClick).not.toHaveBeenCalled();
  });

  it('refuses to insert over text the person typed', async () => {
    const { win, doc } = mountApply({ drafts: () => [reviewDraft()] });
    await flush();
    (doc.getElementById('why') as HTMLTextAreaElement).value = 'my own words';
    press(win, button(doc, 'Insert into form'));
    await flush();
    expect(val(doc, 'why')).toBe('my own words');
    expect(panelText(doc)).toContain('Not inserted: field already has text.');
  });

  it('keeps the person\'s edits across a poll refresh', async () => {
    vi.useFakeTimers();
    try {
      const { win, doc } = mountApply({ drafts: () => [reviewDraft({ status: 'needs_review' }), reviewDraft({ id: 'd2', fieldId: 'jh-3', fieldLabel: 'Cover Letter', status: 'drafting', draft: undefined })] });
      await tick();
      cardArea(doc).value = 'my edit';
      typeInto(win, cardArea(doc));
      await tick(5100);
      expect(cardArea(doc).value).toBe('my edit');
    } finally {
      vi.useRealTimers();
    }
  });

  it('accepts the edited text, then shows accepted without the badge, and submits nothing', async () => {
    const { win, doc, ops, sent, pageClicks } = mountApply({ drafts: () => [reviewDraft()] });
    await flush();
    cardArea(doc).value = 'Edited answer.';
    typeInto(win, cardArea(doc));
    press(win, button(doc, 'Accept'));
    await flush();
    expect(ops('accept')).toEqual([{ type: 'jobhunt:apply', op: 'accept', body: { id: 'd1', text: 'Edited answer.' } }]);
    const card = rootOf(doc).querySelector('.jh-card')!;
    expect(card.textContent).toContain('accepted');
    expect((card.querySelector('.jh-badge') as HTMLElement).hidden).toBe(true);
    expect(cardArea(doc).readOnly).toBe(true);
    expect(JSON.stringify(sent)).not.toContain('submitted_manual');
    expect(pageClicks).toEqual([]);
  });

  it('shows the server message and keeps the badge when accept fails', async () => {
    const { win, doc } = mountApply({
      drafts: () => [reviewDraft()],
      accept: () => ({ ok: true, status: 400, body: { error: 'Text is 600 characters, over the 500 character limit.' } }),
    });
    await flush();
    press(win, button(doc, 'Accept'));
    await flush();
    expect(panelText(doc)).toContain('over the 500 character limit');
    expect((rootOf(doc).querySelector('.jh-badge') as HTMLElement).hidden).toBe(false);
  });

  it('rejects a draft and drops its card', async () => {
    const { win, doc, ops } = mountApply({ drafts: () => [reviewDraft()] });
    await flush();
    press(win, button(doc, 'Reject'));
    await flush();
    expect(ops('reject')).toEqual([{ type: 'jobhunt:apply', op: 'reject', body: { id: 'd1' } }]);
    expect(rootOf(doc).querySelectorAll('.jh-card')).toHaveLength(0);
  });

  it('shows a failed draft error and a calm accepted chip', async () => {
    const { doc } = mountApply({
      drafts: () => [
        reviewDraft({ id: 'f1', status: 'failed', draft: undefined, needsReview: undefined, error: 'model refused' }),
        reviewDraft({ id: 'a1', status: 'accepted', needsReview: false }),
      ],
    });
    await flush();
    const cards = Array.from(rootOf(doc).querySelectorAll('.jh-card'));
    expect(cards).toHaveLength(2);
    expect(cards[0]!.textContent).toContain('model refused');
    expect((cards[0]!.querySelector('.jh-badge') as HTMLElement).hidden).toBe(true);
    expect(cards[1]!.textContent).toContain('accepted');
    expect((cards[1]!.querySelector('.jh-badge') as HTMLElement).hidden).toBe(true);
  });
});

describe('apply panel artifact override', () => {
  const ambiguous = {
    status: 'ambiguous', confidence: 'none', reason: 'two folders match',
    candidates: [{ dir: 'acme-2026-12-05', company: 'Acme', date: '2026-12-05' }, { dir: 'acme-2026-12-01', company: 'Acme', date: '2026-12-01' }],
  };

  it('offers the candidate folders and re-calls context with the chosen dir', async () => {
    const { win, doc, ops, pageClicks } = mountApply({
      contextFor: (msg: any) => ({
        ok: true,
        status: 200,
        body: { profile: CONTEXT.profile, job: null, application: null, artifacts: msg.query.dir ? matchedArtifacts({ dir: msg.query.dir, reason: 'user selected' }) : ambiguous },
      }),
    });
    await flush();
    const select = rootOf(doc).querySelector('select') as HTMLSelectElement;
    expect(Array.from(select.options).map((o) => o.value)).toEqual(['acme-2026-12-05', 'acme-2026-12-01']);
    expect(button(doc, 'Use this folder').parentElement!.hidden).toBe(false);
    expect(ops('context')[0].query).toEqual({ url: URL_NO_QUERY, company: 'Acme Corp' });

    select.value = 'acme-2026-12-01';
    press(win, button(doc, 'Use this folder'));
    await flush();
    expect(ops('context')[1].query).toEqual({ url: URL_NO_QUERY, company: 'Acme Corp', dir: 'acme-2026-12-01' });
    expect(panelText(doc)).toContain('Matched folder acme-2026-12-01 (exact)');
    expect(button(doc, 'Use this folder').parentElement!.hidden).toBe(true);

    press(win, button(doc, 'Rescan'));
    await flush();
    expect(ops('context')[2].query).toMatchObject({ dir: 'acme-2026-12-01' });
    expect(pageClicks).toEqual([]);
  });

  it('keeps the existing state and says so when the folder is refused', async () => {
    const { win, doc } = mountApply({
      contextFor: (msg: any) => (msg.query.dir
        ? { ok: true, status: 404, body: { error: 'Folder not found' } }
        : { ok: true, status: 200, body: { profile: CONTEXT.profile, job: null, application: null, artifacts: ambiguous } }),
    });
    await flush();
    press(win, button(doc, 'Use this folder'));
    await flush();
    expect(panelText(doc)).toContain('Could not use that folder.');
    expect(button(doc, 'Fill mapped fields').disabled).toBe(false);
  });

  it('shows the reason and no picker when nothing matches', async () => {
    const { doc } = mountApply({ artifacts: { status: 'none', confidence: 'none', reason: 'no matching job folder found' } });
    await flush();
    expect(panelText(doc)).toContain('no matching job folder found');
    expect(rootOf(doc).querySelector('select')!.parentElement!.hidden).toBe(true);
  });

  it('shows the match confidence and warns when only the company name matched', async () => {
    const exact = mountApply();
    await flush();
    expect(panelText(exact.doc)).toContain('Matched folder acme-2026-12-01 (exact)');
    expect(panelText(exact.doc)).not.toContain('company name only');

    const company = mountApply({ artifacts: matchedArtifacts({ confidence: 'company' }) });
    await flush();
    expect(panelText(company.doc)).toContain('Matched folder acme-2026-12-01 (company)');
    expect(panelText(company.doc)).toContain('Matched by company name only, check it is the right role.');
  });
});

describe('apply panel isolation and user-only events', () => {
  it('lives in a closed shadow root the page cannot read, styled from inside it', async () => {
    const { win, doc } = mountApply();
    await flush();
    const host = doc.getElementById('jobhunt-apply-panel')!;
    expect(host.hasAttribute('data-jobhunt-ignore')).toBe(true);
    expect(host.shadowRoot).toBeNull();
    expect(host.textContent).toBe('');
    expect(host.children).toHaveLength(0);
    expect(doc.querySelectorAll('button')).toHaveLength(1); // only the page's own submit button
    expect(doc.querySelector('.jh-card, .jh-btn')).toBeNull();
    const style = rootOf(doc).querySelector('style')!;
    expect(style.textContent).toContain(':host');
    expect(style.textContent).not.toContain('#jobhunt-apply-panel');
    expect(doc.head.querySelector('style, link[rel=stylesheet]')).toBeNull();
    void win;
  });

  it('does not expose the test hook unless the harness defines __JOBHUNT_TEST__ as true', async () => {
    const dom = new JSDOM(APPLY_FORM, { runScripts: 'outside-only', url: URL_NO_QUERY });
    const win = dom.window as any;
    stubFileApis(win);
    win.chrome = { runtime: { id: 'ext-id', sendMessage: vi.fn(async () => ({ ok: false, error: { message: 'x' } })) } };
    win.document.body.insertAdjacentHTML('beforeend', '<div id="__JOBHUNT_TEST__"></div>');
    win.eval(ENGINE_SRC);
    win.eval(CONTENT_SRC);
    await flush();
    expect(win.document.getElementById('jobhunt-apply-panel')).not.toBeNull();
    expect(win.__jobhuntApplyTest).toBeUndefined();
  });

  it('checks isTrusted in one guard: fake events are refused, trusted ones honoured', async () => {
    const { win } = mountApply();
    await flush();
    const hook = win.__jobhuntApplyTest;
    expect(hook.trusted({ isTrusted: false })).toBe(false);
    expect(hook.trusted({})).toBe(false);
    expect(hook.trusted(null)).toBe(false);
    expect(hook.trusted(new win.MouseEvent('click'))).toBe(false);
    expect(hook.trusted({ isTrusted: true })).toBe(true);
  });

  it('ignores page-dispatched clicks on Fill, Attach, Accept, Paste and Use this folder', async () => {
    const { win, doc, ops } = mountApply({
      artifacts: matchedArtifacts({ coverLetterText: COVER_TEXT }),
      drafts: () => [reviewDraft()],
    });
    await flush();
    forge(win, button(doc, 'Fill mapped fields'));
    forge(win, button(doc, 'Attach resume'));
    forge(win, button(doc, 'Accept'));
    forge(win, button(doc, 'Reject'));
    forge(win, button(doc, 'Insert into form'));
    forge(win, button(doc, 'Paste existing cover letter'));
    forge(win, button(doc, 'Use this folder'));
    forge(win, button(doc, 'Rescan'));
    cardArea(doc).dispatchEvent(new win.Event('input', { bubbles: true }));
    await flush();
    expect(val(doc, 'first_name')).toBe('');
    expect(val(doc, 'cover')).toBe('');
    expect(val(doc, 'why')).toBe('');
    expect((doc.getElementById('resume') as any).files).toHaveLength(0);
    expect(ops('artifact')).toHaveLength(0);
    expect(ops('accept')).toHaveLength(0);
    expect(ops('reject')).toHaveLength(0);
    expect(ops('context')).toHaveLength(1);
    expect(panelText(doc)).not.toContain('Filled');

    press(win, button(doc, 'Fill mapped fields'));
    await flush();
    expect(val(doc, 'first_name')).toBe('Adaline');
  });
});

describe('apply panel folder confirmation', () => {
  const single = {
    status: 'ambiguous', confidence: 'none', reason: 'no folder is tied to this job; confirm the folder',
    candidates: [{ dir: 'acme-2026-12-01', company: 'acme', date: '2026-12-01' }],
  };

  it('attaches, pastes and saves nothing from an unconfirmed folder, then uses the confirmed one everywhere', async () => {
    const { win, doc, ops } = mountApply({
      job: { id: 'job_7', title: 'Platform Engineer', company: 'Acme', url: URL_NO_QUERY, hasDescription: true },
      contextFor: (msg: any) => ({
        ok: true,
        status: 200,
        body: {
          profile: CONTEXT.profile, job: { id: 'job_7', title: 'Platform Engineer', company: 'Acme', url: URL_NO_QUERY, hasDescription: true }, application: null,
          artifacts: msg.query.dir ? matchedArtifacts({ dir: msg.query.dir, reason: 'chosen by you', coverLetterText: COVER_TEXT }) : single,
        },
      }),
    });
    await flush();
    expect(panelText(doc)).toContain('no folder is tied to this job; confirm the folder');
    expect(button(doc, 'Attach resume').hidden).toBe(true);
    expect(button(doc, 'Paste existing cover letter').parentElement!.hidden).toBe(true);
    expect(ops('application')[0].body.resumePath).toBeUndefined();
    expect(ops('enqueue')[0].body.dir).toBeUndefined();
    press(win, button(doc, 'Attach resume'));
    await flush();
    expect(ops('artifact')).toHaveLength(0);

    press(win, button(doc, 'Use this folder'));
    await flush();
    expect(ops('context')[1].query).toMatchObject({ dir: 'acme-2026-12-01' });
    const saved = ops('application').at(-1).body;
    expect(saved).toMatchObject({ id: 'app_1', resumePath: 'acme-2026-12-01/resume.pdf' });
    expect(button(doc, 'Attach resume').hidden).toBe(false);
    press(win, button(doc, 'Attach resume'));
    await flush();
    expect(ops('artifact')[0].query).toEqual({ dir: 'acme-2026-12-01', file: 'resume.pdf' });
  });

  it('sends the confirmed dir with queued answers', async () => {
    const { win, doc, ops } = mountApply({
      contextFor: (msg: any) => ({
        ok: true, status: 200,
        body: { profile: CONTEXT.profile, job: null, application: null, artifacts: msg.query.dir ? matchedArtifacts({ dir: msg.query.dir }) : single },
      }),
    });
    await flush();
    expect(ops('enqueue')).toHaveLength(1);
    expect(ops('enqueue')[0].body.dir).toBeUndefined();
    press(win, button(doc, 'Use this folder'));
    await flush();
    doc.getElementById('app')!.insertAdjacentHTML('beforeend', '<div class="field"><label for="more">Anything else you would like to add?</label><textarea id="more"></textarea></div>');
    press(win, button(doc, 'Rescan'));
    await flush();
    const last = ops('enqueue').at(-1);
    expect(last.body.dir).toBe('acme-2026-12-01');
    expect(last.body.fields.map((f: any) => f.label)).toEqual(['Anything else you would like to add?']);
  });

  it('refuses a folder that is not one of the offered candidates', async () => {
    const { win, doc, ops } = mountApply({
      contextFor: () => ({ ok: true, status: 200, body: { profile: CONTEXT.profile, job: null, application: null, artifacts: single } }),
    });
    await flush();
    const select = rootOf(doc).querySelector('select') as HTMLSelectElement;
    const rogue = doc.createElement('option');
    rogue.value = 'secret-2026-01-01';
    rogue.textContent = 'secret-2026-01-01';
    select.appendChild(rogue);
    select.value = 'secret-2026-01-01';
    press(win, button(doc, 'Use this folder'));
    await flush();
    expect(ops('context')).toHaveLength(1);
    expect(JSON.stringify(ops('context'))).not.toContain('secret-2026-01-01');
  });
});

describe('apply panel resume sections', () => {
  useFastClock();

  const resumeData = {
    experience: [
      { title: 'Software Developer', company: 'Freelance', location: 'Remote', start: '2026-07', end: '', current: true, bullets: ['Built things'] },
      { title: 'Analyst', company: 'Nexzones', location: 'Edmonton', start: '2024-09', end: '2024-12', current: false, bullets: ['Did analysis'] },
    ],
    education: [{ school: 'University of Alberta', location: '', degree: 'B.Sc.', field: 'Computer Science', start: '2022-09', end: '2025-06' }],
    skills: ['TypeScript'],
    websites: [],
  };
  const WORK = '<div><label for="jt">Job Title*</label><input id="jt" type="text"><label for="jc">Company*</label><input id="jc" type="text"><label for="jf">From* current value is MM/YYYY</label><input id="jf" type="text" placeholder="MM/YYYY"></div>';

  it('shows nothing when the service sent no resume data', async () => {
    const { doc } = mountApply({ extraHtml: WORK });
    await flush();
    expect((rootOf(doc).querySelectorAll('.jh-artifacts')[1] as HTMLElement).hidden).toBe(true);
  });

  it('fills the empty work block on click and asks for Add when more entries remain', async () => {
    const { win, doc, pageClicks, nativeClick } = mountApply({ resumeData, extraHtml: WORK });
    await flush();
    expect(panelText(doc)).toContain('From your resume');
    expect(button(doc, 'Websites (0)').hidden).toBe(true);
    press(win, button(doc, 'Work experience (2)'));
    await new Promise((r) => setTimeout(r, 3000));
    await flush();
    expect(val(doc, 'jt')).toBe('Software Developer');
    expect(val(doc, 'jc')).toBe('Freelance');
    expect(val(doc, 'jf')).toBe('07/2026');
    expect(panelText(doc)).toContain('Filled 1 work experience entry');
    expect(panelText(doc)).toContain('1 more of 2');
    expect(pageClicks).toHaveLength(0);
    expect(nativeClick).not.toHaveBeenCalled();
  });

  it('ignores a click the page forged', async () => {
    const { win, doc } = mountApply({ resumeData, extraHtml: WORK });
    await flush();
    forge(win, button(doc, 'Work experience (2)'));
    await flush();
    expect(val(doc, 'jt')).toBe('');
  });
});

describe('apply panel queue', () => {
  const JOB = { jobId: 'job_7', company: 'Acme Inc', title: 'Platform Engineer' };
  const NEXT = { jobId: 'job_8', company: 'Beta', title: 'SRE', applyUrl: 'https://boards.greenhouse.io/beta/jobs/2' };
  const THANKS = '<!doctype html><html><body><h1>Thank you for applying</h1> <p>Your application has been received.</p></body></html>';
  const queueText = (doc: Document) => (rootOf(doc).querySelector('.jh-queue') as HTMLElement).textContent ?? '';
  const doneButton = (doc: Document) => [...rootOf(doc).querySelectorAll('.jh-queue button')].find((b) => /submitted it/i.test(b.textContent ?? '')) as HTMLButtonElement;

  it('shows the queued job on its own page with a button, and marks nothing done on its own', async () => {
    const { doc, ops } = mountApply({ queue: () => ({ ok: true, status: 200, body: { count: 2, current: JOB, next: NEXT } }) });
    await flush();
    expect(queueText(doc)).toContain('Acme Inc, Platform Engineer');
    expect(queueText(doc)).toContain('1 more after it');
    expect(doneButton(doc).hidden).toBe(false);
    await flush();
    expect(ops('queueDone')).toHaveLength(0);
  });

  it('only suggests marking done when a confirmation page looks submitted', async () => {
    const { doc, ops, sent } = mountApply({
      html: THANKS,
      storage: { jobhuntQueueCurrent: { ...JOB, url: URL_NO_QUERY.replace('/jobs/1', ''), ts: Date.now() } },
      queue: () => ({ ok: true, status: 200, body: { count: 1, current: JOB, next: null } }),
    });
    await flush();
    expect(queueText(doc)).toContain('This looks submitted');
    expect(ops('queueDone')).toHaveLength(0);
    expect(sent.some((m) => m.type === 'jobhunt:queue-open')).toBe(false);
  });

  it('marks the job done on the button and opens the next one', async () => {
    const { win, doc, ops, sent, store } = mountApply({
      storage: { jobhuntQueueCurrent: { ...JOB, url: URL_NO_QUERY, ts: Date.now() } },
      queue: () => ({ ok: true, status: 200, body: { count: 2, current: JOB, next: NEXT } }),
      queueDone: () => ({ ok: true, status: 200, body: { count: 1, next: NEXT, job: JOB } }),
    });
    await flush();
    press(win, doneButton(doc));
    await flush();
    expect(ops('queueDone')).toHaveLength(1);
    expect(ops('queueDone')[0].body).toEqual({ jobId: 'job_7' });
    expect(sent.filter((m) => m.type === 'jobhunt:queue-open')).toHaveLength(1);
    expect(store.jobhuntQueueCurrent).toBeUndefined();
    expect(queueText(doc)).toContain('Acme Inc, Platform Engineer is off the queue');
  });

  it('says so when nothing else is queued and opens nothing', async () => {
    const { win, doc, sent } = mountApply({
      queue: () => ({ ok: true, status: 200, body: { count: 1, current: JOB, next: null } }),
      queueDone: () => ({ ok: true, status: 200, body: { count: 0, next: null, job: JOB } }),
    });
    await flush();
    press(win, doneButton(doc));
    await flush();
    expect(queueText(doc)).toContain('Nothing else is queued');
    expect(sent.some((m) => m.type === 'jobhunt:queue-open')).toBe(false);
  });

  it('keeps the job and the button when the service cannot mark it', async () => {
    const { win, doc, ops, sent } = mountApply({
      queue: () => ({ ok: true, status: 200, body: { count: 1, current: JOB, next: NEXT } }),
      queueDone: () => ({ ok: false, error: { message: 'native bridge not connected' } }),
    });
    await flush();
    press(win, doneButton(doc));
    await flush();
    expect(ops('queueDone')).toHaveLength(1);
    expect(queueText(doc)).toContain('Could not mark it done');
    expect(sent.some((m) => m.type === 'jobhunt:queue-open')).toBe(false);
    expect(doneButton(doc).hidden).toBe(false);
    expect(doneButton(doc).disabled).toBe(false);
  });

  it('a double click marks the job once', async () => {
    const { win, doc, ops } = mountApply({
      queue: () => ({ ok: true, status: 200, body: { count: 1, current: JOB, next: null } }),
      queueDone: () => ({ ok: true, status: 200, body: { count: 0, next: null, job: JOB } }),
    });
    await flush();
    const b = doneButton(doc);
    press(win, b);
    press(win, b);
    await flush();
    expect(ops('queueDone')).toHaveLength(1);
  });

  it('offers Open next when jobs wait but this page is not one of them', async () => {
    const { win, doc, sent } = mountApply({ queue: () => ({ ok: true, status: 200, body: { count: 2, current: null, next: NEXT } }) });
    await flush();
    expect(doneButton(doc).hidden).toBe(true);
    const open = [...rootOf(doc).querySelectorAll('.jh-queue button')].find((b) => b.textContent === 'Open next') as HTMLButtonElement;
    press(win, open);
    await flush();
    expect(sent.filter((m) => m.type === 'jobhunt:queue-open')).toHaveLength(1);
  });
});

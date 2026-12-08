/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { CONTENT_SRC, ENGINE_SRC, stubFileApis } from './engine-helpers.js';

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
  win.eval(ENGINE_SRC);
  win.eval(CONTENT_SRC);
  return { win, doc: win.document as Document, send };
}

const press = (win: any, el: Element) => el.dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
const button = (doc: Document, text: string) => Array.from(doc.querySelectorAll('#jobhunt-apply-panel button')).find((b) => b.textContent === text) as HTMLButtonElement;

describe('apply panel (content.js)', () => {
  it('mounts once, says it never auto-submits, and asks the service for context', async () => {
    const { win, doc, send } = mount();
    await flush();
    const panel = doc.getElementById('jobhunt-apply-panel')!;
    expect(panel.textContent).toContain('Never auto-submits');
    expect(panel.textContent).toContain('4 fields, 3 mapped');
    expect(send).toHaveBeenCalledWith({ type: 'jobhunt:apply', op: 'context', query: { url: 'https://boards.greenhouse.io/acme/jobs/1', company: 'Acme Corp' } });
    expect(panel.textContent).toContain('acme-2026-12-01');
    expect(panel.textContent).toContain('resume.pdf, cover-letter.pdf');
    expect(button(doc, 'Fill mapped fields').disabled).toBe(false);
    win.eval(CONTENT_SRC);
    expect(doc.querySelectorAll('#jobhunt-apply-panel')).toHaveLength(1);
    // Nothing the closure holds leaks onto window.
    expect(Object.keys(win).filter((k) => /profile|artifacts/i.test(k))).toEqual([]);
  });

  it('keeps Fill disabled and says so when the service is unreachable', async () => {
    const { doc } = mount({ send: async () => ({ ok: false, error: { message: 'native bridge not connected' } }) });
    await flush();
    expect(doc.getElementById('jobhunt-apply-panel')!.textContent).toContain('Jobhunt service not reachable');
    expect(button(doc, 'Fill mapped fields').disabled).toBe(true);
  });

  it('survives a missing or throwing extension context', async () => {
    const throwing = { runtime: { id: 'x', sendMessage: () => { throw new Error('Extension context invalidated.'); } } };
    const a = mount({ chrome: throwing });
    await flush();
    expect(a.doc.getElementById('jobhunt-apply-panel')!.textContent).toContain('Jobhunt service not reachable');
    const b = mount({ chrome: { runtime: {} } });
    await flush();
    expect(b.doc.getElementById('jobhunt-apply-panel')!.textContent).toContain('Jobhunt service not reachable');
    const c = mount({ chrome: { runtime: { id: 'x', sendMessage: () => Promise.reject(new Error('gone')) } } });
    await flush();
    expect(c.doc.getElementById('jobhunt-apply-panel')!.textContent).toContain('Jobhunt service not reachable');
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
    const panel = doc.getElementById('jobhunt-apply-panel')!;
    expect((doc.getElementById('first_name') as HTMLInputElement).value).toBe('Adaline');
    expect((doc.getElementById('email') as HTMLInputElement).value).toBe('adaline@example.test');
    expect((doc.getElementById('gender') as HTMLSelectElement).value).toBe('');
    expect(panel.textContent).toContain('Filled 2, flagged 1, skipped 1.');
    expect(panel.textContent).toContain('left blank for you');
    expect(clicks).not.toHaveBeenCalled();
    expect(submits).not.toHaveBeenCalled();
  });

  it('attaches the matched resume through the artifact op and nothing when the match is ambiguous', async () => {
    const { win, doc, send } = mount();
    await flush();
    press(win, button(doc, 'Attach resume'));
    await flush();
    expect(send).toHaveBeenCalledWith({ type: 'jobhunt:apply', op: 'artifact', query: { dir: 'acme-2026-12-01', file: 'resume.pdf' } });
    expect((doc.getElementById('resume') as any).files).toHaveLength(1);
    expect(doc.getElementById('jobhunt-apply-panel')!.textContent).toContain('Attached resume.pdf.');

    const amb = mount({ send: async (m: any) => (m.op === 'context'
      ? { ok: true, status: 200, body: { profile: CONTEXT.profile, artifacts: { status: 'ambiguous', confidence: 'none', reason: 'two folders match', candidates: [] } } }
      : { ok: false, error: { message: 'no' } }) });
    await flush();
    expect(amb.doc.getElementById('jobhunt-apply-panel')!.textContent).toContain('two folders match');
    expect(button(amb.doc, 'Attach resume').hidden).toBe(true);
    expect((amb.doc.getElementById('resume') as any).files).toHaveLength(0);
  });
});

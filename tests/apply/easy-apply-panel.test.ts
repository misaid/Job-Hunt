/* eslint-disable @typescript-eslint/no-explicit-any */
import { JSDOM } from 'jsdom';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { ADAPTERS_SRC, CONTENT_SRC, ENGINE_SRC, stubFileApis } from './engine-helpers.js';
import { AUTOPILOT_SRC, PROFILE } from './fixture-helpers.js';

const JOB = 'https://www.linkedin.com/jobs/view/4242424242/';

const PAGES = [
  '<div componentkey="easyApplyFieldFocus_1"><label for="fn">First name</label><input id="fn" type="text" required></div>',
  '<div componentkey="easyApplyFieldFocus_2"><label for="li">LinkedIn profile URL</label><input id="li" type="text" required></div>',
  '<p>Review your application</p><div><input type="checkbox" id="follow" checked><label for="follow">Follow Acme to stay up to date</label></div>',
];

/** The page a person sees: a job, and a dialog that opens when they press Easy Apply. Its forward button submits on the last page. */
function mount(opts: { on?: boolean; pages?: string[] } = {}) {
  const pages = opts.pages ?? PAGES;
  const dom = new JSDOM('<!doctype html><html><head><title>Engineer | LinkedIn</title></head><body><input aria-label="Search"><button id="ea">Easy Apply</button></body></html>', { runScripts: 'outside-only', url: JOB });
  const win = dom.window as any;
  const doc = win.document as Document;
  stubFileApis(win);
  Object.defineProperty(doc, 'visibilityState', { value: 'visible', configurable: true });
  win.setTimeout = (fn: () => void, ms?: number) => globalThis.setTimeout(fn, ms);
  win.clearTimeout = (id: any) => globalThis.clearTimeout(id);
  const submitted = vi.fn();
  const easyApply = vi.fn();
  doc.getElementById('ea')!.addEventListener('click', easyApply);
  const applications: any[] = [];
  win.chrome = {
    runtime: {
      id: 'ext-id',
      sendMessage: async (m: any) => {
        if (m.op === 'context') return { ok: true, status: 200, body: { profile: PROFILE, artifacts: { status: 'none', confidence: 'none', reason: 'no folder' }, job: null, application: null, resumeData: null } };
        if (m.op === 'application') { applications.push(m.body); return { ok: true, status: 200, body: { id: 'app_1', ...m.body } }; }
        if (m.op === 'drafts') return { ok: true, status: 200, body: [] };
        return { ok: true, status: 200, body: {} };
      },
    },
    storage: { local: { get: (_k: any, cb?: any) => { const v = { jobhuntAutopilot: opts.on === true }; if (cb) cb(v); return Promise.resolve(v); }, set: () => Promise.resolve() }, onChanged: { addListener: () => undefined } },
  };
  win.__JOBHUNT_TEST__ = true;

  let at = 0;
  const openDialog = () => {
    const d = doc.createElement('dialog');
    d.setAttribute('open', '');
    d.innerHTML = '<h2>Apply to Acme Robotics</h2><div data-sdui-screen="com.linkedin.sdui.flagshipnav.jobs.easyapply.EasyApply"><svg role="progressbar" aria-valuemax="100"></svg><div data-testid="lazy-column"></div><footer><button type="button">Back</button><button type="button" id="fwd"></button></footer></div>';
    doc.body.append(d);
    const draw = () => {
      const last = at === pages.length - 1;
      d.querySelector('svg')!.setAttribute('aria-valuenow', String(Math.round(((at + 1) / pages.length) * 100)));
      d.querySelector('[data-testid="lazy-column"]')!.innerHTML = pages[at];
      d.querySelector('#fwd')!.textContent = last ? 'Submit application' : at === pages.length - 2 ? 'Review' : 'Next';
    };
    d.querySelector('#fwd')!.addEventListener('click', () => { if (at === pages.length - 1) submitted(); else { at += 1; draw(); } });
    draw();
    return d;
  };
  for (const src of [ENGINE_SRC, ADAPTERS_SRC, AUTOPILOT_SRC, CONTENT_SRC]) win.eval(src);
  const text = () => (win.__jobhuntApplyTest?.root as ShadowRoot | undefined)?.textContent ?? '';
  return { win, doc, openDialog, submitted, easyApply, applications, text, page: () => at };
}

describe('the panel on LinkedIn', () => {
  beforeEach(() => { vi.useFakeTimers(); });
  afterEach(() => { vi.useRealTimers(); });
  const pass = (ms: number) => vi.advanceTimersByTimeAsync(ms);
  const panel = (doc: Document) => doc.getElementById('jobhunt-apply-panel');

  it('stays away until the person opens Easy Apply, then sits inside the dialog and leaves with it', async () => {
    const p = mount();
    await pass(20_000);
    expect(panel(p.doc)).toBeNull();
    const d = p.openDialog();
    p.doc.body.click();
    await pass(3_000);
    expect(panel(p.doc)?.parentElement).toBe(d);
    expect(p.text()).toContain('LinkedIn Easy Apply');
    expect(p.applications[0]).toMatchObject({ company: 'Acme Robotics', url: JOB });
    d.remove();
    await pass(3_000);
    p.openDialog();
    await pass(3_000);
    expect(panel(p.doc)).not.toBeNull();
    expect(panel(p.doc)!.style.display).toBe('block');
    expect(p.easyApply).not.toHaveBeenCalled();
  });

  it('moves out of a dialog that closes but stays in the page, so the queue prompt is still drawn', async () => {
    const p = mount();
    const d = p.openDialog();
    p.doc.body.click();
    await pass(3_000);
    expect(panel(p.doc)?.parentElement).toBe(d);
    d.removeAttribute('open');
    await pass(3_000);
    expect(panel(p.doc)?.parentElement).toBe(p.doc.body);
  });

  it('stops looking after ten tries and looks again when the person clicks', async () => {
    const p = mount();
    await pass(20_000);
    p.openDialog();
    await pass(30_000);
    expect(panel(p.doc)).toBeNull();
    p.doc.body.click();
    await pass(3_000);
    expect(panel(p.doc)).not.toBeNull();
  });

  it('stops watching for the dialog to close after ten quiet checks and watches again on the next click', async () => {
    const p = mount();
    const d = p.openDialog();
    p.doc.body.click();
    await pass(3_000);
    const host = panel(p.doc)!;
    expect(host).not.toBeNull();
    await pass(30_000);
    d.remove();
    await pass(5_000);
    expect(host.style.display).toBe('block');
    p.doc.body.click();
    await pass(5_000);
    expect(host.style.display).toBe('none');
  });

  it('with Autopilot on, fills each page and goes on to the last one, and never submits or touches the follow box', async () => {
    const p = mount({ on: true });
    await pass(5_000);
    expect(p.easyApply).not.toHaveBeenCalled();
    p.openDialog();
    await pass(60_000);
    expect(p.page()).toBe(PAGES.length - 1);
    expect(p.submitted).not.toHaveBeenCalled();
    expect((p.doc.getElementById('follow') as HTMLInputElement).checked).toBe(true);
  });

  it('with Autopilot on, waits on a page that needs an answer only the person can give', async () => {
    const p = mount({ on: true, pages: [
      PAGES[0] + '<div componentkey="easyApplyFieldFocus_9"><p>Are you legally authorized to work in the United States?*</p><fieldset role="radiogroup"><div role="radio" aria-label="Yes"><input type="radio" name="v" id="v1"></div><div role="radio" aria-label="No"><input type="radio" name="v" id="v2"></div></fieldset></div>',
      PAGES[2],
    ] });
    p.openDialog();
    await pass(60_000);
    expect(p.page()).toBe(0);
    expect((p.doc.getElementById('fn') as HTMLInputElement).value).toBe('Adaline');
    expect(p.doc.querySelectorAll('dialog input:checked')).toHaveLength(0);
    expect(p.text()).toContain('Left for you to answer: 1 work authorization or citizenship question.');
  });
});

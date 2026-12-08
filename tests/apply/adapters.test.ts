/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it, vi } from 'vitest';
import { JSDOM } from 'jsdom';
import { ADAPTERS_SRC, CONTENT_SRC, ENGINE_SRC, stubFileApis } from './engine-helpers.js';

const PROFILE = {
  firstName: 'Adaline',
  lastName: 'Hart',
  fullName: 'Adaline Hart',
  email: 'adaline@example.test',
  phone: '555-0100',
  city: 'Edmonton',
  country: 'Canada',
};

interface World {
  win: any;
  doc: Document;
  api: any;
  adapters: any;
  detect: () => { ats: string; stage: string; notes: string[] };
  clicks: ReturnType<typeof vi.fn>;
}

function page(body: string, url = 'https://boards.greenhouse.io/acme/jobs/1', title = 'Job'): string {
  return `<!doctype html><html><head><title>${title}</title></head><body>${body}</body></html>`;
}

/** Engine + adapters in one jsdom window, with the label hint wired the way content.js does it. */
function world(body: string, url = 'https://boards.greenhouse.io/acme/jobs/1', opts: { title?: string; wireHint?: boolean } = {}): World {
  const dom = new JSDOM(page(body, url, opts.title ?? 'Job'), { runScripts: 'outside-only', url });
  const win = dom.window as any;
  stubFileApis(win);
  const clicks = vi.fn();
  win.HTMLElement.prototype.click = clicks;
  win.document.addEventListener('click', clicks, true);
  win.eval(ENGINE_SRC);
  win.eval(ADAPTERS_SRC);
  const api = win.__jobhuntApply;
  const adapters = win.__jobhuntApplyAdapters;
  if (opts.wireHint !== false) api.setLabelHint((el: Element, d: Document) => adapters.labelHint(el, d));
  const detect = () => JSON.parse(JSON.stringify(adapters.detect({ hostname: win.location.hostname, pathname: win.location.pathname }, win.document)));
  return { win, doc: win.document, api, adapters, detect, clicks };
}

function fill(w: World, profile: Record<string, unknown> = PROFILE) {
  const fields = w.api.extractFields(w.doc);
  const result = w.api.fillDeterministic(w.doc, fields, profile);
  return { fields, result };
}

const val = (doc: Document, id: string) => (doc.getElementById(id) as HTMLInputElement).value;

describe('adapters.detect: ATS by hostname', () => {
  const cases: Array<[string, string]> = [
    ['https://boards.greenhouse.io/acme/jobs/1', 'greenhouse'],
    ['https://job-boards.greenhouse.io/acme/jobs/1', 'greenhouse'],
    ['https://jobs.lever.co/acme/abc', 'lever'],
    ['https://jobs.eu.lever.co/acme/abc', 'lever'],
    ['https://jobs.ashbyhq.com/acme/abc/application', 'ashby'],
    ['https://apply.workable.com/acme/j/ABC/apply/', 'workable'],
    ['https://acme.wd5.myworkdayjobs.com/en-US/careers/job/x', 'workday'],
    ['https://careers-acme.icims.com/jobs/123/job', 'icims'],
    ['https://jobs.smartrecruiters.com/Acme/123-dev', 'smartrecruiters'],
    ['https://ca.indeed.com/viewjob?jk=1', 'indeed'],
    ['https://smartapply.indeed.com/beta/indeedapply/form', 'indeed'],
    ['https://careers.example.com/jobs/1', 'generic'],
    ['https://evil-greenhouse.io.example.com/jobs/1', 'generic'],
  ];
  for (const [url, ats] of cases) {
    it(`${new URL(url).hostname} is ${ats}`, () => {
      expect(world('<p>hello</p>', url).detect().ats).toBe(ats);
    });
  }

  it('adds the per-ATS notes the panel shows', () => {
    expect(world('<p>x</p>', 'https://jobs.lever.co/a/b').detect().notes).toContain('checkboxes and radios are never set automatically; captcha is yours');
    expect(world('<p>x</p>', 'https://a.wd5.myworkdayjobs.com/x').detect().notes).toContain('dropdowns and multi-step pages are manual in v1');
    expect(world('<p>x</p>', 'https://smartapply.indeed.com/x').detect().notes).toContain('multi-step; rescan on each step');
    expect(world('<p>x</p>', 'https://careers-a.icims.com/jobs/1').detect().notes).toContain('form lives in an iframe');
    expect(world('<p>x</p>', 'https://boards.greenhouse.io/a/jobs/1').detect().notes).toEqual([]);
  });
});

describe('adapters.detect: stage', () => {
  const THREE = '<input type="text" aria-label="First name"><input type="email" aria-label="Email"><input type="text" aria-label="Phone">';

  it('is form with three or more extractable fields', () => {
    expect(world(`<form>${THREE}</form>`).detect()).toMatchObject({ ats: 'greenhouse', stage: 'form' });
  });

  it('is unknown on an empty page', () => {
    expect(world('<p>Nothing here</p>').detect().stage).toBe('unknown');
  });

  it('is login with one visible password input, and never extracts or fills it', () => {
    const w = world('<form><input id="u" type="text" aria-label="Email"><input id="p" type="password" aria-label="Password"></form>', 'https://acme.wd5.myworkdayjobs.com/x');
    expect(w.detect().stage).toBe('login');
    const { fields, result } = fill(w);
    expect(fields.map((f: any) => f.label)).toEqual(['Email']);
    expect(val(w.doc, 'p')).toBe('');
    expect(result.details.every((d: any) => d.fieldId !== 'jh-1')).toBe(true);
  });

  it('is account with two password inputs, or one plus "create account" text', () => {
    const two = world('<form><input type="text" aria-label="Email"><input type="password"><input type="password"></form>', 'https://acme.wd5.myworkdayjobs.com/x');
    expect(two.detect().stage).toBe('account');
    const text = world('<h1>Create Account</h1><form><input type="text" aria-label="Email"><input type="password"></form>', 'https://acme.wd5.myworkdayjobs.com/x');
    expect(text.detect().stage).toBe('account');
  });

  it('ignores a hidden password input', () => {
    const w = world(`<form style="display:none"><input type="password"></form><form>${THREE}</form>`);
    expect(w.detect().stage).toBe('form');
  });

  it('is captcha on a challenge interstitial with no form', () => {
    const w = world('<div id="cf"><iframe src="https://challenges.cloudflare.com/cdn-cgi/x"></iframe><p>Verify you are human by completing the action below.</p></div>', 'https://acme.wd5.myworkdayjobs.com/x', { title: 'Just a moment...' });
    expect(w.detect()).toMatchObject({ stage: 'captcha', notes: expect.arrayContaining(['captcha-present']) });
    const text = world('<p>We have detected unusual traffic from your network.</p>', 'https://www.indeed.com/x');
    expect(text.detect().stage).toBe('captcha');
  });

  it('is captcha for a lone visible captcha widget but not for a hidden one', () => {
    expect(world('<div class="g-recaptcha" data-sitekey="k"></div>').detect().stage).toBe('captcha');
    expect(world('<div class="g-recaptcha" style="display:none" data-sitekey="k"></div>').detect().stage).toBe('unknown');
  });

  it('keeps a Lever form with hCaptcha as form and reports the captcha', () => {
    const w = world(`<form class="application-form">${THREE}<div class="h-captcha" data-sitekey="k"></div></form>`, 'https://jobs.lever.co/acme/abc/apply');
    const d = w.detect();
    expect(d.stage).toBe('form');
    expect(d.notes).toEqual(['checkboxes and radios are never set automatically; captcha is yours', 'captcha-present']);
  });

  it('keeps a Greenhouse form with reCAPTCHA as form', () => {
    const w = world(`<form>${THREE}<div class="g-recaptcha" data-sitekey="k"></div><iframe src="https://www.google.com/recaptcha/api2/anchor"></iframe></form>`);
    expect(w.detect()).toMatchObject({ stage: 'form', notes: ['captcha-present'] });
  });

  it('is posting for a job description with an Apply link, and never clicks it', () => {
    const w = world('<h1>Backend Developer</h1><p>Build things.</p><a id="apply" class="postings-btn" href="https://jobs.lever.co/acme/abc/apply">Apply for this job</a>', 'https://jobs.lever.co/acme/abc');
    const link = w.doc.getElementById('apply')!;
    const linkClick = vi.fn();
    link.addEventListener('click', linkClick);
    const d = w.detect();
    expect(d.stage).toBe('posting');
    expect(d.notes).toContain('apply-link-present');
    w.api.extractFields(w.doc);
    expect(linkClick).not.toHaveBeenCalled();
    expect(w.clicks).not.toHaveBeenCalled();
  });

  it('recognises Apply buttons by text and by an /apply href', () => {
    expect(world('<button>Apply</button>').detect().stage).toBe('posting');
    expect(world('<a href="/jobs/1/apply">Start now</a>').detect().stage).toBe('posting');
    expect(world('<a href="/jobs/1/share">Share this job</a><button>Apply filters and sort</button>').detect().stage).toBe('unknown');
  });

  it('does not report its own panel text as page content', () => {
    const w = world('<div id="jobhunt-apply-panel"><p>Create account Just a moment</p></div><p>Plain page</p>');
    expect(w.detect().stage).toBe('unknown');
  });

  it('returns nothing but ats, stage and notes (no field values)', () => {
    const w = world('<form><input id="s" type="text" aria-label="Email"><input type="text" aria-label="Phone"><input type="text" aria-label="Name"></form>');
    (w.doc.getElementById('s') as HTMLInputElement).value = 'secret@example.test';
    const d = w.detect();
    expect(Object.keys(d).sort()).toEqual(['ats', 'notes', 'stage']);
    expect(JSON.stringify(d)).not.toContain('secret');
  });
});

describe('labelHint fills the right exact fields when labels are not label[for] linked', () => {
  it('workday: data-automation-id form fields', () => {
    const w = world(`<form>
      <div data-automation-id="formField-legalNameSection_firstName"><div data-automation-id="formLabel">First Name*</div><div><input id="fn" type="text"></div></div>
      <div data-automation-id="formField-legalNameSection_lastName"><label>Last Name*</label><input id="ln" type="text"></div>
      <div data-automation-id="formField-email" aria-label="Email Address"><input id="em" type="text"></div>
      <div data-automation-id="formField-phoneNumber"><div data-automation-id="formLabel">Phone Number</div><input id="ph" type="text"></div>
      <div data-automation-id="formField-other"><div data-automation-id="formLabel">Favourite colour</div><input id="co" type="text"></div>
    </form>`, 'https://acme.wd5.myworkdayjobs.com/en-US/careers/apply');
    const { fields } = fill(w);
    expect(fields.map((f: any) => f.kind)).toEqual(['first_name', 'last_name', 'email', 'phone', 'unknown']);
    expect(val(w.doc, 'fn')).toBe('Adaline');
    expect(val(w.doc, 'ln')).toBe('Hart');
    expect(val(w.doc, 'em')).toBe('adaline@example.test');
    expect(val(w.doc, 'ph')).toBe('555-0100');
    expect(val(w.doc, 'co')).toBe('');
    expect(w.detect()).toMatchObject({ ats: 'workday', stage: 'form' });
  });

  it('workday: without the hint the same fields stay unlabelled and unfilled', () => {
    const w = world('<div data-automation-id="formField-email"><div data-automation-id="formLabel">Email Address</div><input id="em" type="text"></div>', 'https://acme.wd5.myworkdayjobs.com/x', { wireHint: false });
    fill(w);
    expect(val(w.doc, 'em')).toBe('');
  });

  it('lever: application-question blocks, including a label that follows the field', () => {
    const w = world(`<form class="application-form"><ul>
      <li class="application-question"><div class="application-label">Full name<span class="required">✱</span></div><div class="application-field"><input id="nm" name="name" type="text"></div></li>
      <li class="application-question"><div class="application-field"><input id="em" name="email" type="text"></div><div class="application-label">Email</div></li>
      <li class="application-question"><div class="application-label">Current company</div><div class="application-field"><input id="co" name="org" type="text"></div></li>
    </ul></form>`, 'https://jobs.lever.co/acme/abc/apply');
    const { fields } = fill(w);
    expect(fields.map((f: any) => f.label)).toEqual(['Full name✱', 'Email', 'Current company']);
    expect(val(w.doc, 'nm')).toBe('Adaline Hart');
    expect(val(w.doc, 'em')).toBe('adaline@example.test');
    expect(val(w.doc, 'co')).toBe('');
  });

  it('ashby: field entries, with the label placed after the input', () => {
    const w = world(`<form>
      <div class="_fieldEntry_1a2b"><label class="_heading_x">Email</label><div class="_inputContainer"><input id="em" type="text"></div></div>
      <div class="_fieldEntry_3c4d"><div class="_inputContainer"><input id="ph" type="text"></div><label class="_heading_x">Phone</label></div>
      <div class="ashby-application-form-field-entry"><div><input id="ln" type="text"></div><label>Last name</label></div>
    </form>`, 'https://jobs.ashbyhq.com/acme/abc/application');
    const { fields } = fill(w);
    expect(fields.map((f: any) => f.kind)).toEqual(['email', 'phone', 'last_name']);
    expect(val(w.doc, 'em')).toBe('adaline@example.test');
    expect(val(w.doc, 'ph')).toBe('555-0100');
    expect(val(w.doc, 'ln')).toBe('Hart');
  });

  it('workable: data-ui wrappers', () => {
    const w = world(`<form>
      <div data-ui="firstname"><label data-ui="firstname-label">First name</label><div><input id="fn" type="text"></div></div>
      <div data-ui="email"><span data-ui="email-label">Email</span><input id="em" type="text"></div>
    </form>`, 'https://apply.workable.com/acme/j/ABC/apply/');
    const { fields } = fill(w);
    expect(fields.map((f: any) => f.kind)).toEqual(['first_name', 'email']);
    expect(val(w.doc, 'fn')).toBe('Adaline');
    expect(val(w.doc, 'em')).toBe('adaline@example.test');
  });

  it('greenhouse, icims, indeed and generic: nearest field or question block', () => {
    for (const url of ['https://boards.greenhouse.io/a/jobs/1', 'https://careers-a.icims.com/jobs/1/apply', 'https://smartapply.indeed.com/form', 'https://careers.example.com/apply']) {
      const w = world('<div class="field-wrap"><input id="em" type="text"><h3>Email address</h3></div><div class="question-box"><input id="ph" type="text"><label>Mobile phone</label></div>', url);
      fill(w);
      expect(val(w.doc, 'em'), url).toBe('adaline@example.test');
      expect(val(w.doc, 'ph'), url).toBe('555-0100');
    }
  });

  it('does not use the hint when normal resolution already found a label', () => {
    const w = world('<label for="a">First name</label><input id="a" type="text"><div class="field"><input id="b" aria-label="Phone" type="text"></div>', 'https://boards.greenhouse.io/a/jobs/1', { wireHint: false });
    const hint = vi.fn(() => 'Email');
    w.api.setLabelHint(hint);
    const fields = w.api.extractFields(w.doc);
    expect(fields.map((f: any) => f.label)).toEqual(['First name', 'Phone']);
    expect(hint).not.toHaveBeenCalled();
  });

  it('survives a throwing or non-string hint', () => {
    const w = world('<div><input id="a" type="text" name="mystery"></div>', undefined, { wireHint: false });
    w.api.setLabelHint(() => { throw new Error('boom'); });
    expect(w.api.extractFields(w.doc)[0].label).toBe('mystery');
    w.api.setLabelHint(() => 42);
    expect(w.api.extractFields(w.doc)[0].label).toBe('mystery');
    w.api.setLabelHint(null);
    expect(w.api.extractFields(w.doc)[0].label).toBe('mystery');
  });

  it('caps the hint at 200 characters and never returns an input value', () => {
    const w = world(`<div class="field"><h3>${'long '.repeat(80)}</h3><input id="a" type="text" value="topsecret"></div>`);
    const hint = w.adapters.labelHint(w.doc.getElementById('a'), w.doc);
    expect(hint.length).toBeLessThanOrEqual(200);
    expect(hint).not.toContain('topsecret');
  });

  it('does not borrow a label from a block that holds several controls', () => {
    const w = world('<div class="field"><h3>Email</h3><input id="a" type="text"><input id="b" type="text"></div>');
    expect(w.adapters.labelHint(w.doc.getElementById('a'), w.doc)).toBe('');
  });
});

describe('shadow DOM', () => {
  function smartRecruitersForm(): World {
    const w = world('<div id="root"></div>', 'https://jobs.smartrecruiters.com/Acme/123-dev');
    const root = w.doc.getElementById('root')!;
    const make = (tag: string, shadowHtml: string, attrs: Record<string, string> = {}) => {
      const host = w.doc.createElement(tag);
      for (const [k, v] of Object.entries(attrs)) host.setAttribute(k, v);
      host.attachShadow({ mode: 'open' }).innerHTML = shadowHtml;
      root.appendChild(host);
      return host;
    };
    make('spl-input', '<label for="fn">First name</label><input id="fn" type="text">');
    make('spl-input', '<input id="em" type="text">', { 'aria-label': 'Email' });
    make('spl-input', '<div><label>Mobile phone</label><input id="ph" type="text"></div>');
    make('spl-input', '<input id="co" type="text">', { 'aria-label': 'Favourite colour' });
    return w;
  }

  it('extracts and fills inputs inside open shadow roots, resolving label[for] in the same root', () => {
    const w = smartRecruitersForm();
    const { fields, result } = fill(w);
    expect(fields.map((f: any) => f.label)).toEqual(['First name', 'Email', 'Mobile phone', 'Favourite colour']);
    expect(result.filled).toBe(3);
    const read = (id: string) => Array.from(w.doc.querySelectorAll('spl-input')).map((h: any) => (h.shadowRoot!.getElementById(id) as HTMLInputElement | null)?.value).find((v) => v !== undefined);
    expect(read('fn')).toBe('Adaline');
    expect(read('em')).toBe('adaline@example.test');
    expect(read('ph')).toBe('555-0100');
    expect(read('co')).toBe('');
    expect(w.detect()).toMatchObject({ ats: 'smartrecruiters', stage: 'form' });
  });

  it('counts shadow fields in light-DOM-free pages and nested open roots', () => {
    const w = world('<div id="a"></div>');
    const outer = w.doc.getElementById('a')!.attachShadow({ mode: 'open' });
    outer.innerHTML = '<section id="inner"></section>';
    const inner = outer.getElementById('inner')!.attachShadow({ mode: 'open' });
    inner.innerHTML = '<label for="x">Email</label><input id="x" type="text">';
    expect(w.api.countFields(w.doc)).toBe(1);
    fill(w);
    expect((inner.getElementById('x') as HTMLInputElement).value).toBe('adaline@example.test');
  });

  it('hides shadow inputs when their host is hidden', () => {
    const w = world('<div id="h" style="display:none"></div>');
    w.doc.getElementById('h')!.attachShadow({ mode: 'open' }).innerHTML = '<input type="text" aria-label="Email">';
    expect(w.api.extractFields(w.doc)).toEqual([]);
  });

  it('ignores closed roots without throwing', () => {
    const w = world('<label for="a">Email</label><input id="a" type="text"><div id="c"></div>');
    const closed = w.doc.getElementById('c')!.attachShadow({ mode: 'closed' });
    closed.innerHTML = '<input id="z" type="text" aria-label="Phone">';
    let fields: any[] = [];
    expect(() => { fields = w.api.extractFields(w.doc); }).not.toThrow();
    expect(fields.map((f: any) => f.label)).toEqual(['Email']);
    expect(() => w.detect()).not.toThrow();
    expect(() => fill(w)).not.toThrow();
    expect((closed.getElementById('z') as HTMLInputElement).value).toBe('');
  });

  it('keeps shadow radios and checkboxes untouched', () => {
    const w = world('<div id="h"></div>');
    const root = w.doc.getElementById('h')!.attachShadow({ mode: 'open' });
    root.innerHTML = '<input type="checkbox" id="c" aria-label="Email updates"><input type="radio" name="r" id="r1" aria-label="Phone"><input type="radio" name="r" id="r2" aria-label="Phone">';
    fill(w);
    expect((root.getElementById('c') as HTMLInputElement).checked).toBe(false);
    expect((root.getElementById('r1') as HTMLInputElement).checked).toBe(false);
  });
});

describe('safety across every adapter', () => {
  it('never clicks, never touches checkbox/radio/password, never fills EEO or status screens', () => {
    const w = world(`<form>
      <div data-automation-id="formField-a"><div data-automation-id="formLabel">First Name</div><input id="fn" type="text"></div>
      <input id="cb" type="checkbox" aria-label="Email me updates">
      <input id="rd" type="radio" name="g" aria-label="Phone"><input type="radio" name="g" aria-label="Mobile">
      <input id="pw" type="password" aria-label="Email password">
      <label for="gen">Gender</label><select id="gen"><option value="">-</option><option>Female</option></select>
      <label for="cit">Are you a permanent resident?</label><input id="cit" type="text">
      <div class="g-recaptcha"><input id="cap" type="text" name="g-recaptcha-response"></div>
      <button type="submit" id="go">Submit application</button>
      <a id="ap" href="/apply">Apply</a>
    </form>`, 'https://acme.wd5.myworkdayjobs.com/x');
    const submit = vi.fn();
    w.doc.addEventListener('submit', submit, true);
    const events: string[] = [];
    for (const id of ['cb', 'rd', 'pw', 'cap']) {
      for (const t of ['input', 'change', 'click']) w.doc.getElementById(id)!.addEventListener(t, () => events.push(`${id}:${t}`));
    }
    const { fields } = fill(w);
    w.detect();
    expect(val(w.doc, 'fn')).toBe('Adaline');
    expect(val(w.doc, 'cit')).toBe('');
    expect(val(w.doc, 'cap')).toBe('');
    expect(val(w.doc, 'pw')).toBe('');
    expect((w.doc.getElementById('gen') as HTMLSelectElement).value).toBe('');
    expect((w.doc.getElementById('cb') as HTMLInputElement).checked).toBe(false);
    expect((w.doc.getElementById('rd') as HTMLInputElement).checked).toBe(false);
    expect(fields.some((f: any) => f.type === 'password' || f.name === 'g-recaptcha-response')).toBe(false);
    expect(events).toEqual([]);
    expect(submit).not.toHaveBeenCalled();
    expect(w.clicks).not.toHaveBeenCalled();
  });
});

// ------------------------------------------------------------------ panel (content.js)

async function flush(): Promise<void> {
  for (let i = 0; i < 5; i++) await new Promise((r) => setTimeout(r, 0));
}

const CONTEXT = {
  profile: { id: 'default', firstName: 'Adaline', email: 'adaline@example.test' },
  artifacts: { status: 'matched', confidence: 'exact', reason: 'ok', dir: 'acme', resumeFile: 'resume.pdf', coverLetterFile: 'cover.pdf' },
};

function installChrome(win: any) {
  win.chrome = { runtime: { id: 'ext', sendMessage: vi.fn(async (m: any) => (m.op === 'context' ? { ok: true, status: 200, body: CONTEXT } : { ok: false, error: { message: 'no' } })) } };
}

function panelPage(body: string, url: string, title = 'Job') {
  const dom = new JSDOM(page(body, url, title), { runScripts: 'outside-only', url });
  const win = dom.window as any;
  stubFileApis(win);
  installChrome(win);
  win.__JOBHUNT_TEST__ = true;
  for (const src of [ENGINE_SRC, ADAPTERS_SRC, CONTENT_SRC]) win.eval(src);
  return { win, doc: win.document as Document };
}

/** The panel's closed shadow root, reached through the harness-only hook; null when not mounted. */
const panelOf = (doc: Document): ShadowRoot | null => (doc.getElementById('jobhunt-apply-panel') ? (doc.defaultView as any).__jobhuntApplyTest.root : null);
const btn = (doc: Document, text: string) => Array.from(panelOf(doc)!.querySelectorAll('button')).find((b) => b.textContent === text) as HTMLButtonElement;
const userClick = (doc: Document, el: Element) => (doc.defaultView as any).__jobhuntApplyTest.fire(el, 'click');

const FORM_FIELDS = '<div class="field"><label for="fn">First name</label><input id="fn" type="text"></div><div class="field"><label for="em">Email</label><input id="em" type="email"></div><div class="field"><label for="ph">Phone</label><input id="ph" type="tel"></div>';

describe('apply panel with adapters', () => {
  it('shows the ATS and stage and stays usable on a form', async () => {
    const { doc } = panelPage(`<form>${FORM_FIELDS}</form>`, 'https://jobs.lever.co/acme/abc/apply');
    await flush();
    const text = panelOf(doc)!.textContent!;
    expect(text).toContain('Detected: Lever, application form.');
    expect(text).toContain('checkboxes and radios are never set automatically; captcha is yours');
    expect(btn(doc, 'Fill mapped fields').disabled).toBe(false);
    expect(btn(doc, 'Attach resume').disabled).toBe(false);
  });

  it('fills through the label hint on a Workday form', async () => {
    const { win, doc } = panelPage('<form><div data-automation-id="formField-e"><div data-automation-id="formLabel">Email Address</div><input id="em" type="text"></div><div data-automation-id="formField-f"><div data-automation-id="formLabel">First Name</div><input id="fn" type="text"></div></form>', 'https://acme.wd5.myworkdayjobs.com/x/apply');
    await flush();
    userClick(doc, btn(doc, 'Fill mapped fields'));
    await flush();
    void win;
    expect(val(doc, 'em')).toBe('adaline@example.test');
    expect(val(doc, 'fn')).toBe('Adaline');
  });

  const blockedCases: Array<[string, string, string, string]> = [
    ['login', '<form><input id="e" type="text" aria-label="Email"><input type="password"></form>', 'https://acme.wd5.myworkdayjobs.com/x', 'Sign in / create the account yourself'],
    ['account', '<form><input id="e" type="text" aria-label="Email"><input type="password"><input type="password"></form>', 'https://acme.wd5.myworkdayjobs.com/x', 'Sign in / create the account yourself'],
    ['captcha', '<p>Verify you are human</p><div class="g-recaptcha" data-sitekey="k"></div>', 'https://www.indeed.com/x', 'Complete the captcha yourself'],
    ['posting', '<h1>Dev</h1><a href="/acme/abc/apply">Apply for this job</a>', 'https://jobs.lever.co/acme/abc', 'Open the application form'],
  ];
  for (const [stage, body, url, message] of blockedCases) {
    it(`${stage}: says what the human must do and disables Fill and Attach`, async () => {
      const { win, doc } = panelPage(body, url);
      await flush();
      const panel = panelOf(doc)!;
      expect(panel).not.toBeNull();
      expect(panel.textContent).toContain(message);
      expect(btn(doc, 'Fill mapped fields').disabled).toBe(true);
      expect(btn(doc, 'Attach resume').disabled).toBe(true);
      expect(btn(doc, 'Attach cover letter').disabled).toBe(true);
      // Even a forced click does nothing, from the page or as a user action on the disabled button.
      btn(doc, 'Fill mapped fields').dispatchEvent(new win.MouseEvent('click', { bubbles: true }));
      userClick(doc, btn(doc, 'Fill mapped fields'));
      expect((doc.getElementById('e') as HTMLInputElement | null)?.value ?? '').toBe('');
    });
  }

  it('does not mount on an unknown page with no fields', async () => {
    const { doc } = panelPage('<p>Careers</p>', 'https://jobs.lever.co/acme');
    await flush();
    expect(panelOf(doc)).toBeNull();
  });

  it('mounts once even when the content script is evaluated twice', async () => {
    const { win, doc } = panelPage(`<form>${FORM_FIELDS}</form>`, 'https://boards.greenhouse.io/a/jobs/1');
    await flush();
    win.eval(CONTENT_SRC);
    await flush();
    expect(doc.querySelectorAll('#jobhunt-apply-panel')).toHaveLength(1);
  });

  it('enables Fill after a Rescan once the form appears', async () => {
    const { win, doc } = panelPage('<form><input id="e" type="text" aria-label="Email"><input type="password"></form>', 'https://acme.wd5.myworkdayjobs.com/x');
    await flush();
    expect(btn(doc, 'Fill mapped fields').disabled).toBe(true);
    doc.querySelector('input[type=password]')!.remove();
    doc.body.insertAdjacentHTML('beforeend', '<input id="a" type="text" aria-label="First name"><input id="b" type="text" aria-label="Phone">');
    userClick(doc, btn(doc, 'Rescan'));
    void win;
    await flush();
    expect(panelOf(doc)!.textContent).toContain('application form');
    expect(btn(doc, 'Fill mapped fields').disabled).toBe(false);
  });
});

describe('apply panel in frames', () => {
  function framed(topBody: string, frameBody: string) {
    const dom = new JSDOM(page(`${topBody}<iframe id="f"></iframe>`, 'https://careers-a.icims.com/jobs/1/job'), { runScripts: 'outside-only', url: 'https://careers-a.icims.com/jobs/1/job' });
    const top = dom.window as any;
    const frame = (top.document.getElementById('f') as HTMLIFrameElement).contentWindow as any;
    frame.document.body.innerHTML = frameBody;
    for (const w of [top, frame]) {
      stubFileApis(w);
      installChrome(w);
      w.__JOBHUNT_TEST__ = true;
      for (const src of [ENGINE_SRC, ADAPTERS_SRC, CONTENT_SRC]) w.eval(src);
    }
    return { top: top.document as Document, frame: frame.document as Document };
  }

  it('mounts in the frame that holds the form when the top frame has none', async () => {
    const { top, frame } = framed('<h1>Job</h1>', `<form>${FORM_FIELDS}</form>`);
    await flush();
    expect(panelOf(frame)).not.toBeNull();
    expect(panelOf(top)).toBeNull();
  });

  it('does not mount in a frame when the top frame has fields', async () => {
    const { top, frame } = framed(`<form>${FORM_FIELDS}</form>`, `<form>${FORM_FIELDS}</form>`);
    await flush();
    expect(panelOf(top)).not.toBeNull();
    expect(panelOf(frame)).toBeNull();
  });

  it('does not mount in a frame with fewer than three fields', async () => {
    const { top, frame } = framed('<h1>Job</h1>', '<input type="text" aria-label="Email"><input type="text" aria-label="Phone">');
    await flush();
    expect(panelOf(frame)).toBeNull();
    expect(panelOf(top)).toBeNull();
  });

  it('shows a handoff in the top frame so the user sees why nothing is happening', async () => {
    const { top, frame } = framed('<form><input type="text" aria-label="Email"><input type="password"></form>', '<p>nothing</p>');
    await flush();
    expect(panelOf(top)!.textContent).toContain('Sign in / create the account yourself');
    expect(panelOf(frame)).toBeNull();
  });
});

describe('content script without adapters', () => {
  it('falls back to a plain form or unknown stage', async () => {
    const dom = new JSDOM(page(`<form>${FORM_FIELDS}</form>`, 'https://boards.greenhouse.io/a/jobs/1'), { runScripts: 'outside-only', url: 'https://boards.greenhouse.io/a/jobs/1' });
    const win = dom.window as any;
    installChrome(win);
    win.__JOBHUNT_TEST__ = true;
    win.eval(ENGINE_SRC);
    win.eval(CONTENT_SRC);
    await flush();
    expect(panelOf(win.document)!.textContent).toContain('application form');
    expect(btn(win.document, 'Fill mapped fields').disabled).toBe(false);
  });
});

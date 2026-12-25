/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from 'node:fs';
import path from 'node:path';
import { JSDOM } from 'jsdom';
import { describe, expect, it } from 'vitest';

const SRC = fs.readFileSync(path.join('extension', 'apply', 'autopilot.js'), 'utf8');

function load(html: string) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url: 'https://boards.greenhouse.io/acme/jobs/1' });
  const win = dom.window as any;
  win.eval(SRC);
  return { win, doc: win.document as Document, ap: win.__jobhuntAutopilot };
}

const ADAPTERS = fs.readFileSync(path.join('extension', 'apply', 'adapters.js'), 'utf8');

function loadAt(html: string, url: string) {
  const dom = new JSDOM(html, { runScripts: 'outside-only', url });
  const win = dom.window as any;
  win.eval(ADAPTERS);
  win.eval(SRC);
  return { doc: win.document as Document, ap: win.__jobhuntAutopilot };
}

const label = (r: any) => (r ? r.label : null);

describe('autopilot.findApply', () => {
  it('finds the Apply button and link on a posting', () => {
    const a = load('<body><a href="/acme/apply">Apply for this job</a></body>');
    expect(label(a.ap.findApply(a.doc))).toBe('Apply for this job');
    const b = load('<body><button>Apply now</button></body>');
    expect(label(b.ap.findApply(b.doc))).toBe('Apply now');
  });

  it('ignores hidden and disabled controls and unrelated text', () => {
    const { ap, doc } = load('<body><button style="display:none">Apply</button><button disabled>Apply</button><button>Applications</button></body>');
    expect(ap.findApply(doc)).toBeNull();
  });
});

describe('autopilot.findApply on Indeed', () => {
  const page = '<body><input name="q"><button>Apply now</button></body>';
  it('finds the Apply button on a posting page', () => {
    const { ap, doc } = loadAt(page, 'https://ca.indeed.com/viewjob?jk=1');
    expect(label(ap.findApply(doc))).toBe('Apply now');
  });
  it('does not read the page outside a posting or form', () => {
    const { ap, doc } = loadAt(page, 'https://ca.indeed.com/jobs?q=dev');
    expect(ap.findApply(doc)).toBeNull();
  });
});

describe('autopilot.findAdvance', () => {
  it('takes Next / Continue / Save and continue', () => {
    for (const text of ['Next', 'Continue', 'Save and Continue', 'Save & Continue', 'Next step']) {
      const { ap, doc } = load(`<body><button>${text}</button></body>`);
      expect(label(ap.findAdvance(doc))).toBe(text);
    }
  });

  it('never takes a control that could submit', () => {
    const cases = [
      '<button type="submit">Submit application</button>',
      '<button>Submit</button>',
      '<button>Continue</button><script></script>'.replace('<button>Continue</button>', '<button id="submit-btn">Continue</button>'),
      '<button data-automation-id="submit">Next</button>',
      '<button aria-label="Send application">Next</button>',
      '<button>Finish</button>',
      '<button>Apply</button>',
    ];
    for (const html of cases) {
      const { ap, doc } = load(`<body>${html}</body>`);
      expect(ap.findAdvance(doc), html).toBeNull();
    }
  });

  it('skips a submit button inside a form that has fields, but takes a plain Continue button', () => {
    const form = (btn: string) => `<body><form><input type="text" name="x">${btn}</form></body>`;
    const a = load(form('<button type="submit">Continue</button>'));
    expect(a.ap.findAdvance(a.doc)).toBeNull();
    const b = load(form('<button type="button">Continue</button>'));
    expect(label(b.ap.findAdvance(b.doc))).toBe('Continue');
  });

  it('presses the control it found, and nothing else', () => {
    const { ap, doc, win } = load('<body><button id="a">Next</button><button id="b">Submit</button></body>');
    const hits: string[] = [];
    doc.getElementById('a')!.addEventListener('click', () => hits.push('a'));
    doc.getElementById('b')!.addEventListener('click', () => hits.push('b'));
    win.HTMLElement.prototype.scrollIntoView = () => {};
    ap.press(ap.findAdvance(doc).el);
    expect(hits).toEqual(['a']);
  });

  it('does not see the panel\'s own buttons', () => {
    const { ap, doc } = load('<body><div id="jobhunt-apply-panel"><button>Next</button></div></body>');
    expect(ap.findAdvance(doc)).toBeNull();
  });
});

describe('autopilot.hasSubmit / missingRequired', () => {
  it('reports a final submit control without taking it', () => {
    const { ap, doc } = load('<body><button>Submit application</button></body>');
    expect(ap.hasSubmit(doc)).toBe(true);
    expect(ap.findAdvance(doc)).toBeNull();
  });

  it('lists required fields that are still empty, ignoring file uploads', () => {
    const { ap } = load('<body></body>');
    const missing = ap.missingRequired([
      { label: 'A', required: true, filled: true, type: 'text' },
      { label: 'B', required: true, filled: false, type: 'text' },
      { label: 'C', required: false, filled: false, type: 'text' },
      { label: 'D', required: true, filled: false, type: 'file' },
    ]);
    expect(missing.map((f: any) => f.label)).toEqual(['B']);
  });
});

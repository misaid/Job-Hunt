/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { loadEngine } from './engine-helpers.js';

const WORK_BLOCK = (n: number) => `
  <div class="exp">
    <label for="t${n}">Job Title*</label><input id="t${n}" type="text">
    <label for="c${n}">Company*</label><input id="c${n}" type="text">
    <label for="l${n}">Location</label><input id="l${n}" type="text">
    <label for="cur${n}">I currently work here</label><input id="cur${n}" type="checkbox">
    <label for="f${n}">From* current value is MM/YYYY</label><input id="f${n}" type="text" placeholder="MM/YYYY">
    <label for="e${n}">To* current value is MM/YYYY</label><input id="e${n}" type="text" placeholder="MM/YYYY">
    <label for="d${n}">Role Description</label><textarea id="d${n}"></textarea>
  </div>`;

const EDU_BLOCK = `
  <div class="edu">
    <label for="s">School or University*</label><input id="s" type="text">
    <label for="dg">Degree*</label><input id="dg" type="text">
    <label for="fs">Field of Study</label><input id="fs" type="text">
    <label for="ef">From</label><input id="ef" type="text" placeholder="MM/YYYY">
    <label for="et">To (Actual or Expected)</label><input id="et" type="text" placeholder="MM/YYYY">
  </div>`;

const page = (body: string) => `<!doctype html><html><body><form>${body}</form></body></html>`;
const val = (doc: Document, id: string) => (doc.getElementById(id) as HTMLInputElement).value;

const JOBS = [
  { title: 'Software Developer', company: 'Freelance', location: 'Remote', start: '2026-07', end: '', current: true, bullets: ['Built things', 'Shipped things'] },
  { title: 'Analyst', company: 'Nexzones', location: 'Edmonton, AB', start: '2024-09', end: '2024-12', current: false, bullets: ['Did analysis'] },
];

describe('fillResumeSection', () => {
  it('fills the first empty work block, ticks "currently work here" first, skips the end date', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1)));
    const cur = doc.getElementById('cur1') as HTMLInputElement;
    // Records what was filled when the box was clicked: the tick has to come before the dates.
    let fromAtClick: string | null = null;
    cur.addEventListener('click', () => { fromAtClick = val(doc, 'f1'); });
    const res = api.fillResumeSection(doc, 'work', JOBS);
    expect(val(doc, 't1')).toBe('Software Developer');
    expect(val(doc, 'c1')).toBe('Freelance');
    expect(val(doc, 'l1')).toBe('Remote');
    expect(val(doc, 'f1')).toBe('07/2026');
    expect(val(doc, 'e1')).toBe('');
    expect(cur.checked).toBe(true);
    expect(fromAtClick).toBe('');
    expect(res.details.some((d: any) => d.role === 'current' && d.outcome === 'filled')).toBe(true);
    expect(val(doc, 'd1')).toBe('- Built things\n- Shipped things');
    expect(res.placed).toBe(1);
    expect(res.remaining).toBe(1);
  });

  it('treats an end date of "Present" as a current role', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1)));
    const open = [{ ...JOBS[1], end: 'Present', current: undefined }];
    api.fillResumeSection(doc, 'work', open);
    expect((doc.getElementById('cur1') as HTMLInputElement).checked).toBe(true);
    expect(val(doc, 'f1')).toBe('09/2024');
    expect(val(doc, 'e1')).toBe('');
  });

  it('leaves a checkbox the page will not tick to the user, and keeps going', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1)));
    const cur = doc.getElementById('cur1') as HTMLInputElement;
    cur.addEventListener('click', (e) => e.preventDefault());
    const res = api.fillResumeSection(doc, 'work', JOBS);
    expect(cur.checked).toBe(false);
    expect(res.details.some((d: any) => d.role === 'current' && d.outcome === 'flagged')).toBe(true);
    expect(val(doc, 'f1')).toBe('07/2026');
  });

  it('fills the next entry once the page has another empty block, without touching filled ones', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1) + WORK_BLOCK(2)));
    const res = api.fillResumeSection(doc, 'work', JOBS);
    expect(val(doc, 't1')).toBe('Software Developer');
    expect(val(doc, 't2')).toBe('Analyst');
    expect(val(doc, 'e2')).toBe('12/2024');
    expect(res.placed).toBe(2);
    expect(res.remaining).toBe(0);
  });

  it('is idempotent: entries already on the page are not duplicated', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1) + WORK_BLOCK(2)));
    api.fillResumeSection(doc, 'work', JOBS);
    const again = api.fillResumeSection(doc, 'work', JOBS);
    expect(again.placed).toBe(0);
    expect(again.present).toBe(2);
    expect(val(doc, 't2')).toBe('Analyst');
  });

  it('never fills a block someone typed in', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1)));
    (doc.getElementById('t1') as HTMLInputElement).value = 'My own title';
    const res = api.fillResumeSection(doc, 'work', JOBS);
    expect(val(doc, 't1')).toBe('My own title');
    expect(res.placed).toBe(0);
    expect(res.remaining).toBe(2);
  });

  it('keeps work and education blocks apart even though both have From and To', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1) + EDU_BLOCK));
    api.fillResumeSection(doc, 'education', [{ school: 'University of Alberta', degree: 'B.Sc.', field: 'Computer Science', location: '', start: '2022-09', end: '2025-06' }]);
    expect(val(doc, 's')).toBe('University of Alberta');
    expect(val(doc, 'dg')).toBe('Bachelor of Science');
    expect(val(doc, 'fs')).toBe('Computer Science');
    expect(val(doc, 'ef')).toBe('09/2022');
    expect(val(doc, 'et')).toBe('06/2025');
    expect(val(doc, 'f1')).toBe('');
    expect(val(doc, 't1')).toBe('');
  });

  it('flags a date it cannot write and leaves the box empty', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1)));
    const res = api.fillResumeSection(doc, 'work', [{ ...JOBS[1], start: '2024' }]);
    expect(val(doc, 'f1')).toBe('');
    expect(res.details.some((d: any) => d.role === 'from' && d.outcome === 'flagged')).toBe(true);
  });

  it('trims the description to the field limit by dropping whole bullets', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1)));
    (doc.getElementById('d1') as HTMLTextAreaElement).maxLength = 30;
    api.fillResumeSection(doc, 'work', [{ ...JOBS[1], bullets: ['aaaaaaaaaaaaaaaaaaaa', 'bbbbbbbbbbbbbbbbbbbb'] }]);
    expect(val(doc, 'd1')).toBe('- aaaaaaaaaaaaaaaaaaaa');
  });

  it('never clicks submit or any button', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1) + '<button type="submit" id="go">Submit</button>'));
    let clicked = false;
    doc.getElementById('go')!.addEventListener('click', () => { clicked = true; });
    api.fillResumeSection(doc, 'work', JOBS);
    expect(clicked).toBe(false);
  });

  it('rejects an unknown section', () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1)));
    expect(api.fillResumeSection(doc, 'admin', JOBS).error).toBe('unknown section');
  });
});

describe('addSkills', () => {
  it('types each skill into the skills box and presses Enter', async () => {
    const { doc, api } = loadEngine(page('<label for="sk">Type to Add Skills*</label><input id="sk" type="text">'));
    const seen: string[] = [];
    const box = doc.getElementById('sk') as HTMLInputElement;
    box.addEventListener('keydown', (e: any) => { if (e.key === 'Enter') { seen.push(box.value); box.value = ''; } });
    const res = await api.addSkills(doc, ['TypeScript', 'Python', '']);
    expect(seen).toEqual(['TypeScript', 'Python']);
    expect(res.typed).toBe(2);
  }, 20000);

  it('searches each skill with Enter, waits for the list, and presses the matching checkbox', async () => {
    const html = page(`<div data-automation-id="formField-skills"><label for="sk">Type to Add Skills*</label><input id="sk" type="text" data-uxi-widget-type="selectinput"><div id="pop"></div><span id="chips"></span></div>`);
    const { doc, api } = loadEngine(html);
    const box = doc.getElementById('sk') as HTMLInputElement;
    const pop = doc.getElementById('pop') as HTMLElement;
    const chips = doc.getElementById('chips') as HTMLElement;
    // Workday runs the search on Enter, draws the match a moment later, and takes it when its checkbox is pressed.
    box.addEventListener('keydown', (e: any) => {
      if (e.key !== 'Enter' || !box.value) return;
      const text = box.value;
      setTimeout(() => {
        pop.innerHTML = '';
        const opt = doc.createElement('div');
        opt.setAttribute('role', 'option');
        opt.setAttribute('data-automation-id', 'promptOption');
        opt.innerHTML = `<input type="checkbox" data-automation-id="promptLeafNode"><span>${text}</span>`;
        opt.querySelector('input')!.addEventListener('click', () => {
          chips.textContent += `${text} `;
          box.value = '';
          pop.innerHTML = '';
        });
        pop.appendChild(opt);
      }, 300);
    });
    const res = await api.addSkills(doc, ['TypeScript', 'Python']);
    expect(chips.textContent).toContain('TypeScript');
    expect(chips.textContent).toContain('Python');
    expect(res.typed).toBe(2);
    expect(res.rejected).toBe(0);
  }, 20000);

  it('fills a plain skills box at once, one Enter per skill, without waiting for a list', async () => {
    const { doc, api } = loadEngine(page('<label for="sk">Type to Add Skills*</label><input id="sk" type="text">'));
    const box = doc.getElementById('sk') as HTMLInputElement;
    let enters = 0;
    box.addEventListener('keydown', (e: any) => { if (e.key === 'Enter') { enters += 1; box.value = ''; } });
    const started = Date.now();
    const res = await api.addSkills(doc, ['Go', 'Rust', 'Java', 'SQL', 'Docker']);
    expect(Date.now() - started).toBeLessThan(1500);
    expect(enters).toBe(5);
    expect(res.typed).toBe(5);
  }, 20000);

  it('says so when there is no skills box', async () => {
    const { doc, api } = loadEngine(page('<label for="x">Name</label><input id="x" type="text">'));
    const res = await api.addSkills(doc, ['Go']);
    expect(res.error).toBe('no skills box found');
  });
});

describe('fillWebsites', () => {
  it('fills empty website boxes with non-LinkedIn links and skips ones already on the page', async () => {
    const { doc, api } = loadEngine(page('<label for="w1">Website</label><input id="w1" type="text"><label for="w2">Website</label><input id="w2" type="text">'));
    const res = await api.fillWebsites(doc, [
      { label: 'LinkedIn', url: 'https://www.linkedin.com/in/me' },
      { label: 'GitHub', url: 'https://github.com/me' },
      { label: 'Site', url: 'https://me.dev' },
    ]);
    expect(val(doc, 'w1')).toBe('https://github.com/me');
    expect(val(doc, 'w2')).toBe('https://me.dev');
    expect(res.filled).toBe(2);
    const again = await api.fillWebsites(doc, [{ label: 'GitHub', url: 'https://github.com/me' }]);
    expect(again.present).toBe(1);
  });
});

describe('Workday resume upload', () => {
  it('finds the hidden upload box whose Resume/CV heading is several levels up', () => {
    const html = `<!doctype html><html><body><main><div data-automation-id="applyFlowMyExpPage">
      <div><h4>Resume/CV</h4><p>Upload a copy of your resume / CV in support of your application.</p>
      <div><div><p>Upload a file (5MB max)*</p><div><div><div data-automation-id="attachments-FileUpload"><div style="display:none"><input type="file" data-automation-id="file-upload-input-ref"></div><span>Drop files here or Select files</span></div></div></div></div></div>
      </div></div></main></body></html>`;
    const { doc, api } = loadEngine(html);
    api.extractFields(doc);
    const id = api.findUpload('resume_file');
    expect(id).not.toBeNull();
    const res = api.attachFile(doc, id, { fileName: 'cv.pdf', mime: 'application/pdf', base64: 'JVBERi0xLjQK' });
    expect(res.ok).toBe(true);
  });
});

describe('fillWebsites add button', () => {
  it('presses the Websites Add button for each link that has no box', async () => {
    const html = `<!doctype html><html><body><main>
      <h3>Websites</h3>
      <div id="sites"><label for="w1">URL</label><input id="w1" type="text"></div>
      <button type="button" id="addw">Add</button>
      <h3>Skills</h3>
    </main></body></html>`;
    const { doc, api } = loadEngine(html);
    let n = 1;
    doc.getElementById('addw')!.addEventListener('click', () => {
      n += 1;
      const wrap = doc.createElement('div');
      wrap.innerHTML = `<label for="w${n}">URL</label><input id="w${n}" type="text">`;
      doc.getElementById('sites')!.appendChild(wrap);
    });
    const res = await api.fillWebsites(doc, [
      { label: 'GitHub', url: 'https://github.com/me' },
      { label: 'Site', url: 'https://me.dev' },
      { label: 'Blog', url: 'https://blog.me.dev' },
    ]);
    expect(res.added).toBe(2);
    expect(res.filled).toBe(3);
    expect(val(doc, 'w3')).toBe('https://blog.me.dev');
  }, 20000);
});

describe('Workday-style date and dropdown fields', () => {
  const SEGMENTED = (n: string) => `
    <label for="${n}m">From*<span> current value is MM/YYYY</span></label>
    <input id="${n}m" type="text" role="spinbutton" data-automation-id="dateSectionMonth-input" placeholder="MM" maxlength="2" aria-label="Month">
    <input id="${n}y" type="text" role="spinbutton" data-automation-id="dateSectionYear-input" placeholder="YYYY" maxlength="4" aria-label="Year">`;
  const SEG_TO = `
    <label for="tom">To*<span> current value is MM/YYYY</span></label>
    <input id="tom" type="text" role="spinbutton" data-automation-id="dateSectionMonth-input" placeholder="MM" maxlength="2" aria-label="Month">
    <input id="toy" type="text" role="spinbutton" data-automation-id="dateSectionYear-input" placeholder="YYYY" maxlength="4" aria-label="Year">`;

  it('fills split month and year boxes for From and To', () => {
    const html = `<div><label for="t">Job Title*</label><input id="t" type="text"><label for="c">Company*</label><input id="c" type="text">${SEGMENTED('fr')}${SEG_TO}</div>`;
    const { doc, api } = loadEngine(page(html));
    api.fillResumeSection(doc, 'work', [{ title: 'Analyst', company: 'Nexzones', location: '', start: '2024-09', end: '2024-12', current: false, bullets: [] }]);
    expect(val(doc, 'frm')).toBe('09');
    expect(val(doc, 'fry')).toBe('2024');
    expect(val(doc, 'tom')).toBe('12');
    expect(val(doc, 'toy')).toBe('2024');
  });

  it('writes only the year into a year-only education date', () => {
    const html = `<div><label for="s">School or University*</label><input id="s" type="text">
      <label for="fr">From*<span> current value is YYYY</span></label><input id="fr" type="text">
      <label for="to">To (Actual or Expected)*<span> current value is YYYY</span></label><input id="to" type="text"></div>`;
    const { doc, api } = loadEngine(page(html));
    api.fillResumeSection(doc, 'education', [{ school: 'University of Alberta', degree: 'B.Sc.', field: 'Computer Science', location: '', start: '2022-09', end: '2025-06' }]);
    expect(val(doc, 'fr')).toBe('2022');
    expect(val(doc, 'to')).toBe('2025');
  });

  it('tells you what to pick when degree and field are dropdowns it cannot operate', () => {
    const html = `<div><label for="s">School or University*</label><input id="s" type="text">
      <label for="fs">Field of Study* 0 items selected</label><input id="fs" type="text"></div>`;
    const { doc, api } = loadEngine(page(html));
    const res = api.fillResumeSection(doc, 'education', [{ school: 'University of Alberta', degree: 'B.Sc.', field: 'Computer Science', location: '', start: '2022-09', end: '2025-06' }]);
    expect(val(doc, 's')).toBe('University of Alberta');
    expect(val(doc, 'fs')).toBe('');
    const reasons = res.details.filter((d: any) => d.outcome === 'flagged').map((d: any) => `${d.role}: ${d.reason}`);
    expect(reasons).toContain('degree: pick "Bachelor of Science" from the dropdown yourself');
    expect(reasons).toContain('field: pick "Computer Science" from the dropdown yourself');
  });
});

describe('degree names', () => {
  it('uses the degree level a dropdown lists, not the full resume line', () => {
    const html = '<div><label for="s">School*</label><input id="s" type="text"><label for="dg">Degree*</label><select id="dg"><option value="">Select One</option><option>Bachelor of Arts</option><option>Bachelor of Science</option><option>Master of Science</option></select></div>';
    const { doc, api } = loadEngine(page(html));
    // A native select is filled with the matching option.
    api.fillResumeSection(doc, 'education', [{ school: 'University of Alberta', degree: 'Bachelor of Science in Computer Science', field: 'Computer Science', location: '', start: '2022-09', end: '2025-06' }]);
    expect((doc.getElementById('dg') as HTMLSelectElement).value).toBe('Bachelor of Science');
  });

  it('expands an abbreviation before matching', () => {
    const html = '<div><label for="s">School*</label><input id="s" type="text"><label for="dg">Degree*</label><select id="dg"><option value="">Select One</option><option>Bachelor of Science</option></select></div>';
    const { doc, api } = loadEngine(page(html));
    api.fillResumeSection(doc, 'education', [{ school: 'X', degree: 'B.Sc.', field: '', location: '', start: '2022-09', end: '2025-06' }]);
    expect((doc.getElementById('dg') as HTMLSelectElement).value).toBe('Bachelor of Science');
  });
});

describe('typed dates', () => {
  it('types the digits key by key so a masked MM/YYYY box takes them', () => {
    const html = '<div><label for="t">Job Title*</label><input id="t" type="text"><label for="f">From*</label><input id="f" type="text" placeholder="MM/YYYY"><label for="o">To*</label><input id="o" type="text" placeholder="MM/YYYY"></div>';
    const { doc, api } = loadEngine(page(html));
    const keys: string[] = [];
    for (const id of ['f', 'o']) {
      const el = doc.getElementById(id) as HTMLInputElement;
      el.addEventListener('keydown', (e) => keys.push((e as KeyboardEvent).key));
      // The page's own mask: it only reacts to typed input and inserts the slash after the month.
      el.addEventListener('input', () => {
        const d = el.value.replace(/\D/g, '');
        el.value = d.length > 2 ? d.slice(0, 2) + '/' + d.slice(2) : d;
      });
    }
    api.fillResumeSection(doc, 'work', [{ title: 'Developer', company: 'Acme', location: '', start: '2024-09', end: '2024-12', current: false, dates: '', bullets: [] }]);
    expect(val(doc, 'f')).toBe('09/2024');
    expect(val(doc, 'o')).toBe('12/2024');
    expect(keys.join('')).toBe('092024122024');
  });
});

describe('stuck date boxes', () => {
  it('clears a box that stops after the month and says so', () => {
    const html = '<div><label for="t">Job Title*</label><input id="t" type="text"><label for="f">From*</label><input id="f" type="text" placeholder="MM/YYYY"></div>';
    const { doc, api } = loadEngine(page(html));
    const el = doc.getElementById('f') as HTMLInputElement;
    el.addEventListener('input', () => {
      const d = el.value.replace(/\D/g, '').slice(0, 2);
      el.value = d.length === 2 ? d + '/' : d;
    });
    const res = api.fillResumeSection(doc, 'work', [{ title: 'Developer', company: 'Acme', location: '', start: '2026-07', end: '', current: true, dates: '', bullets: [] }]);
    expect(el.value).toBe('');
    expect(JSON.stringify(res.details)).toContain('type 07/2026 yourself');
  });
});

describe('slow typing', () => {
  it('waits between digits so a box that re-renders after the month keeps the year', async () => {
    const html = '<div><label for="t">Job Title*</label><input id="t" type="text"><label for="f">From*</label><input id="f" type="text" placeholder="MM/YYYY"></div>';
    const { doc, api } = loadEngine(page(html));
    const el = doc.getElementById('f') as HTMLInputElement;
    const win = doc.defaultView as Window;
    // The page re-renders a moment after each input and drops anything typed while it is busy.
    let busy = false;
    el.addEventListener('beforeinput', (e) => { if (busy) e.preventDefault(); });
    el.addEventListener('input', () => {
      busy = true;
      win.setTimeout(() => {
        const d = el.value.replace(/\D/g, '');
        el.value = d.length > 2 ? d.slice(0, 2) + '/' + d.slice(2) : d.length === 2 ? d + '/' : d;
        busy = false;
      }, 40);
    });
    const res = await api.fillResumeSectionSlowly(doc, 'work', [{ title: 'Developer', company: 'Acme', location: '', start: '2026-07', end: '', current: true, dates: '', bullets: [] }]);
    expect(el.value).toBe('07/2026');
    expect(JSON.stringify(res.details)).not.toContain('yourself"');
  });
});

describe('slow fill keeps every entry', () => {
  it('fills two entries and puts back a description the page wipes', async () => {
    const entry = (t: string, c: string) => `<label for="t${t}">Job Title*</label><input id="t${t}" type="text"><label for="c${t}">Company*</label><input id="c${t}" type="text"><label for="f${t}">From*</label><input id="f${t}" type="text" placeholder="MM/YYYY"><label for="o${t}">To*</label><input id="o${t}" type="text" placeholder="MM/YYYY"><label for="d${t}">Role Description</label><textarea id="d${t}"></textarea>`;
    const { doc, api } = loadEngine(page('<div>' + entry('1', 'a') + '</div><div>' + entry('2', 'b') + '</div>'));
    const win = doc.defaultView as Window;
    // Typing a date makes the page redraw and wipe the description once.
    let wiped = false;
    (doc.getElementById('f1') as HTMLInputElement).addEventListener('input', () => {
      if (!wiped) { wiped = true; (doc.getElementById('d1') as HTMLTextAreaElement).value = ''; }
    });
    void win;
    const res = await api.fillResumeSectionSlowly(doc, 'work', [
      { title: 'One', company: 'A', location: '', start: '2024-09', end: '2024-12', current: false, dates: '', bullets: ['alpha beta'] },
    ]);
    expect(val(doc, 'd1')).toContain('alpha beta');
    expect(val(doc, 'f1')).toBe('09/2024');
    expect(res.flagged).toBe(0);
  });
});

describe('key-driven date widgets', () => {
  const html = '<div><label for="t">Job Title*</label><input id="t" type="text"><label for="f">From*</label><input id="f" type="text" placeholder="MM/YYYY"></div>';
  const job = [{ title: 'Developer', company: 'Acme', location: '', start: '2026-07', end: '', current: true, dates: '', bullets: [] }];

  it('lets a widget that handles the key itself take the digits', async () => {
    const { doc, api } = loadEngine(page(html));
    const el = doc.getElementById('f') as HTMLInputElement;
    let state = '';
    el.addEventListener('keydown', (e) => {
      e.preventDefault();
      if (/^\d$/.test((e as KeyboardEvent).key)) state += (e as KeyboardEvent).key;
      el.value = state.length > 2 ? state.slice(0, 2) + '/' + state.slice(2) : state;
    });
    const res = await api.fillResumeSectionSlowly(doc, 'work', job);
    expect(el.value).toBe('07/2026');
    expect(res.flagged).toBe(0);
  });

  it('flags a date the page wipes after the fact', async () => {
    const { doc, api } = loadEngine(page(html));
    const el = doc.getElementById('f') as HTMLInputElement;
    el.addEventListener('blur', () => { setTimeout(() => { el.value = ''; }, 50); });
    const res = await api.fillResumeSectionSlowly(doc, 'work', job);
    expect(JSON.stringify(res.details)).toContain('the page cleared the date; type 07/2026 yourself');
  });
});

describe('Workday split date widget', () => {
  const widget = (id: string, label: string) => `<fieldset><legend><label id="l${id}"><span>${label}<abbr>*</abbr></span></label></legend>
    <div aria-hidden="true" id="hidden-${id}">current value is MM/YYYY</div>
    <div id="${id}" aria-labelledby="hidden-${id}" role="group" data-automation-id="dateInputWrapper">
      <input role="spinbutton" aria-label="Month" id="${id}-m" data-automation-id="dateSectionMonth-input" value="">
      <input role="spinbutton" aria-label="Year" id="${id}-y" tabindex="-1" data-automation-id="dateSectionYear-input" value="">
    </div></fieldset>`;
  const html = '<div><label for="t">Job Title*</label><input id="t" type="text">' + widget('sd', 'From') + '</div>';
  const job = [{ title: 'Developer', company: 'Acme', location: '', start: '2026-07', end: '', current: true, dates: '', bullets: [] }];

  function wire(doc: Document, mode: 'keys' | 'values') {
    const m = doc.getElementById('sd-m') as HTMLInputElement;
    const y = doc.getElementById('sd-y') as HTMLInputElement;
    const hidden = doc.getElementById('hidden-sd') as HTMLElement;
    const state = { m: '', y: '' };
    // The live Workday page drops the leading zero of a month ("07" shows as "7"), as the page's own box does.
    const show = () => { hidden.textContent = `current value is ${state.m ? String(Number(state.m)) : 'MM'}/${state.y || 'YYYY'}`; };
    const keys = (el: HTMLInputElement, which: 'm' | 'y', max: number, next?: HTMLInputElement) => el.addEventListener('keydown', (e) => {
      e.preventDefault();
      const k = (e as KeyboardEvent).key;
      if (!/^\d$/.test(k) || state[which].length >= max) return;
      state[which] += k;
      el.value = state[which];
      show();
      if (state[which].length === max && next) next.focus();
    });
    const values = (el: HTMLInputElement, which: 'm' | 'y') => el.addEventListener('input', (e) => {
      // Reads only an edit announced as a plain event, not typed text.
      if ((e as InputEvent).inputType) return;
      state[which] = el.value;
      show();
    });
    if (mode === 'keys') { keys(m, 'm', 2, y); keys(y, 'y', 4); } else { values(m, 'm'); values(y, 'y'); }
    return { drop: () => { state.m = ''; state.y = ''; m.value = ''; y.value = ''; show(); } };
  }

  it('types the month, lets the page move on, then types the year', async () => {
    const { doc, api } = loadEngine(page(html));
    wire(doc, 'keys');
    const res = await api.fillResumeSectionSlowly(doc, 'work', job);
    expect((doc.getElementById('hidden-sd') as HTMLElement).textContent).toBe('current value is 7/2026');
    expect(res.flagged).toBe(0);
  });

  it('falls back to plain values for a page that ignores keys', async () => {
    const { doc, api } = loadEngine(page(html));
    wire(doc, 'values');
    const res = await api.fillResumeSectionSlowly(doc, 'work', job);
    expect((doc.getElementById('hidden-sd') as HTMLElement).textContent).toBe('current value is 7/2026');
    expect(res.flagged).toBe(0);
  });

  it('says what the page shows when neither way works', async () => {
    const { doc, api } = loadEngine(page(html));
    const res = await api.fillResumeSectionSlowly(doc, 'work', job);
    expect(JSON.stringify(res.details)).toContain('type 07/2026 yourself');
  });

  it('types a date again when the page drops it after the other fields went in', async () => {
    const { doc, api } = loadEngine(page(html + '<label for="after">Role Description</label><textarea id="after"></textarea>'));
    const page_ = wire(doc, 'keys');
    const hidden = doc.getElementById('hidden-sd') as HTMLElement;
    let wiped = false;
    // The page throws the uncommitted date away once, a moment after the last field is touched.
    doc.getElementById('after')!.addEventListener('focusin', () => {
      if (wiped) return;
      wiped = true;
      doc.defaultView!.setTimeout(() => page_.drop(), 100);
    });
    const res = await api.fillResumeSectionSlowly(doc, 'work', job);
    expect(wiped).toBe(true);
    expect(res.flagged).toBe(0);
    expect(hidden.textContent).toBe('current value is 7/2026');
  });

  it('says so when the page keeps dropping the date', async () => {
    const { doc, api } = loadEngine(page(html + '<label for="after">Role Description</label><textarea id="after"></textarea>'));
    const page_ = wire(doc, 'keys');
    doc.getElementById('after')!.addEventListener('focusin', () => {
      doc.defaultView!.setTimeout(() => page_.drop(), 100);
    });
    const res = await api.fillResumeSectionSlowly(doc, 'work', job);
    const from = res.details.find((d: { role: string }) => d.role === 'from');
    expect(from.outcome).toBe('flagged');
    expect(from.reason).toContain('the page cleared the date');
    expect(res.filled + res.flagged).toBeGreaterThan(0);
  });

  it('presses the overlay on each date box before typing, as a mouse would', async () => {
    const withOverlay = html.replace('<input role="spinbutton" aria-label="Month"', '<div data-automation-id="dateSectionMonth-display" tabindex="0">MM</div><input role="spinbutton" aria-label="Month"');
    const { doc, api } = loadEngine(page(withOverlay));
    wire(doc, 'keys');
    const seen: string[] = [];
    const overlay = doc.querySelector('[data-automation-id="dateSectionMonth-display"]') as HTMLElement;
    ['mousedown', 'click'].forEach((type) => overlay.addEventListener(type, () => seen.push(type)));
    (doc.getElementById('sd-m') as HTMLElement).addEventListener('keydown', () => seen.push('key'));
    await api.fillResumeSectionSlowly(doc, 'work', job);
    expect(seen.slice(0, 3)).toEqual(['mousedown', 'click', 'key']);
  });

  it('presses Enter in the year box before leaving it, as a person does', async () => {
    const { doc, api } = loadEngine(page(html + '<label for="after">Role Description</label><textarea id="after"></textarea>'));
    wire(doc, 'keys');
    const seen: string[] = [];
    const year = doc.getElementById('sd-y') as HTMLElement;
    year.addEventListener('keydown', (e) => { if ((e as KeyboardEvent).key === 'Enter') seen.push('enter'); });
    year.addEventListener('focusout', () => seen.push('leave'));
    await api.fillResumeSectionSlowly(doc, 'work', job);
    expect(seen.slice(0, 2)).toEqual(['enter', 'leave']);
  });

  it('moves focus on to the next control so the page commits the date', async () => {
    const { doc, api } = loadEngine(page(html + '<label for="after">Role Description</label><textarea id="after"></textarea>'));
    wire(doc, 'keys');
    const group = doc.getElementById('sd') as HTMLElement;
    let committed = false;
    group.addEventListener('focusout', (e) => {
      const to = (e as FocusEvent).relatedTarget as Node | null;
      if (to !== null && !group.contains(to)) committed = true;
    });
    await api.fillResumeSectionSlowly(doc, 'work', job);
    expect(committed).toBe(true);
  });
});

describe('Add Another and Add Education', () => {
  const addWork = '<button type="button" id="addw">Add Another</button>';

  it('presses the page\'s Add Another until every job is in', async () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1) + addWork));
    const btn = doc.getElementById('addw') as HTMLElement;
    let clicks = 0;
    btn.addEventListener('click', () => {
      clicks += 1;
      const d = doc.createElement('div');
      d.innerHTML = WORK_BLOCK(clicks + 1);
      btn.parentNode!.insertBefore(d, btn);
    });
    const res = await api.fillResumeSectionSlowly(doc, 'work', JOBS);
    expect(clicks).toBe(1);
    expect(val(doc, 't2')).toBe('Analyst');
    // The added entry's dates go in too, not just its text.
    expect(val(doc, 'f2')).toBe('09/2024');
    expect(val(doc, 'e2')).toBe('12/2024');
    expect(res.remaining).toBe(0);
  }, 20000);

  it('never presses a submit button, and says what is left', async () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1) + '<button type="submit" id="addw">Add Another</button>'));
    const btn = doc.getElementById('addw') as HTMLElement;
    let clicks = 0;
    btn.addEventListener('click', () => { clicks += 1; });
    const res = await api.fillResumeSectionSlowly(doc, 'work', JOBS);
    expect(clicks).toBe(0);
    expect(res.remaining).toBe(1);
  });

  it('never presses Save or Next, even when they sit after the section', async () => {
    const { doc, api } = loadEngine(page(WORK_BLOCK(1) + '<button type="button" id="next">Save and Continue</button>'));
    const next = doc.getElementById('next') as HTMLElement;
    let clicks = 0;
    next.addEventListener('click', () => { clicks += 1; });
    await api.fillResumeSectionSlowly(doc, 'work', JOBS);
    expect(clicks).toBe(0);
  });

  it('presses Add Education for the education entries', async () => {
    const eduBlock = (n: number) => `
      <div class="edu">
        <label for="s${n}">School or University*</label><input id="s${n}" type="text">
        <label for="dg${n}">Degree*</label><input id="dg${n}" type="text">
        <label for="fs${n}">Field of Study</label><input id="fs${n}" type="text">
        <label for="ef${n}">From</label><input id="ef${n}" type="text" placeholder="MM/YYYY">
        <label for="et${n}">To (Actual or Expected)</label><input id="et${n}" type="text" placeholder="MM/YYYY">
      </div>`;
    const schools = [
      { school: 'NAIT', degree: 'Diploma', field: 'IT', start: '2020-09', end: '2022-06', location: 'Edmonton' },
      { school: 'U of A', degree: 'Degree', field: 'CS', start: '2016-09', end: '2020-06', location: 'Edmonton' },
    ];
    const { doc, api } = loadEngine(page(eduBlock(1) + '<button type="button" id="adde">Add Education</button>'));
    const btn = doc.getElementById('adde') as HTMLElement;
    let clicks = 0;
    btn.addEventListener('click', () => {
      clicks += 1;
      const d = doc.createElement('div');
      d.innerHTML = eduBlock(clicks + 1);
      btn.parentNode!.insertBefore(d, btn);
    });
    const res = await api.fillResumeSectionSlowly(doc, 'education', schools);
    expect(clicks).toBe(1);
    expect((doc.getElementById('s2') as HTMLInputElement).value).toBe('U of A');
    expect(res.remaining).toBe(0);
  }, 20000);
});

describe('Workday add buttons', () => {
  // Workday draws its add buttons with no type attribute and outside any form, as on the live page.
  it('presses a typeless Add Another that sits outside any form', async () => {
    const html = `<!doctype html><html><body><main>${WORK_BLOCK(1)}<button data-automation-id="add-button" id="addw">Add Another</button></main></body></html>`;
    const { doc, api } = loadEngine(html);
    const btn = doc.getElementById('addw') as HTMLElement;
    let clicks = 0;
    btn.addEventListener('click', () => {
      clicks += 1;
      const d = doc.createElement('div');
      d.innerHTML = WORK_BLOCK(2);
      btn.parentNode!.insertBefore(d, btn);
    });
    const jobs = [JOBS[1], { ...JOBS[1], title: 'Tester', company: 'Acme' }];
    const res = await api.fillResumeSectionSlowly(doc, 'work', jobs);
    expect(clicks).toBe(1);
    expect(val(doc, 't2')).toBe('Tester');
    expect(res.remaining).toBe(0);
  }, 20000);

  it('never presses a typeless button inside a form', async () => {
    const html = `<!doctype html><html><body><form>${WORK_BLOCK(1)}<button id="addw">Add Another</button></form></body></html>`;
    const { doc, api } = loadEngine(html);
    let clicks = 0;
    (doc.getElementById('addw') as HTMLElement).addEventListener('click', () => { clicks += 1; });
    const res = await api.fillResumeSectionSlowly(doc, 'work', JOBS);
    expect(clicks).toBe(0);
    expect(res.remaining).toBe(1);
  });
});

describe('Education add control', () => {
  // Workday's empty Education section: a heading, then a plain "Add" button, then the next section's heading and its own "Add".
  const eduBlock = (n: number) => `
    <div class="edu">
      <label for="s${n}">School or University*</label><input id="s${n}" type="text">
      <label for="dg${n}">Degree*</label><input id="dg${n}" type="text">
      <label for="fs${n}">Field of Study</label><input id="fs${n}" type="text">
      <label for="ef${n}">From</label><input id="ef${n}" type="text" placeholder="MM/YYYY">
      <label for="et${n}">To (Actual or Expected)</label><input id="et${n}" type="text" placeholder="MM/YYYY">
    </div>`;
  const schools = [{ school: 'NAIT', degree: 'Diploma', field: 'IT', start: '2020-09', end: '2022-06', location: 'Edmonton' }];
  const shell = (body: string) => `<!doctype html><html><body><main>
    <h3>Education</h3>${body}
    <h3>Languages</h3><button type="button" id="addl">Add</button></main></body></html>`;

  it('presses the plain Add under an empty Education heading, then fills the new school', async () => {
    const { doc, api } = loadEngine(shell('<button type="button" id="adde">Add</button>'));
    const btn = doc.getElementById('adde') as HTMLElement;
    let clicks = 0;
    btn.addEventListener('click', () => {
      clicks += 1;
      const d = doc.createElement('div');
      d.innerHTML = eduBlock(1);
      btn.parentNode!.insertBefore(d, btn);
    });
    let languagesClicks = 0;
    (doc.getElementById('addl') as HTMLElement).addEventListener('click', () => { languagesClicks += 1; });
    const res = await api.fillResumeSectionSlowly(doc, 'education', schools);
    expect(clicks).toBe(1);
    expect(languagesClicks).toBe(0);
    expect(val(doc, 's1')).toBe('NAIT');
    expect(res.remaining).toBe(0);
  }, 20000);
});

describe('Workday degree dropdown', () => {
  it('opens the degree dropdown and picks the matching option', async () => {
    const html = `<!doctype html><html><body><main>
      <h3>Education</h3>
      <div data-automation-id="formField-schoolName"><label for="s1">School or University*</label><input id="s1" type="text"></div>
      <div data-automation-id="formField-degree"><button type="button" aria-haspopup="listbox" id="dgb">Select One</button></div>
      <label for="fs1">Field of Study</label><input id="fs1" type="text">
      <button type="button" id="adde">Add Education</button>
    </main></body></html>`;
    const { doc, api } = loadEngine(html);
    const btn = doc.getElementById('dgb') as HTMLElement;
    btn.addEventListener('click', () => {
      const list = doc.createElement('ul');
      list.setAttribute('role', 'listbox');
      ['Diploma of College Studies', 'Bachelor of Science'].forEach((name) => {
        const li = doc.createElement('li');
        li.setAttribute('role', 'option');
        li.textContent = name;
        li.addEventListener('click', () => { btn.textContent = name; list.remove(); });
        list.appendChild(li);
      });
      doc.body.appendChild(list);
    });
    const schools = [{ school: 'NAIT', degree: 'BSc', field: 'Computer and Information Science', start: '2020-09', end: '2022-06', location: 'Edmonton' }];
    const res = await api.fillResumeSectionSlowly(doc, 'education', schools);
    expect(btn.textContent).toBe('Bachelor of Science');
    expect(res.details.some((d: any) => d.role === 'degree' && d.outcome === 'filled')).toBe(true);
    expect(res.details.some((d: any) => d.role === 'degree' && d.outcome === 'flagged')).toBe(false);
  }, 20000);
});

describe('Workday degree dropdown with its own wording', () => {
  const lists: Array<[string, string, string[], string]> = [
    ['TD wording', 'Bachelor of Science', ['Select One', 'Other', 'GED', 'High School Diploma', 'Associates', 'Bachelors - Honours', 'Bachelors', 'Masters', 'MBA', 'Doctorate'], 'Bachelors'],
    ['apostrophe wording', 'B.Sc.', ["Select One", "Associate's Degree", "Bachelor's Degree", "Master's Degree"], "Bachelor's Degree"],
    ['undergraduate wording', 'Bachelor of Science', ['Select One', 'Diploma', 'Undergraduate (B.Sc., B.A.)', 'Graduate (M.Sc.)', 'PhD'], 'Undergraduate (B.Sc., B.A.)'],
    ['master wording', 'Master of Science', ['Select One', 'Bachelor of Arts', 'Postgraduate Degree', 'Doctoral Degree'], 'Postgraduate Degree'],
  ];
  it.each(lists)('%s', async (_name, degree, names, expected) => {
    const html = `<!doctype html><html><body><main>
      <h3>Education</h3>
      <div data-automation-id="formField-schoolName"><label for="s1">School or University*</label><input id="s1" type="text"></div>
      <div data-automation-id="formField-degree"><button type="button" aria-haspopup="listbox" id="dgb">Select One</button></div>
      <label for="fs1">Field of Study</label><input id="fs1" type="text">
      <button type="button" id="adde">Add Education</button>
    </main></body></html>`;
    const { doc, api } = loadEngine(html);
    const btn = doc.getElementById('dgb') as HTMLElement;
    btn.addEventListener('click', () => {
      const list = doc.createElement('ul');
      list.setAttribute('role', 'listbox');
      names.forEach((name) => {
        const li = doc.createElement('li');
        li.setAttribute('role', 'option');
        li.textContent = name;
        li.addEventListener('click', () => { btn.textContent = name; list.remove(); });
        list.appendChild(li);
      });
      doc.body.appendChild(list);
    });
    const schools = [{ school: 'NAIT', degree, field: 'CS', start: '2020-09', end: '2022-06', location: 'Edmonton' }];
    const res = await api.fillResumeSectionSlowly(doc, 'education', schools);
    expect(btn.textContent).toBe(expected);
    expect(res.details.some((d: any) => d.role === 'degree' && d.outcome === 'filled')).toBe(true);
  }, 20000);
});

describe('Workday degree dropdown text similarity', () => {
  const pick = async (degree: string, names: string[]) => {
    const html = `<!doctype html><html><body><main>
      <h3>Education</h3>
      <div data-automation-id="formField-schoolName"><label for="s1">School or University*</label><input id="s1" type="text"></div>
      <div data-automation-id="formField-degree"><button type="button" aria-haspopup="listbox" id="dgb">Select One</button></div>
      <label for="fs1">Field of Study</label><input id="fs1" type="text">
      <button type="button" id="adde">Add Education</button>
    </main></body></html>`;
    const { doc, api } = loadEngine(html);
    const btn = doc.getElementById('dgb') as HTMLElement;
    btn.addEventListener('click', () => {
      const list = doc.createElement('ul');
      list.setAttribute('role', 'listbox');
      names.forEach((name) => {
        const li = doc.createElement('li');
        li.setAttribute('role', 'option');
        li.textContent = name;
        li.addEventListener('click', () => { btn.textContent = name; list.remove(); });
        list.appendChild(li);
      });
      doc.body.appendChild(list);
    });
    const res = await api.fillResumeSectionSlowly(doc, 'education', [{ school: 'NAIT', degree, field: 'CS', start: '2020-09', end: '2022-06', location: 'Edmonton' }]);
    return { text: btn.textContent, details: res.details as Array<{ role: string; outcome: string }> };
  };

  it('picks a clearly similar option when no degree level applies', async () => {
    const r = await pick('Computer Engineering', ['Select One', 'Computing Engineering Tech']);
    expect(r.text).toBe('Computing Engineering Tech');
  }, 20000);

  it('leaves the dropdown for the user when the only option is a weak match', async () => {
    const r = await pick('Computer Engineering', ['Select One', 'Computer Science']);
    expect(r.text).toBe('Select One');
    expect(r.details.some((d) => d.role === 'degree' && d.outcome === 'flagged')).toBe(true);
  }, 20000);
});

describe('Workday search multi-select (Field of Study)', () => {
  it('types the field, presses Enter, and checks the page selected it', async () => {
    const html = `<!doctype html><html><body><main>
      <h3>Education</h3>
      <div data-automation-id="formField-schoolName"><label for="s1">School or University*</label><input id="s1" type="text"></div>
      <div data-automation-id="formField-fieldOfStudy"><label for="fos">Field of Study*</label><input id="fos" type="text" placeholder="Search" data-uxi-widget-type="selectinput"><span id="fosl">0 items selected</span></div>
      <button type="button" id="adde">Add Education</button>
    </main></body></html>`;
    const { doc, api } = loadEngine(html);
    const fos = doc.getElementById('fos') as HTMLInputElement;
    const label = doc.getElementById('fosl') as HTMLElement;
    const options = ['Computer and Information Science', 'Computer Engineering'];
    fos.addEventListener('keydown', (e) => {
      if (e.key !== 'Enter') return;
      const match = options.find((o) => o.toLowerCase().indexOf(fos.value.toLowerCase()) === 0);
      if (!match) return;
      label.textContent = `1 item selected, ${match}`;
      fos.value = '';
    });
    const schools = [{ school: 'NAIT', degree: 'BSc', field: 'Computer and Information Science', start: '2020-09', end: '2022-06', location: 'Edmonton' }];
    const res = await api.fillResumeSectionSlowly(doc, 'education', schools);
    expect(label.textContent).toContain('Computer and Information Science');
    expect(fos.value).toBe('');
    expect(res.details.some((d: any) => d.role === 'field' && d.outcome === 'filled')).toBe(true);
  }, 20000);

  it('presses the checkbox of the matching school, not the first row the search draws', async () => {
    const html = `<!doctype html><html><body><main>
      <h3>Education</h3>
      <div data-automation-id="formField-schoolName"><label for="s1">School or University*</label><input id="s1" type="text" data-uxi-widget-type="selectinput"><div id="pop"></div><span id="sl">0 items selected</span></div>
    </main></body></html>`;
    const { doc, api } = loadEngine(html);
    const school = doc.getElementById('s1') as HTMLInputElement;
    const pop = doc.getElementById('pop') as HTMLElement;
    const sl = doc.getElementById('sl') as HTMLElement;
    const drawn = ['Albert Ludwigs University of Freiburg', 'University of Alberta', 'University of Alberta School of Business'];
    school.addEventListener('keydown', (e: any) => {
      if (e.key !== 'Enter' || !school.value) return;
      setTimeout(() => {
        pop.innerHTML = '';
        drawn.forEach((d) => {
          const opt = doc.createElement('div');
          opt.setAttribute('role', 'option');
          opt.setAttribute('data-automation-id', 'promptOption');
          opt.innerHTML = `<input type="checkbox" data-automation-id="promptLeafNode"><span>${d}</span>`;
          opt.querySelector('input')!.addEventListener('click', () => {
            sl.textContent = `1 item selected, ${d}`;
            school.value = '';
            pop.innerHTML = '';
          });
          pop.appendChild(opt);
        });
      }, 200);
    });
    const schools = [{ school: 'University of Alberta', degree: 'Bachelor of Science', field: '', start: '', end: '', location: 'Edmonton' }];
    await api.fillResumeSectionSlowly(doc, 'education', schools);
    expect(sl.textContent).toBe('1 item selected, University of Alberta');
  }, 20000);

  it('types a search select one key at a time, then presses Enter', async () => {
    const html = `<!doctype html><html><body><main>
      <h3>Education</h3>
      <div data-automation-id="formField-schoolName"><label for="s1">School or University*</label><input id="s1" type="text"></div>
      <div data-automation-id="formField-fieldOfStudy"><label for="fos">Field of Study*</label><input id="fos" type="text" placeholder="Search" data-uxi-widget-type="selectinput"><span id="fosl">0 items selected</span></div>
    </main></body></html>`;
    const { doc, api } = loadEngine(html);
    const fos = doc.getElementById('fos') as HTMLInputElement;
    const keys: string[] = [];
    fos.addEventListener('keydown', (e) => keys.push(e.key));
    const seenText: string[] = [];
    fos.addEventListener('input', () => seenText.push(fos.value));
    const schools = [{ school: 'NAIT', degree: 'BSc', field: 'Computer Science', start: '2020-09', end: '2022-06', location: 'Edmonton' }];
    await api.fillResumeSectionSlowly(doc, 'education', schools);
    expect(keys.slice(0, 'Computer Science'.length)).toEqual(['C', 'o', 'm', 'p', 'u', 't', 'e', 'r', ' ', 'S', 'c', 'i', 'e', 'n', 'c', 'e']);
    expect(keys).toContain('Enter');
    expect(seenText).toContain('Computer');
  }, 20000);

  it('picks a school the page draws only after a server search, by pressing the drawn match', async () => {
    const html = `<!doctype html><html><body><main>
      <h3>Education</h3>
      <div data-automation-id="formField-schoolName"><label for="s1">School or University*</label><input id="s1" type="text" data-uxi-widget-type="selectinput"><div id="pop"></div><span id="sl">0 items selected</span></div>
      <button type="button" id="adde">Add Education</button>
    </main></body></html>`;
    const { doc, api } = loadEngine(html);
    const school = doc.getElementById('s1') as HTMLInputElement;
    const pop = doc.getElementById('pop') as HTMLElement;
    const sl = doc.getElementById('sl') as HTMLElement;
    school.addEventListener('keydown', (e: any) => {
      if (e.key !== 'Enter' || !school.value) return;
      setTimeout(() => {
        pop.innerHTML = '';
        const opt = doc.createElement('div');
        opt.setAttribute('role', 'option');
        opt.setAttribute('data-automation-id', 'promptOption');
        opt.innerHTML = '<input type="checkbox" data-automation-id="promptLeafNode"><span>University of Alberta</span>';
        opt.querySelector('input')!.addEventListener('click', () => {
          sl.textContent = '1 item selected, University of Alberta';
          school.value = '';
          pop.innerHTML = '';
        });
        pop.appendChild(opt);
      }, 900);
    });
    const schools = [{ school: 'University of Alberta', degree: 'Bachelor of Science', field: '', start: '', end: '', location: 'Edmonton' }];
    const res = await api.fillResumeSectionSlowly(doc, 'education', schools);
    expect(sl.textContent).toContain('University of Alberta');
    expect(res.details.some((d: any) => d.role === 'school' && d.outcome === 'filled')).toBe(true);
  }, 20000);
});

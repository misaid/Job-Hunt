/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { PLACES, PROFILE, byLabel, fillPage, openFixture, reactSelect } from './fixture-helpers.js';

const value = (doc: Document, id: string): string => (doc.getElementById(id) as HTMLInputElement).value;
const picked = (doc: Document, id: string): string => doc.querySelector(`[data-select="${id}"] .select__single-value`)?.textContent ?? '';
const ticked = (doc: Document): number => doc.querySelectorAll('input:checked').length;

describe('Greenhouse', () => {
  const open = () => openFixture('greenhouse', 'https://job-boards.greenhouse.io/acme/jobs/1', (doc) => {
    reactSelect(doc, { id: 'country', label: 'Country*', required: true, options: ['United States +1', 'Canada +1', 'United Kingdom +44'] });
    reactSelect(doc, { id: 'candidate-location', label: 'Location (City)*', required: true, search: (q) => (/edmonton/i.test(q) ? PLACES : []) });
    reactSelect(doc, { id: 'school--0', label: 'School', options: [] });
    reactSelect(doc, { id: 'degree--0', label: 'Degree', options: [] });
    reactSelect(doc, { id: 'discipline--0', label: 'Discipline', options: [] });
    reactSelect(doc, { id: 'q_auth', label: 'Are you legally authorized to work in Canada?*', required: true, options: ['Yes', 'No'] });
    reactSelect(doc, { id: 'q_us', label: 'Will you require visa sponsorship?*', required: true, options: ['Yes', 'No'] });
    reactSelect(doc, { id: 'q_gender', label: 'Gender*', required: true, options: ['Female', 'Male', 'Decline'] });
  });

  it('reads each question once, without the inputs the select library and the phone box keep for themselves', () => {
    const p = open();
    const fields = p.api.extractFields(p.doc);
    expect(fields.filter((f: any) => f.label === '' || /search/i.test(f.label))).toEqual([]);
    expect(fields.filter((f: any) => /^country/i.test(f.label))).toHaveLength(1);
    expect(byLabel(fields, /^Resume\/CV/).kind).toBe('resume_file');
    expect(byLabel(fields, /^Cover Letter/).kind).toBe('cover_letter_file');
    expect(byLabel(fields, /How did you hear/)).toMatchObject({ type: 'checkbox', kind: 'how_heard', required: true, options: ['Careers Website', 'LinkedIn', 'Other'] });
  });

  it('fills the contact boxes, the country and the right Edmonton, and counts them as done', async () => {
    const p = open();
    const fields = await fillPage(p);
    expect(value(p.doc, 'first_name')).toBe('Adaline');
    expect(value(p.doc, 'phone').replace(/\D/g, '')).toBe('5875550142');
    expect(value(p.doc, 'q_li')).toBe(PROFILE.linkedinUrl);
    expect(picked(p.doc, 'country')).toBe('Canada +1');
    expect(picked(p.doc, 'candidate-location')).toBe('Edmonton, Alberta, Canada');
    for (const re of [/^Phone/, /^Country/, /^Location/]) expect(byLabel(fields, re).filled).toBe(true);
  });

  it('answers work authorization and sponsorship from the profile, and leaves self-identification, written answers and consent alone', async () => {
    const p = open();
    const fields = await fillPage(p);
    expect([picked(p.doc, 'q_auth'), picked(p.doc, 'q_us'), picked(p.doc, 'q_gender')]).toEqual(['Yes', 'No', '']);
    expect(ticked(p.doc)).toBe(0);
    expect(value(p.doc, 'q_why')).toBe('');
    const todo = p.autopilot.needsYou(fields);
    expect(todo.text).toBe('1 required field needs you: How did you hear about Acme?. Left for you to answer: 1 self-identification question, 1 written answer, 1 consent box.');
    expect(p.sent).toEqual([]);
  });

  it('picks no place at all when the list has only other towns of that name', async () => {
    const p = openFixture('greenhouse', 'https://job-boards.greenhouse.io/acme/jobs/1', (doc) => {
      reactSelect(doc, { id: 'candidate-location', label: 'Location (City)*', required: true, search: () => ['Edmonton, Kentucky, United States'] });
    });
    const el = p.doc.getElementById('candidate-location') as HTMLInputElement;
    p.api.extractFields(p.doc);
    const res = await p.api.fillPicklists(p.doc, PROFILE);
    expect(res.filled).toBe(0);
    expect(picked(p.doc, 'candidate-location')).toBe('');
    expect(el.value).toBe('');
  }, 20_000);
});

describe('Lever', () => {
  /** Lever's own search: a keydown starts it, a mousedown on a result fills the hidden box, and leaving without one clears the text. */
  const open = () => openFixture('lever', 'https://jobs.lever.co/acme/1/apply', (doc) => {
    const input = doc.getElementById('location-input') as HTMLInputElement;
    const held = doc.getElementById('selected-location') as HTMLInputElement;
    const results = doc.querySelector('.dropdown-results')!;
    input.addEventListener('keydown', () => setTimeout(() => {
      results.replaceChildren(...['Edmonton, KY, USA', 'Edmonton, AB, CAN'].map((t) => {
        const row = doc.createElement('div');
        row.className = 'dropdown-location';
        row.textContent = t;
        row.addEventListener('mousedown', () => { input.value = t; held.value = JSON.stringify({ name: t }); results.replaceChildren(); });
        return row;
      }));
    }, 20));
    input.addEventListener('blur', () => { if (held.value === '') input.value = ''; });
  });

  it('fills the contact boxes, the links and the place, and offers the resume box', async () => {
    const p = open();
    const fields = await fillPage(p);
    const named = (n: string) => (p.doc.querySelector(`[name="${n}"]`) as HTMLInputElement).value;
    expect([named('name'), named('email'), named('urls[LinkedIn]'), named('urls[GitHub]')]).toEqual([PROFILE.fullName, PROFILE.email, PROFILE.linkedinUrl, PROFILE.githubUrl]);
    expect(named('phone').replace(/\D/g, '')).toBe('5875550142');
    expect(named('location')).toBe('Edmonton, AB, CAN');
    expect(named('selectedLocation')).toContain('AB');
    expect(byLabel(fields, /Resume/).kind).toBe('resume_file');
  });

  it('reads a list of checkboxes as one question, answers work authorization and leaves consent to the person', async () => {
    const p = open();
    const fields = await fillPage(p);
    expect(byLabel(fields, /Language Skill/)).toMatchObject({ type: 'checkbox', required: true, options: ['English (ENG)', 'French (FRA)'] });
    // Only the work authorization "Yes" is pressed; no language or consent box is.
    expect(p.doc.querySelectorAll('input:checked')).toHaveLength(1);
    expect((p.doc.querySelector('input[name="cards[b][field0]"][value="Yes"]') as HTMLInputElement).checked).toBe(true);
    const todo = p.autopilot.needsYou(fields);
    expect(todo.missing).toHaveLength(1);
    expect(todo.yours).toEqual({ workAuth: 0, eeo: 0, written: 0, consent: 1 });
    expect(p.sent).toEqual([]);
  });
});

describe('Ashby', () => {
  const open = () => openFixture('ashby', 'https://jobs.ashbyhq.com/acme/1/application', (doc) => {
    const input = doc.getElementById('loc') as HTMLInputElement;
    input.addEventListener('input', () => {
      doc.getElementById('places')?.remove();
      const list = doc.createElement('div');
      list.id = 'places';
      list.setAttribute('role', 'listbox');
      for (const t of PLACES) {
        const row = doc.createElement('div');
        row.setAttribute('role', 'option');
        row.textContent = t;
        row.addEventListener('click', () => { input.value = t; input.setAttribute('aria-expanded', 'false'); list.remove(); });
        list.append(row);
      }
      doc.body.append(list);
      input.setAttribute('aria-expanded', 'true');
    });
  });

  it('knows what is required from the label class, and fills the place from a list drawn elsewhere on the page', async () => {
    const p = open();
    const before = p.api.extractFields(p.doc);
    for (const re of [/^Legal Name/, /^Location/, /work from our office/, /sponsor/]) expect(byLabel(before, re).required).toBe(true);
    expect(byLabel(before, /How did you hear/).required).toBe(false);
    const fields = await fillPage(p);
    expect([value(p.doc, '_systemfield_name'), value(p.doc, '_systemfield_email'), value(p.doc, 'li'), value(p.doc, 'loc')])
      .toEqual([PROFILE.fullName, PROFILE.email, PROFILE.linkedinUrl, 'Edmonton, Alberta, Canada']);
    expect(byLabel(fields, /^Location/).filled).toBe(true);
  });

  it('counts the Yes / No buttons as questions and never presses them', async () => {
    const p = open();
    const fields = await fillPage(p);
    expect(byLabel(fields, /work from our office/)).toMatchObject({ type: 'yesno', filled: false });
    expect(byLabel(fields, /sponsor/).kind).toBe('sponsorship');
    expect(p.doc.querySelectorAll('[aria-pressed="true"]')).toHaveLength(0);
    expect(ticked(p.doc)).toBe(0);
    const todo = p.autopilot.needsYou(fields);
    expect(todo.missing.map((f: any) => f.label)).toEqual(['Are you able to work from our office each week?']);
    expect(todo.yours.workAuth).toBe(1);
    expect(p.sent).toEqual([]);
  });
});

describe('Workable', () => {
  const open = () => openFixture('workable', 'https://apply.workable.com/acme/j/1/apply/');

  it('tells the resume box from the photo box, both labelled "Choose file"', () => {
    const p = open();
    const files = p.api.extractFields(p.doc).filter((f: any) => f.type === 'file');
    expect(files.filter((f: any) => f.kind === 'resume_file').map((f: any) => f.id)).toEqual(['f_resume']);
    expect(p.api.findUpload('resume_file')?.id ?? files.find((f: any) => f.kind === 'resume_file').id).not.toBe('f_avatar');
  });

  it('fills the contact boxes and the profile link, but not an essay that mentions GitHub or "apartments"', async () => {
    const p = open();
    const fields = await fillPage(p);
    expect([value(p.doc, 'firstname'), value(p.doc, 'lastname'), value(p.doc, 'email')]).toEqual(['Adaline', 'Lovegrove', PROFILE.email]);
    expect(value(p.doc, 'CA_1')).toBe(PROFILE.githubUrl);
    expect(value(p.doc, 'QA_1')).toBe('');
    expect(byLabel(fields, /driving a van/).kind).toBe('unknown');
    expect(byLabel(fields, /eligible to work/).kind).toBe('work_auth');
    expect(byLabel(fields, /When can you start/).type).toBe('combobox');
    // The "eligible to work" YES is the only box pressed; the van question is left alone.
    expect(ticked(p.doc)).toBe(1);
    expect((p.doc.querySelector('input[name="QA_2"][value="true"]') as HTMLInputElement).checked).toBe(true);
    expect((p.doc.querySelector('input[name="QA_3"][value="true"]') as HTMLInputElement).checked).toBe(false);
    expect(p.sent).toEqual([]);
  }, 20_000);
});

describe('SmartRecruiters', () => {
  const open = () => openFixture('smartrecruiters', 'https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/1', (doc) => {
    doc.querySelectorAll('[data-spl]').forEach((host) => {
      const root = host.attachShadow({ mode: 'open' });
      const label = doc.createElement('label');
      const input = doc.createElement('input');
      label.textContent = host.getAttribute('data-spl');
      input.id = host.getAttribute('data-id')!;
      label.htmlFor = input.id;
      input.type = host.getAttribute('data-type') ?? 'text';
      if (host.hasAttribute('data-required')) input.required = true;
      root.append(label, input);
      if (!host.hasAttribute('data-combobox')) return;
      input.setAttribute('role', 'combobox');
      input.setAttribute('aria-controls', 'opts');
      const list = doc.createElement('div');
      list.id = 'opts';
      root.append(list);
      input.addEventListener('input', () => list.replaceChildren(...PLACES.map((t) => {
        const row = doc.createElement('div');
        row.setAttribute('role', 'option');
        row.textContent = t;
        row.addEventListener('click', () => { input.value = t; list.replaceChildren(); });
        return row;
      })));
    });
  });

  it('fills boxes inside shadow roots, both email boxes and the city list, and leaves the privacy box', async () => {
    const p = open();
    const fields = await fillPage(p);
    const box = (id: string) => p.doc.querySelector(`[data-id="${id}"]`)!.shadowRoot!.querySelector('input')!;
    expect(['first-name-input', 'last-name-input', 'email-input', 'confirm-email-input', 'location-input', 'linkedin-input'].map((id) => box(id).value))
      .toEqual(['Adaline', 'Lovegrove', PROFILE.email, PROFILE.email, 'Edmonton, Alberta, Canada', PROFILE.linkedinUrl]);
    expect(box('consent').checked).toBe(false);
    expect(p.autopilot.needsYou(fields).text).toBe('Left for you to answer: 1 consent box.');
    expect(p.autopilot.findAdvance(p.doc).label).toBe('Next');
  });
});

describe('SmartRecruiters, as the live page draws its lists', () => {
  /** Options are web components: the role="option" box sits in its own shadow root and the words are slotted in from the light DOM. */
  function liveList(doc: Document, id: string, label: string, names: string[]): void {
    const host = doc.createElement('spl-autocomplete');
    const root = host.attachShadow({ mode: 'open' });
    const input = doc.createElement('input');
    input.id = id;
    input.setAttribute('role', 'combobox');
    input.setAttribute('aria-autocomplete', 'list');
    input.setAttribute('aria-label', label);
    const box = doc.createElement('div');
    root.append(input, box);
    const draw = () => box.replaceChildren(...names.map((name) => {
      const opt = doc.createElement('spl-select-option');
      opt.textContent = name;
      const inner = opt.attachShadow({ mode: 'open' });
      const row = doc.createElement('div');
      row.setAttribute('role', 'option');
      row.append(doc.createElement('slot'));
      inner.append(row);
      opt.addEventListener('click', () => { input.value = name; box.replaceChildren(); });
      return opt;
    }));
    input.addEventListener('input', draw);
    input.addEventListener('focus', () => { if (id === 'phone-country') draw(); });
    doc.body.append(host);
  }

  it('reads slotted option text, clicks through the shadow boundary and picks the city and the phone country', async () => {
    const p = openFixture('smartrecruiters', 'https://jobs.smartrecruiters.com/oneclick-ui/company/Acme/publication/1', (doc) => {
      doc.body.replaceChildren();
      liveList(doc, 'city', 'City', ['Edmonton, Alberta, Canada', 'Edmonton, England, United Kingdom', 'Edmonton, KY, US']);
      liveList(doc, 'phone-country', 'Search by country/region or code', ['Canada', 'Poland', 'United States']);
    });
    await fillPage(p);
    const text = (id: string) => (p.doc.querySelector('spl-autocomplete')!.shadowRoot!.getElementById(id) ?? [...p.doc.querySelectorAll('spl-autocomplete')].map((h) => h.shadowRoot!.getElementById(id)).find(Boolean)) as HTMLInputElement;
    expect(text('city').value).toBe('Edmonton, Alberta, Canada');
    expect(text('phone-country').value).toBe('Canada');
  }, 20_000);
});

describe('Workday', () => {
  it('fills names, address and phone on My Information, and leaves the second address line, the extension and the lists', async () => {
    const p = openFixture('workday-my-information', 'https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/1/apply/applyManually');
    await fillPage(p);
    expect(['fn', 'ln', 'a1', 'cy', 'pc'].map((id) => value(p.doc, id))).toEqual(['Adaline', 'Lovegrove', PROFILE.address, 'Edmonton', PROFILE.postal]);
    expect(value(p.doc, 'pn').replace(/\D/g, '')).toBe('5875550142');
    expect(['a2', 'ex', 'src'].map((id) => value(p.doc, id))).toEqual(['', '', '']);
    expect(ticked(p.doc)).toBe(0);
  });
});

describe('iCIMS', () => {
  it('fills the profile page, with its country and province lists, and leaves the phone type', async () => {
    const p = openFixture('icims', 'https://careers-acme.icims.com/jobs/1/candidate');
    const fields = await fillPage(p);
    expect(value(p.doc, 'PersonProfileFields.FirstName')).toBe('Adaline');
    expect(value(p.doc, 'PersonProfileFields.Email')).toBe(PROFILE.email);
    expect([value(p.doc, 'ccode'), value(p.doc, 'st'), value(p.doc, 'ptype')]).toEqual(['CA', 'CA-AB', '']);
    expect(byLabel(fields, /^Resume/).kind).toBe('resume_file');
    expect(p.autopilot.findAdvance(p.doc)).toBeNull();
    expect(p.sent).toEqual([]);
  });
});

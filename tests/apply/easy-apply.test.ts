/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { PLACES, PROFILE, byLabel, fillPage, openFixture } from './fixture-helpers.js';

const JOB = 'https://www.linkedin.com/jobs/view/4242424242/';
const INDEED = 'https://smartapply.indeed.com/beta/indeedapply/form/';

/** Draws places under an input as LinkedIn does: a listbox beside it, taken on click. */
function typeahead(doc: Document, input: HTMLInputElement): void {
  const list = doc.createElement('div');
  list.id = 'places';
  list.setAttribute('role', 'listbox');
  input.setAttribute('aria-controls', 'places');
  input.after(list);
  input.addEventListener('input', () => list.replaceChildren(...PLACES.map((t) => {
    const row = doc.createElement('div');
    row.setAttribute('role', 'option');
    row.textContent = t;
    row.addEventListener('click', () => { input.value = t; list.replaceChildren(); });
    return row;
  })));
}

/** Moves the older dialog into the open shadow root it lives in on the site. */
function classic(doc: Document): void {
  const outlet = doc.createElement('div');
  outlet.id = 'interop-outlet';
  const root = outlet.attachShadow({ mode: 'open' });
  root.append(doc.querySelector('[role="dialog"]')!);
  doc.body.append(outlet);
  typeahead(doc, root.getElementById('e-city') as HTMLInputElement);
}
const inOutlet = (doc: Document, id: string): any => doc.getElementById('interop-outlet')!.shadowRoot!.getElementById(id);

describe('LinkedIn Easy Apply, older dialog', () => {
  const open = () => openFixture('linkedin-classic', JOB, classic);

  it('fills what the profile answers, with labels read once', async () => {
    const p = open();
    expect(p.adapters.detect(p.win.location, p.doc)).toMatchObject({ ats: 'linkedin', stage: 'form' });
    expect(p.adapters.companyOf(p.doc)).toBe('Acme Robotics');
    const fields = await fillPage(p);
    expect(byLabel(fields, /^Email address/).label).toBe('Email address');
    expect(inOutlet(p.doc, 'e-email').value).toBe(PROFILE.email);
    expect(inOutlet(p.doc, 'e-code').value).toBe('urn:li:country:ca');
    expect(inOutlet(p.doc, 'e-phone').value.replace(/\D/g, '')).toBe('5875550142');
    expect(inOutlet(p.doc, 'e-city').value).toBe('Edmonton, Alberta, Canada');
    expect(inOutlet(p.doc, 'easyApplyFormElement-2-numeric').value).toBe('65000');
  });

  it('does not claim the total years for a question about one skill', async () => {
    const p = open();
    const fields = await fillPage(p);
    expect(inOutlet(p.doc, 'easyApplyFormElement-1-numeric').value).toBe('');
    expect(p.autopilot.needsYou(fields).missing.map((f: any) => f.label)).toContain('How many years of work experience do you have with TypeScript?');
  });

  it('answers sponsorship from the profile, also when it is a dropdown, and leaves terms to the person', async () => {
    const p = openFixture('linkedin-classic', JOB, (doc) => {
      const set = doc.querySelector('fieldset')!;
      const box = doc.createElement('div');
      const label = doc.createElement('label');
      const select = doc.createElement('select');
      label.htmlFor = select.id = 'e-visa';
      label.textContent = 'Will you now or in the future require sponsorship?';
      select.required = true;
      for (const t of ['Select an option', 'Yes', 'No']) select.add(new (doc.defaultView as any).Option(t, t));
      box.append(label, select);
      set.replaceWith(box);
      classic(doc);
    });
    const fields = await fillPage(p);
    expect(inOutlet(p.doc, 'e-visa').value).toBe('No');
    expect(inOutlet(p.doc, 'e-terms').checked).toBe(false);
    expect(p.autopilot.needsYou(fields).yours).toEqual({ workAuth: 0, eeo: 0, written: 0, consent: 1 });
  });

  it('goes forward with Next and Review, and never on the page that submits', () => {
    const p = open();
    expect(p.autopilot.findAdvance(p.doc).el.id).toBe('next');
    const next = inOutlet(p.doc, 'next');
    next.removeAttribute('data-easy-apply-next-button');
    next.setAttribute('data-live-test-easy-apply-review-button', '');
    next.setAttribute('aria-label', 'Review your application');
    next.textContent = 'Review';
    expect(p.autopilot.findAdvance(p.doc).label).toBe('Review');
    next.removeAttribute('data-live-test-easy-apply-review-button');
    next.setAttribute('data-live-test-easy-apply-submit-button', '');
    next.setAttribute('aria-label', 'Submit application');
    for (const text of ['Submit application', 'Next', 'Continue']) {
      next.textContent = text;
      expect(p.autopilot.findAdvance(p.doc)).toBeNull();
      expect(p.autopilot.press(next)).toBe(false);
    }
    expect(p.sent).toEqual([]);
  });
});

describe('LinkedIn Easy Apply, redesigned dialog', () => {
  const setUp = (doc: Document) => typeahead(doc, doc.getElementById('«r9»') as HTMLInputElement);
  const open = () => openFixture('linkedin-redesigned', JOB, setUp);
  const value = (doc: Document, id: string) => (doc.getElementById(id) as HTMLInputElement).value;

  it('takes labels and required stars from the paragraph above a question, and never reads the page behind the dialog', async () => {
    const p = open();
    const fields = await fillPage(p);
    expect(fields.map((f: any) => f.id)).not.toContain('nav-city');
    expect(value(p.doc, 'nav-city')).toBe('');
    expect(value(p.doc, '«r8»')).toBe('Adaline');
    expect(value(p.doc, '«r9»')).toBe('Edmonton, Alberta, Canada');
    expect(byLabel(fields, /comfortable commuting/)).toMatchObject({ type: 'radio', required: true, options: ['Yes', 'No'] });
    expect(byLabel(fields, /consent/)).toMatchObject({ required: true, consent: true });
    expect(p.doc.querySelectorAll('dialog input:checked')).toHaveLength(0);
  });

  it('goes forward only while the progress bar says there is another page', () => {
    const p = open();
    expect(p.autopilot.findAdvance(p.doc).el.id).toBe('next');
    p.doc.getElementById('bar')!.setAttribute('aria-valuenow', '100');
    expect(p.autopilot.findAdvance(p.doc)).toBeNull();
  });

  it('treats a one-page form, with a single button and no progress bar, as the page that submits', () => {
    const p = open();
    p.doc.getElementById('bar')!.remove();
    p.doc.querySelector('[componentkey="u1"]')!.remove();
    expect(p.autopilot.findAdvance(p.doc)).toBeNull();
  });
});

describe('LinkedIn outside an application', () => {
  it('reads nothing and presses nothing on a job page, so the person opens Easy Apply themselves', () => {
    const p = openFixture('linkedin-redesigned', JOB, (doc) => {
      doc.querySelector('dialog')!.remove();
      const b = doc.createElement('button');
      b.textContent = 'Easy Apply';
      doc.body.append(b);
    });
    expect(p.adapters.detect(p.win.location, p.doc).stage).toBe('unknown');
    expect(p.api.extractFields(p.doc)).toEqual([]);
    expect(p.autopilot.findApply(p.doc)).toBeNull();
    expect(p.autopilot.findAdvance(p.doc)).toBeNull();
  });

  it('files the application under the job, also when it was opened from the search page', () => {
    const p = openFixture('linkedin-classic', 'https://www.linkedin.com/jobs/search/?keywords=dev&currentJobId=4242424242', classic);
    expect(p.adapters.postingUrl(p.win.location)).toBe(JOB);
  });
});

describe('Indeed', () => {
  const open = (step: string) => openFixture('indeed-questions', INDEED + step);
  const named = (doc: Document, n: string) => (doc.querySelector(`[name="${n}"]`) as HTMLInputElement).value;

  it('names the boxes that have no label and fills them', async () => {
    const p = open('questions-module/questions/1');
    expect(p.adapters.detect(p.win.location, p.doc)).toMatchObject({ ats: 'indeed', stage: 'form' });
    const fields = await fillPage(p);
    expect(['names-first-name', 'names-last-name', 'location-postal-code', 'location-locality', 'q_a1'].map((n) => named(p.doc, n)))
      .toEqual(['Adaline', 'Lovegrove', PROFILE.postal, 'Edmonton', PROFILE.linkedinUrl]);
    expect(named(p.doc, 'phone').replace(/\D/g, '')).toBe('5875550142');
    expect([named(p.doc, 'q_a2'), named(p.doc, 'q_a4')]).toEqual(['', '']);
    // Only the work authorization answer is pressed.
    expect(p.doc.querySelectorAll('input:checked')).toHaveLength(1);
    const todo = p.autopilot.needsYou(fields);
    expect(todo.missing.map((f: any) => f.label)).toEqual(['How many years of React experience do you have?']);
    expect(todo.yours.workAuth).toBe(0);
  });

  it('presses the visible Continue, never the hidden decoys', () => {
    const p = open('questions-module/questions/1');
    expect(p.autopilot.findAdvance(p.doc).el.id).toBe('next');
  });

  it('treats every question of the demographic step as self-identification', async () => {
    const p = open('demographic-questions-module');
    const fields = await fillPage(p);
    expect(fields.every((f: any) => f.kind === 'eeo' && !f.filled)).toBe(true);
  });

  it('stops at the review step whatever its button says', () => {
    const p = open('review-module');
    for (const text of ['Submit your application', 'Continue', 'Next']) {
      p.doc.getElementById('next')!.textContent = text;
      expect(p.autopilot.findAdvance(p.doc)).toBeNull();
    }
    expect(p.autopilot.press(Object.assign(p.doc.getElementById('next')!, { textContent: 'Submit your application' }))).toBe(false);
    expect(p.sent).toEqual([]);
  });

  it('reads no form on the search site itself', () => {
    const p = openFixture('indeed-questions', 'https://ca.indeed.com/jobs?q=dev');
    expect(p.api.extractFields(p.doc)).toEqual([]);
  });
});

describe('years of experience', () => {
  it('answers with the total only when the whole of it is asked for', () => {
    for (const [question, kind] of [['Years of experience', 'exact'], ['How many years of professional experience do you have?', 'exact'],
      ['How many years of React experience do you have?', 'ambiguous'], ['Years of experience managing people', 'ambiguous']]) {
      const p = openFixture('indeed-questions', INDEED + 'questions-module/questions/1', (doc) => { doc.querySelector('[data-testid="input-q_a2-label"]')!.textContent = question; });
      expect([question, p.api.extractFields(p.doc).find((f: any) => f.name === 'q_a2').confidence]).toEqual([question, kind]);
    }
  });
});

describe('questions about being able to work', () => {
  it('tells papers from schedules', () => {
    for (const [question, kind] of [['Are you eligible to work in the country where our office is?', 'work_auth'], ['Are you legally able to work 40 hours a week in Canada?', 'work_auth'],
      ['Are you able to work in Canada?', 'work_auth'], ['Are you able to work weekends?', 'unknown'], ['Are you able to work from our office?', 'unknown']]) {
      const p = openFixture('indeed-questions', INDEED + 'questions-module/questions/1', (doc) => { doc.querySelector('[data-testid="input-q_a3-label"]')!.textContent = question; });
      const f = p.api.extractFields(p.doc).find((x: any) => x.name === 'q_a3');
      expect([question, f.kind]).toEqual([question, kind]);
    }
  });
});

describe('autopilot.press', () => {
  it('looks again right before pressing, in case Next turned into Submit', () => {
    const p = openFixture('indeed-questions', INDEED + 'questions-module/questions/1');
    const next = p.autopilot.findAdvance(p.doc).el as HTMLElement;
    let presses = 0;
    next.addEventListener('click', () => { presses += 1; });
    next.textContent = 'Submit your application';
    expect(p.autopilot.press(next)).toBe(false);
    next.textContent = 'Continue';
    expect(p.autopilot.press(next)).toBe(true);
    expect(presses).toBe(1);
  });
});

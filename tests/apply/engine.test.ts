/* eslint-disable @typescript-eslint/no-explicit-any */
import fs from 'node:fs';
import path from 'node:path';
import { describe, expect, it, vi } from 'vitest';
import { loadEngine } from './engine-helpers.js';

const PROFILE = {
  id: 'default',
  firstName: 'Adaline', lastName: 'Lovegrove', fullName: 'Adaline Lovegrove',
  email: 'adaline.lovegrove@example.test', phone: '+1 555 0142',
  city: 'Edmonton', state: 'Alberta', country: 'Canada', address: '12 Quill Street', postal: 'T5J 0N3',
  linkedinUrl: 'https://www.linkedin.com/in/adaline-example', githubUrl: 'https://github.com/adaline-example',
  portfolioUrl: 'https://adaline.example.test',
  workAuthorization: 'Yes', sponsorship: 'No',
  availability: 'Two weeks', desiredComp: '95000', yoe: '6', degree: 'Bachelor of Science', workMode: 'Hybrid',
};

const GREENHOUSE = `<!doctype html><html><body>
<form id="app" action="/submit">
  <div class="field"><label for="first_name">First Name *</label><input id="first_name" name="first_name" type="text" required></div>
  <div class="field"><label for="last_name">Last Name *</label><input id="last_name" name="last_name" type="text" required></div>
  <div class="field"><label for="email">Email *</label><input id="email" name="email" type="email" required></div>
  <div class="field"><label for="phone">Phone</label><input id="phone" name="phone" type="tel"></div>
  <div class="field"><label for="linkedin">LinkedIn Profile</label><input id="linkedin" name="linkedin" type="url"></div>
  <div class="field"><label for="resume">Resume/CV</label><input id="resume" name="resume" type="file"></div>
  <div class="field"><label for="cover">Cover Letter</label><input id="cover" name="cover" type="file"></div>
  <div class="field"><label for="cover_text">Cover Letter</label><textarea id="cover_text" name="cover_text"></textarea></div>
  <div class="field"><label for="why">Why do you want to work here?</label><textarea id="why" name="why"></textarea></div>
  <div class="field"><label for="color">Favourite colour</label><input id="color" name="color" type="text"></div>
  <div class="field"><label for="loc">Location</label><input id="loc" name="loc" type="text"></div>
  <div class="field"><label for="py">Years of experience with Python</label><input id="py" name="py" type="text"></div>
  <input type="hidden" name="csrf" value="token">
  <input type="password" name="pw" aria-label="Password">
  <div style="display:none"><label for="ghost">Email</label><input id="ghost" name="ghost" type="email"></div>
  <div hidden><label for="ghost2">Phone</label><input id="ghost2" name="ghost2" type="tel"></div>
  <div class="g-recaptcha"><textarea name="g-recaptcha-response" aria-label="Email"></textarea></div>
  <button type="submit" id="submit">Submit Application</button>
</form></body></html>`;

const LEVER = `<!doctype html><html><body>
<form id="app">
  <div class="application-question"><label><span>Full name</span><input id="name" name="name" type="text"></label></div>
  <div class="application-question"><label><input type="checkbox" id="consent" name="consent"> I agree to the privacy policy</label></div>
  <div class="application-question"><label><input type="checkbox" id="mail" name="mail"> Email me about similar roles</label></div>
  <fieldset class="application-question"><legend>Are you legally authorized to work in Canada?</legend>
    <label><input type="radio" name="auth" value="yes"> Yes</label>
    <label><input type="radio" name="auth" value="no"> No</label>
  </fieldset>
  <div class="field-wrap"><label>Will you now or in the future require sponsorship?</label>
    <label for="s-yes"><input id="s-yes" type="radio" name="sponsor" value="yes">Yes</label>
    <label for="s-no"><input id="s-no" type="radio" name="sponsor" value="no">No</label>
  </div>
  <div role="group"><button type="button" id="addlink" role="button">Add link</button></div>
  <input type="submit" id="apply" value="Submit application">
</form></body></html>`;

const SELECTS = `<!doctype html><html><body><form>
  <div class="field"><label for="country">Country</label><select id="country"><option value="">Select...</option><option value="CA">Canada</option><option value="US">United States</option></select></div>
  <div class="field"><label for="degree">Highest education level</label><select id="degree"><option value="">Select...</option><option value="b">Bachelor's Degree</option><option value="m">Master's Degree</option></select></div>
  <div class="field"><label for="auth">Are you legally authorized to work in Canada?</label><select id="auth"><option value="">Choose</option><option value="y">Yes</option><option value="n">No</option></select></div>
  <div class="field"><label for="spons">Will you require visa sponsorship?</label><select id="spons"><option value="">Choose</option><option value="y">Yes</option><option value="n">No</option></select></div>
  <div class="field"><label for="state">State/Province</label><select id="state"><option value="">Select...</option><option>Alberta</option><option>Ontario</option></select></div>
  <div class="field"><label for="gender">Gender</label><select id="gender"><option value="">Select...</option><option>Female</option><option>Male</option><option>Decline</option></select></div>
  <div class="field"><label for="race">Race / Ethnicity</label><select id="race"><option value="">Select...</option><option>Asian</option></select></div>
  <div class="field"><label for="vet">Veteran status</label><select id="vet"><option value="">Select...</option><option>Yes</option></select></div>
  <div class="field"><label for="cit">Are you a Canadian citizen or permanent resident?</label><select id="cit"><option value="">Select...</option><option>Yes</option><option>No</option></select></div>
</form></body></html>`;

function byLabel(fields: any[], label: string): any {
  const f = fields.find((x) => x.label === label);
  if (!f) throw new Error(`no field labelled ${label}: ${fields.map((x) => x.label).join(' | ')}`);
  return f;
}

describe('engine extractFields', () => {
  it('collects visible fields with resolved labels and never returns values', () => {
    const { doc, api } = loadEngine(GREENHOUSE);
    (doc.getElementById('phone') as HTMLInputElement).value = 'SECRET-PREFILL-VALUE';
    const fields = api.extractFields(doc);
    const labels = fields.map((f: any) => f.label);
    expect(labels).toContain('First Name *');
    expect(labels).toContain('Resume/CV');
    expect(byLabel(fields, 'First Name *')).toMatchObject({ kind: 'first_name', confidence: 'exact', required: true, type: 'text', filled: false, fieldId: expect.stringMatching(/^jh-\d+$/) });
    expect(byLabel(fields, 'Email *')).toMatchObject({ kind: 'email', type: 'email' });
    expect(byLabel(fields, 'Resume/CV')).toMatchObject({ kind: 'resume_file', type: 'file' });
    expect(fields.filter((f: any) => f.label === 'Cover Letter').map((f: any) => f.kind).sort()).toEqual(['cover_letter_file', 'cover_letter_text']);
    expect(byLabel(fields, 'Phone')).toMatchObject({ filled: true });
    expect(byLabel(fields, 'Why do you want to work here?')).toMatchObject({ narrative: true, kind: 'unknown' });
    expect(byLabel(fields, 'Location')).toMatchObject({ kind: 'location_city', confidence: 'ambiguous' });
    expect(JSON.stringify(fields)).not.toContain('SECRET-PREFILL-VALUE');
    expect(JSON.stringify(fields)).not.toContain('token');
  });

  it('skips hidden, password, display:none, hidden-attribute, captcha, submit and panel inputs', () => {
    const { doc, api } = loadEngine(GREENHOUSE + '<div id="jobhunt-apply-panel"><input type="text" aria-label="Email"></div><div data-jobhunt-ignore><input type="text" aria-label="Phone"></div>');
    const ids = api.extractFields(doc).map((f: any) => f.id || f.name);
    expect(ids).not.toContain('csrf');
    expect(ids).not.toContain('pw');
    expect(ids).not.toContain('ghost');
    expect(ids).not.toContain('ghost2');
    expect(ids).not.toContain('g-recaptcha-response');
    expect(api.extractFields(doc).some((f: any) => f.type === 'submit' || f.type === 'password' || f.type === 'hidden')).toBe(false);
    expect(api.extractFields(doc).every((f: any) => f.label !== 'Phone' || f.id === 'phone')).toBe(true);
    expect(api.extractFields(doc).filter((f: any) => f.label === 'Email')).toHaveLength(0);
  });

  it('collapses radios by name, keeps a lone checkbox, and resolves group labels', () => {
    const { doc, api } = loadEngine(LEVER);
    const fields = api.extractFields(doc);
    const auth = byLabel(fields, 'Are you legally authorized to work in Canada?');
    expect(auth).toMatchObject({ type: 'radio', kind: 'work_auth', options: ['Yes', 'No'] });
    const sponsor = byLabel(fields, 'Will you now or in the future require sponsorship?');
    expect(sponsor).toMatchObject({ type: 'radio', kind: 'sponsorship', options: ['Yes', 'No'] });
    expect(fields.filter((f: any) => f.type === 'radio')).toHaveLength(2);
    expect(fields.filter((f: any) => f.type === 'checkbox')).toHaveLength(2);
    expect(byLabel(fields, 'Full name')).toMatchObject({ kind: 'full_name', type: 'text' });
    expect(fields.some((f: any) => /Add link|Submit/.test(f.label))).toBe(false);
  });

  it('reads select options without the empty placeholder and uses label fallbacks', () => {
    const { doc, api } = loadEngine(`<form>
      <select id="s" aria-label="Country"><option value="">Pick</option><option>Canada</option><option>Mexico</option></select>
      <span id="lbl">Postal code</span><input aria-labelledby="lbl" type="text">
      <fieldset><legend>Portfolio website</legend><input type="text" name="pw"></fieldset>
      <div class="form-group"><h4>Notice period</h4><input type="text" name="np"></div>
      <input type="text" placeholder="GitHub URL" name="gh">
      <input type="text" name="mystery_name">
    </form>`);
    const fields = api.extractFields(doc);
    expect(byLabel(fields, 'Country')).toMatchObject({ kind: 'location_country', options: ['Canada', 'Mexico'], type: 'select' });
    expect(byLabel(fields, 'Postal code').kind).toBe('postal');
    expect(byLabel(fields, 'Portfolio website').kind).toBe('portfolio');
    expect(byLabel(fields, 'Notice period').kind).toBe('availability');
    expect(byLabel(fields, 'GitHub URL').kind).toBe('github');
    expect(byLabel(fields, 'mystery_name').kind).toBe('unknown');
  });
});

describe('engine hidden upload widgets', () => {
  it('still extracts a display:none file input but not other hidden fields', () => {
    const { doc, api } = loadEngine('<html><body><form><label for="r">Resume/CV</label><input id="r" type="file" style="display:none"><div style="display:none"><label for="e">Email</label><input id="e" type="email"></div></form></body></html>');
    const fields = api.extractFields(doc);
    expect(fields.map((f: any) => f.kind)).toEqual(['resume_file']);
  });
});

describe('engine fillDeterministic', () => {
  it('fills exact fields, fires input/change, and leaves everything else alone', () => {
    const { doc, api } = loadEngine(GREENHOUSE);
    const seen: string[] = [];
    for (const id of ['first_name', 'email']) {
      for (const t of ['input', 'change']) doc.getElementById(id)!.addEventListener(t, () => seen.push(`${id}:${t}`));
    }
    // A React-style instance value tracker must be bypassed by the prototype setter.
    const tracker = vi.fn();
    Object.defineProperty(doc.getElementById('last_name'), 'value', { configurable: true, get: () => '', set: tracker });
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, PROFILE);
    expect((doc.getElementById('first_name') as HTMLInputElement).value).toBe('Adaline');
    expect((doc.getElementById('email') as HTMLInputElement).value).toBe('adaline.lovegrove@example.test');
    expect((doc.getElementById('phone') as HTMLInputElement).value).toBe('555 0142');
    expect((doc.getElementById('linkedin') as HTMLInputElement).value).toBe('https://www.linkedin.com/in/adaline-example');
    expect(seen).toEqual(expect.arrayContaining(['first_name:input', 'first_name:change', 'email:input', 'email:change']));
    expect(tracker).not.toHaveBeenCalled();
    for (const id of ['why', 'cover_text', 'color', 'loc', 'py']) expect((doc.getElementById(id) as HTMLInputElement).value).toBe('');
    expect((doc.getElementById('resume') as any).files).toHaveLength(0);
    expect(res.filled).toBeGreaterThanOrEqual(4);
    const outcome = (label: string, nth = 0) => {
      const f = fields.filter((x: any) => x.label === label)[nth];
      return res.details.find((d: any) => d.fieldId === f.fieldId);
    };
    expect(outcome('Why do you want to work here?')).toMatchObject({ outcome: 'skipped' });
    expect(outcome('Location')).toMatchObject({ outcome: 'flagged' });
    expect(outcome('Years of experience with Python')).toMatchObject({ outcome: 'flagged' });
    expect(outcome('Favourite colour')).toMatchObject({ outcome: 'skipped' });
    expect(outcome('Resume/CV')).toMatchObject({ outcome: 'skipped' });
    expect(res.filled + res.flagged + res.skipped).toBe(res.details.length);
  });

  it('never overwrites a non-empty field', () => {
    const { doc, api } = loadEngine(GREENHOUSE);
    (doc.getElementById('first_name') as HTMLInputElement).value = 'Existing';
    const listener = vi.fn();
    doc.getElementById('first_name')!.addEventListener('input', listener);
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, PROFILE);
    expect((doc.getElementById('first_name') as HTMLInputElement).value).toBe('Existing');
    expect(listener).not.toHaveBeenCalled();
    const d = res.details.find((x: any) => x.fieldId === byLabel(fields, 'First Name *').fieldId);
    expect(d).toEqual({ fieldId: d.fieldId, kind: 'first_name', outcome: 'skipped', reason: 'already filled' });
  });

  it('flags a missing profile value and an over-long value instead of filling', () => {
    const { doc, api } = loadEngine('<form><label for="a">Phone</label><input id="a" type="tel"><label for="b">Last Name</label><input id="b" maxlength="4"></form>');
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, { lastName: 'Lovegrove' });
    expect((doc.getElementById('a') as HTMLInputElement).value).toBe('');
    expect((doc.getElementById('b') as HTMLInputElement).value).toBe('');
    expect(res.details.map((d: any) => [d.outcome, d.reason])).toEqual([['flagged', 'no profile value'], ['flagged', 'longer than the field allows']]);
    expect(res.flagged).toBe(2);
  });

  it('selects only an exact normalized option match and flags the rest', () => {
    const { doc, api } = loadEngine(SELECTS);
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, { ...PROFILE, degree: "Bachelor's" });
    const val = (id: string) => (doc.getElementById(id) as HTMLSelectElement).value;
    expect(val('country')).toBe('CA');
    expect(val('state')).toBe('Alberta');
    expect(val('auth')).toBe('y');
    expect(val('spons')).toBe('n');
    expect(val('degree')).toBe('');
    const d = (id: string) => res.details.find((x: any) => x.fieldId === fields.find((f: any) => f.id === id).fieldId);
    expect(d('degree')).toMatchObject({ outcome: 'flagged', reason: 'no matching option' });
    expect(d('auth')).toEqual({ fieldId: d('auth').fieldId, kind: 'work_auth', outcome: 'filled', reason: 'knockout-check' });
    expect(d('spons')).toMatchObject({ kind: 'sponsorship', outcome: 'filled', reason: 'knockout-check' });
    expect(d('country')).toEqual({ fieldId: d('country').fieldId, kind: 'location_country', outcome: 'filled' });
  });

  it('leaves EEO and status-screen questions blank and flagged', () => {
    const { doc, api } = loadEngine(SELECTS);
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, PROFILE);
    for (const id of ['gender', 'race', 'vet', 'cit']) {
      expect((doc.getElementById(id) as HTMLSelectElement).value).toBe('');
      const f = fields.find((x: any) => x.id === id);
      expect(res.details.find((d: any) => d.fieldId === f.fieldId)).toMatchObject({ outcome: 'flagged' });
    }
    expect(fields.find((x: any) => x.id === 'cit').kind).toBe('status_screen');
    expect(fields.find((x: any) => x.id === 'gender').kind).toBe('eeo');
  });

  const SELF_ID = {
    ...PROFILE,
    citizenship: 'Canada', nationality: 'Canadian', gender: 'Male', race: 'Black or African American',
    veteran: 'No', disability: 'No', sexualOrientation: 'Heterosexual', transgender: 'No', pronouns: 'he/him',
  };

  const EEO_FORM = `<!doctype html><html><body><form>
    <div><label for="g">Gender</label><select id="g"><option value="">Select...</option><option>Female</option><option>Male</option><option>Non-binary</option><option>Decline to self-identify</option></select></div>
    <div><label for="r">Race</label><select id="r"><option value="">Select...</option><option>Asian</option><option>Black or African American</option><option>White</option><option>I don't wish to answer</option></select></div>
    <div><label for="r2">Ethnicity</label><select id="r2"><option value="">Select...</option><option>Black (e.g. African, Afro-Caribbean, African Canadian)</option><option>East Asian</option></select></div>
    <div><label for="v">Veteran status</label><select id="v"><option value="">Select...</option><option>I identify as one or more of the classifications of protected veteran</option><option>I am not a protected veteran</option><option>I don't wish to answer</option></select></div>
    <div><label for="d">Disability status</label><select id="d"><option value="">Select...</option><option>Yes, I have a disability, or have had one in the past</option><option>No, I do not have a disability and have not had one in the past</option><option>I do not want to answer</option></select></div>
    <div><label for="so">Sexual orientation</label><select id="so"><option value="">Select...</option><option>Heterosexual</option><option>Gay or lesbian</option><option>Bisexual</option></select></div>
    <div><label for="t">Are you transgender?</label><select id="t"><option value="">Select...</option><option>Yes</option><option>No</option><option>Prefer not to say</option></select></div>
    <div><label for="p">Pronouns</label><input id="p" type="text"></div>
    <div><label for="cc">Country of citizenship</label><select id="cc"><option value="">Select...</option><option>Canada</option><option>United States</option></select></div>
    <div><label for="nat">Nationality</label><input id="nat" type="text"></div>
    <div><label for="usp">Are you a U.S. person?</label><select id="usp"><option value="">Select...</option><option>Yes</option><option>No</option></select></div>
    <div><label for="ccan">Are you a Canadian citizen?</label><select id="ccan"><option value="">Select...</option><option>Yes</option><option>No</option></select></div>
    <div><label for="cpr">Are you a Canadian citizen or permanent resident?</label><select id="cpr"><option value="">Select...</option><option>Yes</option><option>No</option></select></div>
    <div><label for="clr">Security clearance</label><select id="clr"><option value="">Select...</option><option>None</option><option>Secret</option></select></div>
  </form></body></html>`;

  it('answers EEO and citizenship questions from the profile', () => {
    const { doc, api } = loadEngine(EEO_FORM);
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, { ...SELF_ID, securityClearance: 'None' });
    const val = (id: string) => {
      const el = doc.getElementById(id) as HTMLSelectElement | HTMLInputElement;
      return el.tagName === 'SELECT' ? (el as HTMLSelectElement).options[(el as HTMLSelectElement).selectedIndex]?.text : el.value;
    };
    expect(val('g')).toBe('Male');
    expect(val('r')).toBe('Black or African American');
    expect(val('r2')).toMatch(/African Canadian/);
    expect(val('v')).toBe('I am not a protected veteran');
    expect(val('d')).toMatch(/^No, I do not have a disability/);
    expect(val('so')).toBe('Heterosexual');
    expect(val('t')).toBe('No');
    expect(val('p')).toBe('he/him');
    expect(val('cc')).toBe('Canada');
    expect(val('nat')).toBe('Canadian');
    expect(val('usp')).toBe('Select...');
    expect(val('ccan')).toBe('Yes');
    expect(val('clr')).toBe('None');
    expect(val('cpr')).toBe('Yes');
    const g = fields.find((x: any) => x.id === 'g');
    expect(res.details.find((d: any) => d.fieldId === g.fieldId)).toMatchObject({ kind: 'eeo', outcome: 'filled', reason: 'self-identification' });
  });

  it('leaves EEO and citizenship blank when the profile holds no answer', () => {
    const { doc, api } = loadEngine(EEO_FORM);
    const res = api.fillDeterministic(doc, api.extractFields(doc), PROFILE);
    for (const id of ['g', 'r', 'v', 'd', 'so', 't', 'cc', 'clr']) {
      expect((doc.getElementById(id) as HTMLSelectElement).value, id).toBe('');
    }
    expect((doc.getElementById('p') as HTMLInputElement).value).toBe('');
    expect(res.details.filter((d: any) => d.kind === 'eeo' || d.kind === 'status_screen').every((d: any) => d.outcome !== 'filled')).toBe(true);
  });

  it('does not guess when the options are ambiguous or lack a match', () => {
    const html = `<!doctype html><html><body><form>
      <div><label for="r">Race</label><select id="r"><option value="">-</option><option>Black or African American (Not Hispanic)</option><option>Black or African American (Hispanic)</option></select></div>
      <div><label for="g">Gender</label><select id="g"><option value="">-</option><option>Woman</option><option>Non-binary</option></select></div>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    const res = api.fillDeterministic(doc, api.extractFields(doc), SELF_ID);
    expect((doc.getElementById('r') as HTMLSelectElement).value).toBe('');
    expect((doc.getElementById('g') as HTMLSelectElement).value).toBe('');
    expect(res.details.map((d: any) => d.outcome)).toEqual(['flagged', 'flagged']);
  });

  it('leaves a citizen-or-resident question about another country, and a bare residency question, to the user', () => {
    const html = `<!doctype html><html><body><form>
      <div><label for="a">Are you a US citizen or permanent resident?</label><select id="a"><option value="">-</option><option>Yes</option><option>No</option></select></div>
      <div><label for="b">Are you a permanent resident?</label><select id="b"><option value="">-</option><option>Yes</option><option>No</option></select></div>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    const res = api.fillDeterministic(doc, api.extractFields(doc), SELF_ID);
    expect((doc.getElementById('a') as HTMLSelectElement).value).toBe('');
    expect((doc.getElementById('b') as HTMLSelectElement).value).toBe('');
    expect(res.details.map((d: any) => d.outcome)).toEqual(['flagged', 'flagged']);
  });

  it('fills the commonly asked profile facts, and a GPA only when the form requires it', () => {
    const html = `<!doctype html><html><body><form>
      <div><label for="pn">Preferred first name</label><input id="pn" type="text"></div>
      <div><label for="sc">School</label><input id="sc" type="text"></div>
      <div><label for="fs">Field of study</label><input id="fs" type="text"></div>
      <div><label for="gd">Graduation date</label><input id="gd" type="text"></div>
      <div><label for="g1">GPA</label><input id="g1" type="text"></div>
      <div><label for="g2">GPA *</label><input id="g2" type="text" required></div>
      <div><label for="ce">Current company</label><input id="ce" type="text"></div>
      <div><label for="hh">How did you hear about us?</label><select id="hh"><option value="">-</option><option>Referral</option><option>LinkedIn</option></select></div>
      <div><label for="la">Are you 18 years of age or older?</label><select id="la"><option value="">-</option><option>Yes</option><option>No</option></select></div>
      <div><label for="rl">Are you willing to relocate?</label><select id="rl"><option value="">-</option><option>Yes</option><option>No</option></select></div>
      <div><label for="tz">Time zone</label><input id="tz" type="text"></div>
      <div><label for="dl">Do you have a valid driver's license?</label><select id="dl"><option value="">-</option><option>Yes</option><option>No</option></select></div>
      <div><label for="sr">Salary range</label><input id="sr" type="text"></div>
      <div><label for="rf">Referred by</label><input id="rf" type="text"></div>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), {
      ...SELF_ID, preferredName: 'Mohamed', school: 'University of Alberta', fieldOfStudy: 'Computer Science',
      graduationDate: 'June 2025', gpa: '2.954', currentEmployer: 'Freelance', howHeard: 'LinkedIn', legalAge: 'Yes',
      willingToRelocate: 'Yes', timezone: 'Mountain Time (Edmonton)', driversLicense: 'Yes',
      salaryRange: '$65,000 - $85,000 CAD', desiredComp: '$75,000 CAD',
    });
    const v = (id: string) => {
      const el = doc.getElementById(id) as HTMLInputElement;
      return el.tagName === 'SELECT' ? (el as unknown as HTMLSelectElement).options[(el as unknown as HTMLSelectElement).selectedIndex]?.text : el.value;
    };
    expect(v('pn')).toBe('Mohamed');
    expect(v('sc')).toBe('University of Alberta');
    expect(v('fs')).toBe('Computer Science');
    expect(v('gd')).toBe('June 2025');
    expect(v('g1')).toBe('');
    expect(v('g2')).toBe('2.954');
    expect(v('ce')).toBe('Freelance');
    expect(v('hh')).toBe('LinkedIn');
    expect(v('la')).toBe('Yes');
    expect(v('rl')).toBe('Yes');
    expect(v('tz')).toBe('Mountain Time (Edmonton)');
    expect(v('dl')).toBe('Yes');
    expect(v('sr')).toBe('$65,000 - $85,000 CAD');
    expect(v('rf')).toBe('');
  });

  it('leaves citizenship, nationality and clearance questions blank and flagged, never as a country field', () => {
    const html = `<!doctype html><html><body><form>
      <div class="field"><label for="coc">Country of citizenship</label><select id="coc"><option value="">Select...</option><option value="CA">Canada</option></select></div>
      <div class="field"><label for="nat">Nationality</label><input id="nat" type="text"></div>
      <div class="field"><label for="clr">Security clearance - country</label><input id="clr" type="text"></div>
      <div class="field"><label for="usp">Are you a U.S. person under ITAR?</label><input id="usp" type="text"></div>
      <div class="field"><label for="ctry">Country</label><input id="ctry" type="text"></div>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, PROFILE);
    for (const id of ['coc', 'nat', 'clr', 'usp']) {
      const f = fields.find((x: any) => x.id === id);
      expect(f.kind, id).toBe('status_screen');
      expect((doc.getElementById(id) as HTMLInputElement).value, id).toBe('');
      expect(res.details.find((d: any) => d.fieldId === f.fieldId)).toMatchObject({ outcome: 'flagged', reason: 'left blank for you' });
    }
    expect((doc.getElementById('ctry') as HTMLInputElement).value).toBe('Canada');
    const warnings = api.knockoutWarnings(PROFILE, fields);
    expect(warnings.filter((w: string) => w.includes('STATUS-SCREEN'))).toHaveLength(4);
  });

  it('does not fill EEO-flavoured, salary or app-experience labels as state, name or phone', () => {
    const html = `<!doctype html><html><body><form>
      <div class="field"><label for="vs">Veteran status (state)</label><input id="vs" type="text"></div>
      <div class="field"><label for="gn">What is your gender? (as on legal name documents)</label><input id="gn" type="text"></div>
      <div class="field"><label for="sal">State your salary expectations</label><input id="sal" type="text"></div>
      <div class="field"><label for="mob">Mobile app experience</label><input id="mob" type="text"></div>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    const fields = api.extractFields(doc);
    const kinds = Object.fromEntries(fields.map((f: any) => [f.id, f.kind]));
    expect(kinds).toEqual({ vs: 'eeo', gn: 'eeo', sal: 'salary', mob: 'unknown' });
    api.fillDeterministic(doc, fields, PROFILE);
    for (const id of ['vs', 'gn', 'mob']) expect((doc.getElementById(id) as HTMLInputElement).value, id).toBe('');
    expect((doc.getElementById('sal') as HTMLInputElement).value).toBe('95000');
  });

  it('never answers a work authorization question that names a different country than the profile', () => {
    const html = `<!doctype html><html><body><form>
      <div class="field"><label for="us">Are you legally authorized to work in the United States?</label><input id="us" type="text"></div>
      <div class="field"><label for="uk">Will you require visa sponsorship to work in the UK?</label><input id="uk" type="text"></div>
      <div class="field"><label for="ca">Are you legally authorized to work in Canada?</label><input id="ca" type="text"></div>
      <div class="field"><label for="any">Work authorization</label><input id="any" type="text"></div>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, PROFILE);
    const v = (id: string) => (doc.getElementById(id) as HTMLInputElement).value;
    const d = (id: string) => res.details.find((x: any) => x.fieldId === fields.find((f: any) => f.id === id).fieldId);
    expect(v('us')).toBe('');
    expect(v('uk')).toBe('');
    expect(d('us')).toMatchObject({ outcome: 'flagged', reason: 'question names a different country than your profile' });
    expect(d('uk')).toMatchObject({ outcome: 'flagged', reason: 'question names a different country than your profile' });
    expect(v('ca')).toBe('Yes');
    expect(v('any')).toBe('Yes');
    const us = loadEngine(html);
    const usFields = us.api.extractFields(us.doc);
    us.api.fillDeterministic(us.doc, usFields, { ...PROFILE, country: 'USA' });
    expect((us.doc.getElementById('us') as HTMLInputElement).value).toBe('Yes');
    expect((us.doc.getElementById('ca') as HTMLInputElement).value).toBe('');
    const warnings = api.knockoutWarnings(PROFILE, fields);
    expect(warnings.filter((w: string) => w.includes('names a different country than your profile (Canada)'))).toHaveLength(2);
  });

  it('flags checkboxes and radios and never changes them, even for exact kinds', () => {
    const { doc, api } = loadEngine(LEVER);
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, PROFILE);
    expect((doc.getElementById('consent') as HTMLInputElement).checked).toBe(false);
    expect((doc.getElementById('mail') as HTMLInputElement).checked).toBe(false);
    expect((Array.from(doc.querySelectorAll('input[type=radio]:checked')) as HTMLInputElement[]).map((r) => r.name + '=' + r.value)).toEqual(['auth=yes', 'sponsor=no']);
    expect((doc.getElementById('name') as HTMLInputElement).value).toBe('Adaline Lovegrove');
    const mail = byLabel(fields, 'Email me about similar roles');
    expect(mail.kind).toBe('email');
    expect(res.details.find((d: any) => d.fieldId === mail.fieldId)).toMatchObject({ outcome: 'flagged' });
    const radios = fields.filter((f: any) => f.type === 'radio');
    for (const r of radios.filter((x: any) => x.kind !== 'work_auth' && x.kind !== 'sponsorship')) expect(res.details.find((d: any) => d.fieldId === r.fieldId)).toMatchObject({ outcome: 'flagged' });
  });

  it('never clicks, submits or touches buttons', () => {
    const { win, doc, api } = loadEngine(GREENHOUSE + LEVER.replace(/^.*<body>/s, '').replace('</body></html>', ''));
    const clickSpy = vi.spyOn(win.HTMLElement.prototype, 'click');
    const clicks = vi.fn();
    const submits = vi.fn();
    doc.addEventListener('click', clicks, true);
    doc.addEventListener('submit', submits, true);
    const submitBtn = doc.getElementById('submit') as HTMLButtonElement;
    const before = submitBtn.outerHTML;
    const fields = api.extractFields(doc);
    api.fillDeterministic(doc, fields, PROFILE);
    api.attachFile(doc, byLabel(fields, 'Resume/CV').fieldId, { fileName: 'r.pdf', mime: 'application/pdf', base64: 'JVBERi0xLjQ=' });
    expect(clickSpy).not.toHaveBeenCalled();
    for (const call of clicks.mock.calls) expect((call[0].target as HTMLElement).closest('button, input[type=submit]')).toBeNull();
    expect(clicks.mock.calls.length).toBeLessThanOrEqual(2);
    expect(submits).not.toHaveBeenCalled();
    expect(submitBtn.outerHTML).toBe(before);
  });

  it('returns details with no profile or page values', () => {
    const { doc, api } = loadEngine(GREENHOUSE + SELECTS.replace(/^.*<body>/s, '').replace('</body></html>', ''));
    (doc.getElementById('color') as HTMLInputElement).value = 'PRIVATE-PAGE-VALUE';
    const fields = api.extractFields(doc);
    const res = api.fillDeterministic(doc, fields, PROFILE);
    const blob = JSON.stringify(res) + JSON.stringify(fields);
    for (const v of [PROFILE.firstName, PROFILE.email, PROFILE.phone, PROFILE.postal, PROFILE.address, PROFILE.linkedinUrl, 'PRIVATE-PAGE-VALUE']) {
      expect(blob).not.toContain(v);
    }
    for (const d of res.details) expect(Object.keys(d).every((k) => ['fieldId', 'kind', 'outcome', 'reason'].includes(k))).toBe(true);
  });

  it('ignores caller-supplied kinds and unknown field ids', () => {
    const { doc, api } = loadEngine(GREENHOUSE);
    api.extractFields(doc);
    const forged = [{ fieldId: 'jh-9999', kind: 'email', confidence: 'exact' }, { fieldId: 'jh-11', kind: 'first_name', confidence: 'exact' }];
    const res = api.fillDeterministic(doc, forged, PROFILE);
    expect(res.filled).toBe(0);
    expect(res.details[0]).toMatchObject({ outcome: 'skipped', reason: 'unknown field' });
  });
});

describe('engine attachFile', () => {
  const pdf = { fileName: 'resume.pdf', mime: 'application/pdf', base64: Buffer.from('%PDF-1.4 test').toString('base64') };

  it('attaches a PDF to the resume input and fires input/change', () => {
    const { doc, api } = loadEngine(GREENHOUSE);
    const events: string[] = [];
    for (const t of ['input', 'change']) doc.getElementById('resume')!.addEventListener(t, () => events.push(t));
    const fields = api.extractFields(doc);
    const out = api.attachFile(doc, byLabel(fields, 'Resume/CV').fieldId, pdf);
    expect(out).toEqual({ ok: true });
    const files = (doc.getElementById('resume') as any).files;
    expect(files).toHaveLength(1);
    expect(files[0].name).toBe('resume.pdf');
    expect(files[0].type).toBe('application/pdf');
    expect(events).toEqual(['input', 'change']);
    expect(api.attachFile(doc, byLabel(fields, 'Resume/CV').fieldId, pdf)).toMatchObject({ ok: false, reason: 'already has a file' });
  });

  it('attaches to a cover letter file input and strips path parts from the name', () => {
    const { doc, api } = loadEngine(GREENHOUSE);
    const fields = api.extractFields(doc);
    const cover = fields.find((f: any) => f.kind === 'cover_letter_file');
    expect(api.attachFile(doc, cover.fieldId, { ...pdf, fileName: '../../cover letter.pdf' })).toEqual({ ok: true });
    expect((doc.getElementById('cover') as any).files[0].name).toBe('cover letter.pdf');
  });

  it('rejects non-PDF, non-file inputs, wrong kinds, bad data and oversize payloads', () => {
    const { doc, api } = loadEngine(GREENHOUSE + '<label for="up">Portfolio upload</label><input id="up" type="file">');
    const fields = api.extractFields(doc);
    const resume = byLabel(fields, 'Resume/CV').fieldId;
    expect(api.attachFile(doc, resume, { ...pdf, mime: 'text/plain' })).toMatchObject({ ok: false });
    expect(api.attachFile(doc, resume, { ...pdf, mime: 'application/x-msdownload', fileName: 'a.pdf' })).toMatchObject({ ok: false });
    expect(api.attachFile(doc, byLabel(fields, 'First Name *').fieldId, pdf)).toMatchObject({ ok: false, reason: 'not a file input' });
    expect(api.attachFile(doc, fields.find((f: any) => f.id === 'up').fieldId, pdf)).toMatchObject({ ok: false, reason: 'not a resume or cover letter input' });
    expect(api.attachFile(doc, 'jh-404', pdf)).toMatchObject({ ok: false });
    expect(api.attachFile(doc, resume, { ...pdf, base64: '***' })).toMatchObject({ ok: false, reason: 'invalid file data' });
    expect(api.attachFile(doc, resume, { ...pdf, base64: 'A'.repeat(15 * 1024 * 1024) })).toMatchObject({ ok: false, reason: 'file is over 10 MB' });
    expect((doc.getElementById('resume') as any).files).toHaveLength(0);
  });
});

describe('engine setNarrativeText', () => {
  const FORM = GREENHOUSE.replace(
    '<button type="submit"',
    '<div class="field"><label for="gender">Gender</label><textarea id="gender" name="gender"></textarea></div>'
    + '<div class="field"><label for="short">Why this role?</label><textarea id="short" name="short" maxlength="20"></textarea></div>'
    + '<button type="submit"',
  );
  const idOf = (fields: any[], domId: string) => fields.find((f: any) => f.id === domId).fieldId;

  it('writes into narrative and cover letter textareas with native input and change events', () => {
    const { doc, api } = loadEngine(FORM);
    const fields = api.extractFields(doc);
    const events: string[] = [];
    for (const id of ['why', 'cover_text']) {
      doc.getElementById(id)!.addEventListener('input', () => events.push(`${id}:input`));
      doc.getElementById(id)!.addEventListener('change', () => events.push(`${id}:change`));
    }
    expect(api.setNarrativeText(doc, idOf(fields, 'why'), 'I like the mission.')).toEqual({ ok: true });
    expect(api.setNarrativeText(doc, idOf(fields, 'cover_text'), 'Dear team,')).toEqual({ ok: true });
    expect((doc.getElementById('why') as HTMLTextAreaElement).value).toBe('I like the mission.');
    expect((doc.getElementById('cover_text') as HTMLTextAreaElement).value).toBe('Dear team,');
    expect(events).toEqual(['why:input', 'why:change', 'cover_text:input', 'cover_text:change']);
  });

  it('refuses fields that are not written answers', () => {
    const { doc, api } = loadEngine(FORM);
    const fields = api.extractFields(doc);
    expect(api.setNarrativeText(doc, idOf(fields, 'first_name'), 'Mallory')).toMatchObject({ ok: false, reason: 'not a written answer' });
    expect(api.setNarrativeText(doc, idOf(fields, 'gender'), 'text')).toMatchObject({ ok: false, reason: 'not a written answer' });
    expect(api.setNarrativeText(doc, idOf(fields, 'resume'), 'text')).toMatchObject({ ok: false });
    expect(api.setNarrativeText(doc, 'jh-404', 'text')).toMatchObject({ ok: false, reason: 'unknown field' });
    expect((doc.getElementById('first_name') as HTMLInputElement).value).toBe('');
    expect((doc.getElementById('gender') as HTMLTextAreaElement).value).toBe('');
  });

  it('refuses non-string, empty, oversize and over-maxlength text', () => {
    const { doc, api } = loadEngine(FORM);
    const fields = api.extractFields(doc);
    const why = idOf(fields, 'why');
    expect(api.setNarrativeText(doc, why, 42)).toMatchObject({ ok: false });
    expect(api.setNarrativeText(doc, why, '   ')).toMatchObject({ ok: false });
    expect(api.setNarrativeText(doc, why, 'x'.repeat(20001))).toMatchObject({ ok: false, reason: 'text is too long' });
    expect(api.setNarrativeText(doc, idOf(fields, 'short'), 'x'.repeat(21))).toMatchObject({ ok: false, reason: 'longer than the field allows' });
    expect(api.setNarrativeText(doc, idOf(fields, 'short'), 'x'.repeat(20))).toEqual({ ok: true });
    expect((doc.getElementById('why') as HTMLTextAreaElement).value).toBe('');
  });

  it('refuses a field that already has text, but allows re-insert over its own earlier insert', () => {
    const { doc, api } = loadEngine(FORM);
    let fields = api.extractFields(doc);
    (doc.getElementById('why') as HTMLTextAreaElement).value = 'typed by the person';
    expect(api.setNarrativeText(doc, idOf(fields, 'why'), 'draft')).toMatchObject({ ok: false, reason: 'field already has text' });
    expect((doc.getElementById('why') as HTMLTextAreaElement).value).toBe('typed by the person');

    const cover = idOf(fields, 'cover_text');
    expect(api.setNarrativeText(doc, cover, 'first draft')).toEqual({ ok: true });
    expect(api.setNarrativeText(doc, cover, 'second draft')).toEqual({ ok: true });
    (doc.getElementById('cover_text') as HTMLTextAreaElement).value = 'second draft, edited';
    fields = api.extractFields(doc);
    expect(api.setNarrativeText(doc, idOf(fields, 'cover_text'), 'third draft')).toMatchObject({ ok: false, reason: 'field already has text' });
    expect((doc.getElementById('cover_text') as HTMLTextAreaElement).value).toBe('second draft, edited');
  });

  it('re-inserts after a rescan when the box still holds the text this engine inserted', () => {
    const { doc, api } = loadEngine(FORM);
    let fields = api.extractFields(doc);
    expect(api.setNarrativeText(doc, idOf(fields, 'why'), 'one')).toEqual({ ok: true });
    fields = api.extractFields(doc);
    expect(api.setNarrativeText(doc, idOf(fields, 'why'), 'two')).toEqual({ ok: true });
  });
});

describe('extension/apply source hygiene', () => {
  const dir = path.join('extension', 'apply');
  const sources = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));

  it('has the expected scripts', () => {
    expect(sources.sort()).toEqual(['adapters.js', 'autopilot.js', 'content.js', 'engine.js', 'queue.js']);
  });

  for (const file of ['adapters.js', 'autopilot.js', 'content.js', 'engine.js']) {
    it(`${file} has no innerHTML, click calls, dynamic code, or network`, () => {
      const src = fs.readFileSync(path.join(dir, file), 'utf8');
      expect(src).not.toMatch(/innerHTML|outerHTML|insertAdjacentHTML|document\.write/);
      // Autopilot's press() is the single place the extension clicks the page, and it never targets a submit control.
      if (file !== 'autopilot.js') expect(src).not.toMatch(/\.click\s*\(/);
      expect(src).not.toMatch(/\beval\s*\(|new Function|setTimeout\s*\(\s*['"`]/);
      expect(src).not.toMatch(/\bfetch\s*\(|XMLHttpRequest|sendBeacon|WebSocket|EventSource/);
      expect(src).not.toMatch(/\.submit\s*\(|requestSubmit|console\./);
      expect(src).not.toMatch(/setInterval|MutationObserver/);
    });
  }

  it('engine.js is a classic script that does not export', () => {
    const src = fs.readFileSync(path.join(dir, 'engine.js'), 'utf8');
    expect(src).not.toMatch(/module\.exports|^\s*(import|export)\s/m);
    expect(src.split('\n')[0]).toContain('Keep in sync with src/apply/field-map.ts and classify.ts');
  });
});

describe('phone number and phone extension', () => {
  it('fills the phone without its +1 and leaves a phone extension box empty', () => {
    const html = `<!doctype html><html><body><form>
      <div class="field"><label for="ph">Phone</label><input id="ph" name="ph" type="tel"></div>
      <div class="field"><label for="ext">Phone Extension</label><input id="ext" name="ext" type="text"></div>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    const fields = api.extractFields(doc);
    api.fillDeterministic(doc, fields, { ...PROFILE, phone: '+1 555 0142' });
    expect((doc.getElementById('ph') as HTMLInputElement).value).toBe('555 0142');
    expect((doc.getElementById('ext') as HTMLInputElement).value).toBe('');
  });
});

describe('engine resume upload box', () => {
  it('finds an unlabelled upload box that sits under a Resume heading, and never one under Cover Letter', () => {
    const html = `<!doctype html><html><body><form>
      <section><h3>Resume/CV</h3><div class="drop"><input id="rup" type="file" style="display:none"></div></section>
      <section><h3>Cover Letter</h3><div class="drop"><input id="cup" type="file" style="display:none"></div></section>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    api.extractFields(doc);
    const id = api.findUpload('resume_file');
    expect(id).not.toBeNull();
    const pdf = { fileName: 'resume.pdf', mime: 'application/pdf', base64: 'JVBERi0xLjQ=' };
    expect(api.attachFile(doc, id, pdf)).toEqual({ ok: true });
    expect((doc.getElementById('rup') as HTMLInputElement).files).toHaveLength(1);
    expect((doc.getElementById('cup') as HTMLInputElement).files).toHaveLength(0);
  });
});

describe('salary from the posting', () => {
  const page = (jd: string, field = '<label for="s">Expected salary</label><input id="s" type="text">') =>
    `<!doctype html><html><body><main>${jd}</main><form>${field}</form></body></html>`;
  const fillSalary = (html: string, profile: any = PROFILE) => {
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), profile);
    return (doc.getElementById('s') as HTMLInputElement).value;
  };

  it('fills the range the posting states instead of the flat figure', () => {
    expect(fillSalary(page('<p>The base salary range for this role is $120,000 - $150,000 CAD per year.</p>'))).toBe('$120,000 - $150,000 CAD');
  });

  it('reads k-suffixed and dashed ranges', () => {
    expect(fillSalary(page('<p>Compensation: $60K – $80K annually</p>'))).toBe('$60,000 - $80,000');
    expect(fillSalary(page('<p>Pay range: $90-110K</p>'))).toBe('$90,000 - $110,000');
  });

  it('falls back to the profile figure when the posting states no pay', () => {
    expect(fillSalary(page('<p>We are building the future. Series B, $50 - $100 million raised.</p>'))).toBe('95000');
    expect(fillSalary(page('<p>Hourly pay of $25 - $35 per hour.</p>'))).toBe('95000');
  });

  it('ignores a range with no pay words near it', () => {
    expect(fillSalary(page('<p>Page 120,000 - 150,000 views, $120,000 - $150,000 prize pool</p>'))).toBe('95000');
  });

  it('ignores hints inside the form itself', () => {
    expect(fillSalary(page('<p>Great role.</p>', '<label for="s">Expected salary (for example $80,000 - $100,000 salary)</label><input id="s" type="text">'))).toBe('95000');
  });

  it('keeps the profile figure for a pick list, which cannot take a range text', () => {
    const select = '<label for="s">Expected salary</label><select id="s"><option value="">Select</option><option value="95000">95000</option><option value="x">Other</option></select>';
    expect(fillSalary(page('<p>Salary: $120,000 - $150,000 CAD</p>', select))).toBe('95000');
  });

  it('puts the middle of the range into a numbers-only box', () => {
    expect(fillSalary(page('<p>Salary: $120,000 - $150,000</p>', '<label for="s">Expected salary</label><input id="s" type="number">'))).toBe('135000');
  });

  it('prefers the range tagged with the profile country when several are posted', () => {
    const jd = '<p>Salary range US: $150,000 - $180,000 USD. Salary range Canada: $130,000 - $160,000 CAD.</p>';
    expect(fillSalary(page(jd))).toBe('$130,000 - $160,000 CAD');
  });

  it('uses the flat figure when several different ranges cannot be told apart', () => {
    expect(fillSalary(page('<p>Salary Zone A $150,000 - $180,000. Salary Zone B $120,000 - $140,000.</p>'))).toBe('95000');
  });

  it('shows the posted range in the knock-out check', () => {
    const { doc, api } = loadEngine(page('<p>Base salary: $120,000 - $150,000 CAD</p>'));
    const fields = api.extractFields(doc);
    const warnings = api.knockoutWarnings(PROFILE, fields.map((f: any) => ({ label: f.label, type: f.type, kind: f.kind })), doc);
    expect(warnings.join(' ')).toContain('$120,000 - $150,000 CAD, the range the posting states');
  });
});

describe('relocation questions on a profile saved before willingToRelocate existed', () => {
  it('fall back to the saved work mode', () => {
    const html = `<!doctype html><html><body><form><div><label for="rl">Are you willing to relocate?</label><select id="rl"><option value="">-</option><option>Yes</option><option>No</option></select></div></form></body></html>`;
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, workMode: 'Yes' });
    expect((doc.getElementById('rl') as HTMLSelectElement).value).toBe('Yes');
  });
});

describe('review guards', () => {
  it('leaves a work visa question alone and answers only a clear sponsorship one', () => {
    const html = `<!doctype html><html><body><form>
      <fieldset><legend>Do you hold a valid work visa?</legend><label><input type="radio" name="v" value="y"> Yes</label><label><input type="radio" name="v" value="n"> No</label></fieldset>
      <fieldset><legend>Will you now or in the future require sponsorship?</legend><label><input type="radio" name="s" value="y"> Yes</label><label><input type="radio" name="s" value="n"> No</label></fieldset>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), PROFILE);
    const checked = (n: string) => Array.from(doc.querySelectorAll(`input[name="${n}"]`)).filter((e: any) => e.checked).map((e: any) => e.value);
    expect(checked('v')).toEqual([]);
    expect(checked('s')).toEqual(['n']);
  });

  it('does not read sponsored events or immigration law experience as the sponsorship question', () => {
    const html = `<!doctype html><html><body><form>
      <div class="f"><label for="a">Which sponsored events have you worked on?</label><input id="a" type="text"></div>
      <div class="f"><label for="b">Immigration law experience</label><input id="b" type="text"></div>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    const fields = api.extractFields(doc);
    expect(fields.map((f: any) => f.kind)).not.toContain('sponsorship');
  });

  it('answers nothing for a legal question the profile does not answer clearly', () => {
    const html = `<!doctype html><html><body><form>
      <fieldset><legend>Are you legally authorized to work in Canada?</legend><label><input type="radio" name="a" value="y"> Yes</label><label><input type="radio" name="a" value="n"> No</label></fieldset>
      <fieldset><legend>Will you now or in the future require sponsorship?</legend><label><input type="radio" name="s" value="y"> Yes</label><label><input type="radio" name="s" value="n"> No</label></fieldset>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, workAuthorization: '', sponsorship: 'Maybe later' });
    expect(Array.from(doc.querySelectorAll('input')).filter((e: any) => e.checked)).toEqual([]);
  });

  it('reads a sponsorship answer that says it will be needed as Yes', () => {
    const html = `<!doctype html><html><body><form>
      <fieldset><legend>Will you now or in the future require sponsorship?</legend><label><input type="radio" name="s" value="y"> Yes</label><label><input type="radio" name="s" value="n"> No</label></fieldset>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, sponsorship: 'Will need sponsorship next year' });
    expect((doc.querySelector('input[value="y"]') as HTMLInputElement).checked).toBe(true);
  });

  it('treats an essay that mentions school or time zones as a written answer, not a profile box', () => {
    const html = `<!doctype html><html><body><form>
      <label for="e1">Describe a project you led during your university studies</label><textarea id="e1"></textarea>
      <label for="e2">Describe your experience working across time zones</label><textarea id="e2"></textarea>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    const fields = api.extractFields(doc);
    api.fillDeterministic(doc, fields, { ...PROFILE, school: 'University of Alberta', timezone: 'Mountain Time' });
    expect((doc.getElementById('e1') as HTMLTextAreaElement).value).toBe('');
    expect((doc.getElementById('e2') as HTMLTextAreaElement).value).toBe('');
    expect(fields.every((f: any) => f.narrative === true && f.kind === 'unknown')).toBe(true);
  });
});

describe('auth answers read negation anywhere', () => {
  const html = `<!doctype html><html><body><form>
    <fieldset><legend>Will you now or in the future require sponsorship?</legend><label><input type="radio" name="s" value="y"> Yes</label><label><input type="radio" name="s" value="n"> No</label></fieldset>
  </form></body></html>`;
  it.each(['I do not need sponsorship', 'Does not require sponsorship', 'I will not require sponsorship', 'No'])('answers No for "%s"', (text) => {
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, sponsorship: text });
    expect((doc.querySelector('input[value="n"]') as HTMLInputElement).checked).toBe(true);
  });
  it('ignores a form helper range inside a dialog', () => {
    const page = `<!doctype html><html><body><dialog open><p>Expected salary: $50,000 - $60,000 salary hint</p><label for="s">Expected salary</label><input id="s" type="text"></dialog></body></html>`;
    const { doc, api } = loadEngine(page);
    api.fillDeterministic(doc, api.extractFields(doc), PROFILE);
    expect((doc.getElementById('s') as HTMLInputElement).value).toBe('95000');
  });
});

describe('sponsorship answers with mixed wording', () => {
  const html = `<!doctype html><html><body><form>
    <fieldset><legend>Will you now or in the future require sponsorship?</legend><label><input type="radio" name="s" value="y"> Yes</label><label><input type="radio" name="s" value="n"> No</label></fieldset>
  </form></body></html>`;
  const pick = (text: string) => {
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, sponsorship: text });
    return ['y', 'n'].map((v) => (doc.querySelector(`input[value="${v}"]`) as HTMLInputElement).checked);
  };
  it('reads an unrelated no as nothing about sponsorship', () => {
    expect(pick('Requires sponsorship, no relocation')).toEqual([true, false]);
  });
  it('leaves a value that says both for the person', () => {
    expect(pick('Does not require sponsorship, requires a visa')).toEqual([false, false]);
  });
  it.each(['Requires sponsorship', 'Yes'])('answers Yes for "%s"', (text) => {
    expect(pick(text)).toEqual([true, false]);
  });
});

describe('narrower profile rules and autopilot guards', () => {
  it('does not read a diploma or a programming-language question as school or spoken language', () => {
    const { api } = loadEngine('<!doctype html><html><body></body></html>');
    expect(api.classify({ label: 'Do you have a high school diploma or equivalent?', type: 'text' }).kind).not.toBe('school');
    expect(api.classify({ label: 'Programming language proficiency', type: 'text' }).kind).not.toBe('language');
    expect(api.classify({ label: 'School name', type: 'text' }).kind).toBe('school');
  });
});

describe('work authorization answers only from a clear profile value', () => {
  const html = `<!doctype html><html><body><form>
    <fieldset><legend>Are you legally authorized to work in Canada?</legend><label><input type="radio" name="w" value="y"> Yes</label><label><input type="radio" name="w" value="n"> No</label></fieldset>
  </form></body></html>`;
  const answer = (text: string) => {
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, workAuthorization: text });
    return ['y', 'n'].map((v) => (doc.querySelector(`input[value="${v}"]`) as HTMLInputElement).checked);
  };
  it.each(['Authorized to work in Canada (Canadian citizen)', 'Yes', 'Permanent resident, no sponsorship required'])('answers Yes for "%s"', (text) => {
    expect(answer(text)).toEqual([true, false]);
  });
  it('answers Yes when a no-sponsorship note leads a clearly authorized value', () => {
    expect(answer('No sponsorship required, authorized to work')).toEqual([true, false]);
  });
  it.each(['Requires sponsorship', 'Pending', 'Student visa', 'OPT, need H1B', 'Maybe'])('leaves "%s" for the person', (text) => {
    expect(answer(text)).toEqual([false, false]);
  });
  it('answers No for a clearly negative value', () => {
    expect(answer('Not authorized')).toEqual([false, true]);
  });
});

describe('consent dropdowns and sponsorship wording', () => {
  it('does not answer a consent question rendered as a dropdown', () => {
    const html = `<!doctype html><html><body><form><label for="c">Do you consent to a background check?</label><select id="c"><option value="">Select...</option><option>Yes</option><option>No</option></select></form></body></html>`;
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, backgroundCheck: 'Yes' });
    expect((doc.getElementById('c') as HTMLSelectElement).value).toBe('');
  });
  it('does not answer a question about past sponsorship from the sponsorship profile answer', () => {
    const html = `<!doctype html><html><body><form>
      <fieldset><legend>Have you ever been sponsored by Acme for a visa?</legend><label><input type="radio" name="s" value="y"> Yes</label><label><input type="radio" name="s" value="n"> No</label></fieldset>
    </form></body></html>`;
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, sponsorship: 'No' });
    expect((doc.querySelector('input[value="n"]') as HTMLInputElement).checked).toBe(false);
    expect((doc.querySelector('input[value="y"]') as HTMLInputElement).checked).toBe(false);
  });
});

describe('citizenship questions that name several countries', () => {
  const ask = (label: string) => {
    const html = `<!doctype html><html><body><form><div><label for="q">${label}</label><select id="q"><option value="">Select...</option><option>Yes</option><option>No</option></select></div></form></body></html>`;
    const { doc, api } = loadEngine(html);
    api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, citizenship: 'Canada' });
    return (doc.getElementById('q') as HTMLSelectElement).value;
  };
  it('answers a single-country question', () => {
    expect(ask('Are you a citizen of Canada?')).toBe('Yes');
  });
  it('reads a profile value like "Canadian citizen" as Canada, and leaves a dual value blank', () => {
    const html = `<!doctype html><html><body><form><div><label for="q">Are you a citizen of Canada?</label><select id="q"><option value="">Select...</option><option>Yes</option><option>No</option></select></div></form></body></html>`;
    const run = (citizenship: string) => {
      const { doc, api } = loadEngine(html);
      api.fillDeterministic(doc, api.extractFields(doc), { ...PROFILE, citizenship });
      return (doc.getElementById('q') as HTMLSelectElement).value;
    };
    expect(run('Canadian citizen')).toBe('Yes');
    expect(run('Canada, US')).toBe('');
    expect(run('Nigeria')).toBe('No');
    expect(run('Citizen')).toBe('');
  });
  it('answers "Are you a US citizen?" as a yes/no from the profile', () => {
    expect(ask('Are you a US citizen?')).toBe('No');
  });
  it('does not read the word "us" in ordinary text as the United States', () => {
    expect(ask('Do you hold citizenship in the country where this role is based? Let us know.')).toBe('');
  });
  it('leaves a two-country or other-than question for the person', () => {
    expect(ask('Are you a citizen of the United States or Canada?')).toBe('');
    expect(ask('Are you a citizen of a country other than Canada?')).toBe('');
  });
});

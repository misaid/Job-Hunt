/* eslint-disable @typescript-eslint/no-explicit-any */
import { describe, expect, it } from 'vitest';
import { knockoutWarnings as tsKnockout, isNarrativeField, namesOtherCountry as tsNamesOtherCountry } from '../../src/apply/classify.js';
import { classifyField, normalizeLabel as tsNormalize } from '../../src/apply/field-map.js';
import { loadEngine, plain } from './engine-helpers.js';

const { api } = loadEngine();

// Real ATS phrasings plus every rule kind and special case.
const LABELS: string[] = [
  'Are you legally authorized to work in Canada without requiring sponsorship now or in the future?*', 'Can you work in the US without visa sponsorship?',
  'First Name *', 'First name', 'Given name', 'Last Name *', 'Surname', 'Family Name', 'Full name', 'Legal name', 'Name', 'Your name',
  'Email', 'E-mail address *', 'Email Address:', 'Phone', 'Mobile number', 'Telephone', 'Phone (with country code)',
  'LinkedIn Profile', 'LinkedIn URL', 'GitHub', 'GitHub URL', 'Portfolio', 'Personal website', 'Website', 'Personal URL',
  'City', 'Current location', 'Location', 'Location (City)', 'Where are you located?', 'State', 'Province', 'Region', 'Country',
  'Postal code', 'ZIP', 'Street address', 'Address',
  'Start date', 'Availability', 'Notice period', 'When can you start?',
  'Desired salary', 'Expected compensation', 'Salary expectations', 'Pay range', 'Salary history', 'Current salary', 'Previous salary', 'Current compensation',
  'Years of experience', 'Total years of experience', 'Years of experience with Python', 'How many years of experience do you have in React?', 'Years of professional experience',
  'Highest degree', 'Degree', 'Highest education level', 'Education level',
  'Are you willing to relocate?', 'Remote', 'Hybrid or onsite preference', 'Will you commute to the office?',
  'Legally authorized to work in Canada?', 'Are you legally authorized to work in the United States?', 'Do you have the right to work in the UK?', 'Work authorization',
  'Are you authorized to work in Canada on a permanent basis?', 'Are you a Canadian citizen or permanent resident?', 'Are you a green card holder?', 'Are you a US citizen?',
  'Will you now or in the future require sponsorship?', 'Do you require visa sponsorship?', 'Do you need a visa to work here?', 'Will you require a visa?',
  'Resume/CV', 'Resume', 'CV', 'Curriculum Vitae', 'Attach your resume', 'Paste your resume here', 'Cover Letter', 'Cover letter (optional)',
  'Gender', 'Race', 'Ethnicity', 'Veteran status', 'Disability status', 'Sexual orientation', 'Demographic information',
  'Why do you want to work here?', 'What interests you about this role?', 'Tell us about yourself', 'Anything else you would like to add?', 'Additional information',
  'Describe a challenge you overcame', 'Favourite colour', 'How did you hear about us?', 'Referred by', 'Preferred pronouns', 'Salary', 'Pronouns *:', '', '   ',
  'Número de teléfono', 'Prénom', 'E‑mail',
  // Final-review cases: citizenship / clearance screens, EEO wording, and words that used to mis-match.
  'Country of citizenship', 'Nationality', 'Security clearance - country', 'Citizenship', 'Are you a U.S. person?', 'US person', 'ITAR status',
  'Export control classification', 'Do you hold an active security clearance?',
  'Veteran status (state)', 'What is your gender? (as on legal name documents)', 'State your salary expectations', 'Mobile app experience',
  'Mobile development', 'Mobile', 'Cell phone', 'State/Province', 'State or province', 'What is your current state?', 'Home province',
  'Are you a protected veteran?', 'Do you identify as transgender?', 'LGBTQ+ identity', 'Race',
  'Are you authorized to work in the United States?', 'Will you require sponsorship to work in the UK?', 'Are you legally authorized to work in the U.S.?',
  'Preferred first name', 'Nickname', 'School', 'University attended', 'Field of study', 'Major', 'Graduation date', 'GPA', 'Current company', 'Most recent employer', 'Current job title', 'How did you hear about this role?', 'Are you 18 years of age or older?', 'How many days per week can you be in the office?', 'Are you willing to relocate?', 'Willing to travel (percentage)?', 'Time zone', 'Are you fluent in English?', 'English proficiency', 'Do you have a valid driver\'s license?', 'Do you consent to a background check?',
  'Do you have the right to work in Europe?', 'Are you authorized to work in Australia or Germany?',
];

const TYPES = ['text', 'textarea', 'file', 'email', 'select', 'radio', 'checkbox', 'tel', 'number', 'url'];

describe('engine parity with the TypeScript rules', () => {
  it('has a corpus of at least 60 labels', () => {
    expect(LABELS.length).toBeGreaterThanOrEqual(60);
  });

  it('normalizeLabel matches', () => {
    for (const l of LABELS) expect(api.normalizeLabel(l), l).toBe(tsNormalize(l));
    expect(api.normalizeLabel(undefined)).toBe('');
  });

  it('classify matches classifyField for every label and type', () => {
    for (const label of LABELS) {
      for (const type of TYPES) {
        expect(plain(api.classify({ label, type })), `${label} [${type}]`).toEqual(classifyField({ label, type }));
      }
    }
    // Extra inputs the TS side ignores must not change the result.
    expect(plain(api.classify({ label: 'First Name', type: 'text', name: 'x', autocomplete: 'email', options: ['a'] }))).toEqual(
      classifyField({ label: 'First Name', type: 'text', name: 'x', autocomplete: 'email', options: ['a'] }),
    );
  });

  it('classify keeps the documented special cases', () => {
    const c = (label: string, type: string) => plain(api.classify({ label, type }));
    expect(c('Are you authorized to work on a permanent basis?', 'text').kind).toBe('status_screen');
    expect(c('Salary history', 'text')).toMatchObject({ kind: 'unknown', reason: 'salary-history-not-mapped' });
    expect(c('Paste your resume here', 'textarea')).toMatchObject({ kind: 'unknown', reason: 'resume-mentioned-not-file' });
    expect(c('Cover Letter', 'textarea')).toMatchObject({ kind: 'cover_letter_text', confidence: 'exact' });
    expect(c('Cover Letter', 'file').kind).toBe('cover_letter_file');
    expect(c('Years of experience with Python', 'text')).toMatchObject({ kind: 'yoe', confidence: 'ambiguous' });
    expect(c('Location', 'text')).toMatchObject({ kind: 'location_city', confidence: 'ambiguous' });
    expect(c('Anything', 'email')).toMatchObject({ kind: 'email', confidence: 'exact' });
  });

  it('classifies the final-review labels safely and identically', () => {
    const kind = (label: string) => classifyField({ label, type: 'text' }).kind;
    for (const l of ['Country of citizenship', 'Nationality', 'Security clearance - country', 'Are you a U.S. person?', 'US person', 'ITAR status', 'Export control classification', 'Do you hold an active security clearance?']) {
      expect(kind(l), l).toBe('status_screen');
    }
    for (const l of ['Veteran status (state)', 'What is your gender? (as on legal name documents)', 'Are you a protected veteran?', 'Do you identify as transgender?', 'LGBTQ+ identity', 'Preferred pronouns']) {
      expect(kind(l), l).toBe('eeo');
    }
    expect(kind('State your salary expectations')).toBe('salary');
    expect(kind('Mobile app experience')).toBe('unknown');
    expect(kind('Mobile development')).toBe('unknown');
    expect(kind('Mobile')).toBe('phone');
    expect(kind('State or province')).toBe('location_state');
    expect(kind('What is your current state?')).toBe('location_state');
    for (const l of LABELS) expect(plain(api.classify({ label: l, type: 'text' })), l).toEqual(classifyField({ label: l, type: 'text' }));
  });

  it('namesOtherCountry matches, with US and UK aliases', () => {
    const labels = ['Are you authorized to work in the United States?', 'Authorized to work in the USA?', 'Authorized to work in the U.S.?', 'Right to work in the United Kingdom?', 'Right to work in the UK?', 'Authorized to work in Canada?', 'Work authorization', 'Tell us about your authorization'];
    for (const country of [undefined, '', 'Canada', 'USA', 'United States', 'U.S.', 'UK', 'United Kingdom', 'Germany']) {
      for (const l of labels) expect(api.namesOtherCountry(l, country), `${l} / ${country}`).toBe(tsNamesOtherCountry(l, country));
    }
    expect(tsNamesOtherCountry('Authorized to work in the U.S.?', 'United States')).toBe(false);
    expect(tsNamesOtherCountry('Right to work in the United Kingdom?', 'UK')).toBe(false);
    expect(tsNamesOtherCountry('Authorized to work in the USA?', 'Canada')).toBe(true);
    expect(tsNamesOtherCountry('Tell us about your authorization', 'Canada')).toBe(false);
  });

  it('isNarrative matches isNarrativeField', () => {
    for (const label of LABELS) {
      for (const type of [...TYPES, '']) {
        for (const maxLength of [undefined, 500]) {
          const input = { label, type, ...(maxLength !== undefined ? { maxLength } : {}) };
          expect(api.isNarrative(input), `${label} [${type}]`).toBe(isNarrativeField(input));
        }
      }
    }
    expect(api.isNarrative({ label: 'Why do you want to work here?', type: 'textarea' })).toBe(true);
    expect(api.isNarrative({ label: 'Salary history', type: 'textarea' })).toBe(true);
    expect(api.isNarrative({ label: 'Gender', type: 'textarea' })).toBe(false);
  });

  it('knockoutWarnings matches, with and without explicit kinds and with empty profiles', () => {
    const profiles = [
      {},
      { sponsorship: 'No', workAuthorization: 'Yes' },
      { yoe: '6', degree: 'BSc', desiredComp: '95000', workMode: 'Hybrid', sponsorship: 'Yes', workAuthorization: 'Authorized' },
      { sponsorship: 'No', workAuthorization: 'Yes', country: 'Canada' },
      { sponsorship: 'No', workAuthorization: 'Yes', country: 'United States' },
      { sponsorship: 'No', workAuthorization: 'Yes', country: 'U.K.' },
    ];
    const fieldsNoKind = LABELS.flatMap((label) => [{ label, type: 'text' }, { label, type: 'file' }]);
    const fieldsWithKind = LABELS.map((label) => ({ label, type: 'text', kind: classifyField({ label, type: 'text' }).kind }));
    for (const profile of profiles) {
      expect(plain(api.knockoutWarnings(profile, fieldsNoKind))).toEqual(tsKnockout(profile, fieldsNoKind));
      expect(plain(api.knockoutWarnings(profile, fieldsWithKind))).toEqual(tsKnockout(profile, fieldsWithKind));
    }
    expect(tsKnockout(profiles[2]!, fieldsNoKind).length).toBeGreaterThan(10);
  });
});

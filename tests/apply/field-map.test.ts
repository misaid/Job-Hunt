import { describe, expect, it } from 'vitest';
import { classifyField, normalizeLabel } from '../../src/apply/field-map.js';

describe('classifyField', () => {
  it('maps common deterministic fields', () => {
    expect(classifyField({ label: 'First name *', type: 'text' }).kind).toBe('first_name');
    expect(classifyField({ label: 'Email address', type: 'email' }).kind).toBe('email');
    expect(classifyField({ label: 'LinkedIn Profile', type: 'url' }).kind).toBe('linkedin');
    expect(classifyField({ label: 'Will you now or in the future require sponsorship?', type: 'select' }).kind).toBe('sponsorship');
    expect(classifyField({ label: 'Are you legally authorized to work in Canada without requiring sponsorship now or in the future?*', type: 'select' }).kind).toBe('work_auth');
  });
  it('flags status-screen questions as warn-only', () => {
    const r = classifyField({ label: 'Are you legally authorized to work in Canada on a permanent basis?', type: 'radio' });
    expect(r.kind).toBe('status_screen');
    expect(r.confidence).toBe('exact');
  });
  it('does not map EEO by default', () => {
    expect(classifyField({ label: 'Gender (optional)', type: 'select' }).kind).toBe('eeo');
  });
  it('returns unknown for unmapped questions', () => {
    expect(classifyField({ label: 'What is your favorite bug?', type: 'text' }).kind).toBe('unknown');
  });
});

describe('profile-fact rules stay off contact and unrelated fields', () => {
  it('does not read a school email or a travel-industry question as school or travel', () => {
    expect(classifyField({ label: 'University email address', type: 'email' }).kind).toBe('email');
    expect(classifyField({ label: 'Do you have experience in the travel industry?', type: 'radio' }).kind).not.toBe('travel');
    expect(classifyField({ label: 'School or university attended', type: 'text' }).kind).toBe('school');
    expect(classifyField({ label: 'Are you willing to travel?', type: 'radio' }).kind).toBe('travel');
  });
});

describe('classifyField safety guards', () => {
  it('classifies plain authorization questions as work_auth, not status_screen', () => {
    expect(classifyField({ label: 'Are you legally authorized to work in the US?', type: 'radio' }).kind).toBe('work_auth');
  });

  it('lets status-screen markers win over authorization wording', () => {
    expect(classifyField({ label: 'Are you a Canadian citizen or permanent resident?', type: 'radio' }).kind).toBe('status_screen');
  });

  it('does not treat a resume mention in a text field as a file upload', () => {
    const r = classifyField({ label: 'Paste your resume summary', type: 'textarea' });
    expect(r.kind).toBe('unknown');
    expect(r.confidence).toBe('none');
  });

  it('distinguishes cover letter text from a cover letter file', () => {
    expect(classifyField({ label: 'Cover letter', type: 'textarea' }).kind).toBe('cover_letter_text');
    expect(classifyField({ label: 'Cover letter', type: 'file' }).kind).toBe('cover_letter_file');
  });

  it('does not map salary history to desired salary', () => {
    expect(classifyField({ label: 'Current salary', type: 'text' }).kind).toBe('unknown');
  });

  it('maps a bare name field to full_name', () => {
    expect(classifyField({ label: 'Name', type: 'text' }).kind).toBe('full_name');
  });

  it('maps relocation questions to relocate', () => {
    expect(classifyField({ label: 'Are you willing to relocate?', type: 'radio' }).kind).toBe('relocate');
  });

  it('returns unknown for empty labels', () => {
    expect(classifyField({ label: '', type: 'text' }).kind).toBe('unknown');
  });

  it('does not read an expected start date as salary', () => {
    expect(classifyField({ label: 'Expected start date', type: 'date' }).kind).toBe('availability');
  });

  it('treats citizenship, nationality, US-person, ITAR, export-control and clearance questions as status screens', () => {
    for (const label of ['Country of citizenship', 'Nationality', 'Security clearance - country', 'Citizenship', 'Are you a U.S. person?', 'US person', 'ITAR', 'Export controls', 'Do you have a security clearance?']) {
      expect(classifyField({ label, type: 'select' }).kind, label).toBe('status_screen');
    }
  });

  it('puts EEO wording ahead of name, state and phone rules', () => {
    expect(classifyField({ label: 'Veteran status (state)', type: 'select' }).kind).toBe('eeo');
    expect(classifyField({ label: 'What is your gender? (as on legal name documents)', type: 'text' }).kind).toBe('eeo');
    for (const label of ['Pronouns', 'Are you transgender?', 'LGBTQ+', 'Protected veteran status', 'Race']) {
      expect(classifyField({ label, type: 'select' }).kind, label).toBe('eeo');
    }
  });

  it('matches state only as a location question and phone only as a phone question', () => {
    expect(classifyField({ label: 'State your salary expectations', type: 'text' }).kind).toBe('salary');
    expect(classifyField({ label: 'State', type: 'text' }).kind).toBe('location_state');
    expect(classifyField({ label: 'State/Province', type: 'text' }).kind).toBe('location_state');
    expect(classifyField({ label: 'Your home province', type: 'text' }).kind).toBe('location_state');
    expect(classifyField({ label: 'Mobile app experience', type: 'text' }).kind).toBe('unknown');
    expect(classifyField({ label: 'Mobile development', type: 'text' }).kind).toBe('unknown');
    expect(classifyField({ label: 'Mobile', type: 'tel' }).kind).toBe('phone');
    expect(classifyField({ label: 'Mobile phone', type: 'tel' }).kind).toBe('phone');
    expect(classifyField({ label: 'Cell', type: 'tel' }).kind).toBe('phone');
    expect(classifyField({ label: 'Phone Extension', type: 'text' }).kind).toBe('unknown');
    expect(classifyField({ label: 'Phone Ext.', type: 'text' }).kind).toBe('unknown');
  });

  it('marks a bare location field as ambiguous', () => {
    const r = classifyField({ label: 'Location', type: 'text' });
    expect(r.kind).toBe('location_city');
    expect(r.confidence).toBe('ambiguous');
  });
});

describe('normalizeLabel', () => {
  it('lowercases and strips punctuation and extra whitespace', () => {
    expect(normalizeLabel('  First  Name *:  ')).toBe('first name');
  });

  it('marks per-skill years of experience ambiguous', () => {
    expect(classifyField({ label: 'How many years of experience do you have with Python?', type: 'text' }).confidence).toBe('ambiguous');
    expect(classifyField({ label: 'Years of experience', type: 'text' })).toMatchObject({ kind: 'yoe', confidence: 'exact' });
  });
});

describe('state and province labels', () => {
  it.each(['State', 'Province', 'Province/State', 'State / Province / Region', 'Province or Territory', 'Province or State', 'Province / Territory'])(
    'maps %s as location_state', (label) => {
      expect(classifyField({ label, type: 'select' }).kind).toBe('location_state');
    });
  it('does not map unrelated labels containing state or region words', () => {
    expect(classifyField({ label: 'Veteran status (state)', type: 'text' }).kind).not.toBe('location_state');
    expect(classifyField({ label: 'County', type: 'text' }).kind).not.toBe('location_state');
  });
});
